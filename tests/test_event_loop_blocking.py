"""The hub runs on one event loop. A helper, Local AI or printer-queue call that waits inside an `async def` route
stops every other request until it returns, so those calls run on a thread."""
import ast
import asyncio
import os
import tempfile
import threading
import time
from pathlib import Path

os.environ["HUB_NO_SAMPLER"] = "1"
CODE_FILE = os.path.join(tempfile.mkdtemp(), "setup-code")
open(CODE_FILE, "w").write("LOOP-4321\n")

import httpx  # noqa: E402
import pytest  # noqa: E402

from hub import actions, ask, auth, digest, homecontrol, lab, printing, quick  # noqa: E402
from hub import app as hub_app  # noqa: E402

SAME = {"Origin": "http://testserver"}
SLOW = 2.0  # upper bound a blocked loop waits before timing out and failing the test


entered = []  # when the faked call began waiting
finished = []  # when the faked call finished waiting
release = threading.Event()


def _slow(result=None, error=None):
    def wait(*a, **k):
        entered.append(time.monotonic())
        release.wait(timeout=SLOW)
        finished.append(time.monotonic())
        if error:
            raise error
        return result
    return wait


def _actions(mp):
    mp.setattr(actions, "helper", _slow({"ok": True, "message": "Done."}))
    return "POST", "/api/actions/restart:plex", {"headers": SAME}, 200


def _ask(mp):
    mp.setattr(ask, "ask", _slow({"answer": "Yes."}))
    return "POST", "/api/ask", {"headers": SAME, "json": {"question": "Is Plex up?"}}, 200


def _shortcut_ask(mp):
    mp.setattr(ask, "ask", _slow({"answer": "Yes."}))
    key = auth.add_shortcut_key("Phone")
    return "POST", "/api/shortcut/ask", {"headers": {"Authorization": f"Bearer {key}"}, "content": "Is Plex up?"}, 200


def _print(mp):
    mp.setattr(printing, "submit", _slow({"ok": True}))
    return "POST", "/api/print?filename=a.pdf", {"headers": SAME, "content": b"%PDF"}, 200


def _home(mp):
    mp.setattr(homecontrol, "set_value", _slow())
    return "POST", "/api/home/abc", {"headers": SAME, "json": {"characteristic": "On", "value": True}}, 200


def _digest_test(mp):
    mp.setattr(digest, "send", _slow("Sent."))
    return "POST", "/api/settings/digest-test", {"headers": SAME, "json": {}}, 200


def _rollback(mp):
    mp.setattr(actions, "helper_with", _slow({"ok": True, "message": "Back on the earlier version."}))
    return "POST", "/api/settings/rollback", {"headers": SAME, "json": {"to": "abc"}}, 200


def _quick_finish(mp):
    mp.setattr(quick, "_finish", _slow(error=quick.QuickError(409, "That exact model is already uploaded.")))
    return "PUT", "QUICK", {"headers": {**SAME, "Content-Type": "application/octet-stream"}, "content": b"x" * 10}, 409


@pytest.mark.parametrize("case", [_actions, _ask, _shortcut_ask, _print, _home, _digest_test, _rollback, _quick_finish],
                         ids=lambda f: f.__name__.strip("_"))
def test_a_slow_call_in_one_request_does_not_hold_up_the_others(case, monkeypatch, tmp_path):
    os.environ["HUB_DB"] = str(tmp_path / "hub.db")
    os.environ["HUB_SETUP_CODE_FILE"] = CODE_FILE
    os.environ["HUB_LAB_DIR"] = str(tmp_path / "lab")
    auth._tries.clear()
    lab._ready_dbs.clear()
    quick._ready_dbs.clear()
    monkeypatch.setattr(quick, "QUICK_DIR", tmp_path / "quick")
    monkeypatch.setattr(quick, "free_bytes", lambda: 100 * 1024 ** 3)

    async def go():
        transport = httpx.ASGITransport(app=hub_app.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
            r = await c.post("/api/setup", json={"code": "LOOP-4321", "owner_password": "long enough"}, headers=SAME)
            assert r.status_code == 200, r.text
            method, path, kw, expect = case(monkeypatch)
            if path == "QUICK":
                up = await c.post("/api/quick/uploads", json={"filename": "a.stl", "size": 10}, headers=SAME)
                assert up.status_code == 200, up.text
                path = f"/api/quick/uploads/{up.json()['id']}?offset=0"
            entered.clear()
            finished.clear()
            release.clear()
            slow = asyncio.create_task(c.request(method, path, **kw))
            try:
                while not entered:  # on a held-up loop this returns only when the slow call does
                    await asyncio.sleep(0.01)
                health = await c.get("/healthz")
                still_waiting = not finished
                took = time.monotonic() - entered[0]
            finally:
                release.set()
            slow_response = await slow
            return health, still_waiting, took, slow_response, expect

    health, still_waiting, took, slow_response, expect = asyncio.run(go())
    assert slow_response.status_code == expect, slow_response.text
    assert health.status_code == 200
    assert still_waiting, f"/healthz waited {took:.2f} s until the slow call finished"


# ---- the static guard: an async route never calls one of the known waiting functions itself ----

BLOCKING = {
    "actions.helper", "actions.helper_with", "actions.run", "display_ai.call", "ask.ask", "digest.send",
    "printing.submit", "homecontrol.set_value", "homecontrol.test_login", "outside.find_place", "outside.check_calendar",
    "subprocess.run", "subprocess.check_output", "subprocess.check_call", "subprocess.Popen", "time.sleep",
    "urllib.request.urlopen", "sources.bambuddy_printer", "printer_control.run", "_finish",
}
# The printer's clear / pause / resume route still waits on Bambuddy on the loop (3 s read, then the command). AGENTS.md
# lets a printer control route change only in a PR that names the baseline decision allowing it, so it is listed here
# rather than changed. Remove the entry when that PR moves its calls to a thread.
KNOWN = {("hub/app.py", "api_printer_action")}


def _dotted(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
        return ".".join(reversed(parts))
    return ""


def _direct_calls(fn):
    """Calls the coroutine itself makes: not those inside a nested def or lambda, which run wherever they are sent."""
    todo = list(fn.body)
    while todo:
        node = todo.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            continue
        if isinstance(node, ast.Call):
            yield node
        todo.extend(ast.iter_child_nodes(node))


def blocking_calls(source, name="hub/app.py"):
    found = []
    for fn in ast.walk(ast.parse(source)):
        if isinstance(fn, ast.AsyncFunctionDef) and (name, fn.name) not in KNOWN:
            found += [f"{name}:{call.lineno} {fn.name} calls {_dotted(call.func)}"
                      for call in _direct_calls(fn) if _dotted(call.func) in BLOCKING]
    return sorted(found)


def test_the_guard_sees_a_waiting_call_and_not_one_sent_to_a_thread():
    bad = "async def r():\n    x = actions.helper('a')\n    return digest.send()\n"
    good = ("async def r():\n    x = await asyncio.to_thread(actions.helper, 'a')\n"
            "    return await asyncio.to_thread(lambda: digest.send())\n"
            "def plain():\n    return actions.helper('a')\n")
    assert blocking_calls(bad, "x.py") == ["x.py:2 r calls actions.helper", "x.py:3 r calls digest.send"]
    assert blocking_calls(good, "x.py") == []


@pytest.mark.parametrize("name", ["hub/app.py", "hub/quick.py"])
def test_no_async_route_calls_a_waiting_function_on_the_loop(name):
    root = Path(__file__).resolve().parent.parent
    assert blocking_calls((root / name).read_text(), name) == []
