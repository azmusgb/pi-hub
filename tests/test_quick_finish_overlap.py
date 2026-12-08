"""Quick Print's last piece: the file's check and hash run on a thread, so a second request for the same upload can
arrive while they run. A repeated last piece waits for the one check and gets its answer; a cancel is refused in words;
neither is a 500."""
import asyncio
import os
import struct
import tempfile
import time

os.environ["HUB_NO_SAMPLER"] = "1"
CODE_FILE = os.path.join(tempfile.mkdtemp(), "setup-code")
open(CODE_FILE, "w").write("OVER-4321\n")

import httpx  # noqa: E402
import pytest  # noqa: E402

from hub import app as hub_app  # noqa: E402
from hub import auth, db, lab, quick  # noqa: E402

SAME = {"Origin": "http://testserver"}
OCT = {**SAME, "Content-Type": "application/octet-stream"}


def stl(n=2) -> bytes:
    body = b"".join(struct.pack("<12fH", 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0) for _ in range(n))
    return b"\0" * 80 + struct.pack("<I", n) + body


@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    os.environ["HUB_DB"] = str(tmp_path / "hub.db")
    os.environ["HUB_SETUP_CODE_FILE"] = CODE_FILE
    os.environ["HUB_LAB_DIR"] = str(tmp_path / "lab")
    auth._tries.clear()
    lab._ready_dbs.clear()
    quick._ready_dbs.clear()
    quick._finishing.clear()
    monkeypatch.setattr(quick, "QUICK_DIR", tmp_path / "quick")
    monkeypatch.setattr(quick, "free_bytes", lambda: 100 * 1024 ** 3)


@pytest.fixture
def slow_finish(monkeypatch):
    """The real check and hash, after a wait long enough for a second request to arrive. Records when each began."""
    began, real = [], quick._finish

    def finish(u, part):
        began.append(time.monotonic())
        time.sleep(0.3)
        return real(u, part)
    monkeypatch.setattr(quick, "_finish", finish)
    return began


def run(scenario):
    async def go():
        transport = httpx.ASGITransport(app=hub_app.app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
            r = await c.post("/api/setup", json={"code": "OVER-4321", "owner_password": "long enough"}, headers=SAME)
            assert r.status_code == 200, r.text
            data = stl()
            up = await c.post("/api/quick/uploads", json={"filename": "a.stl", "size": len(data)}, headers=SAME)
            assert up.status_code == 200, up.text
            return await scenario(c, up.json()["id"], data)
    return asyncio.run(go())


async def _last_piece_started(c, uid, data, began):
    first = asyncio.create_task(c.put(f"/api/quick/uploads/{uid}?offset=0", content=data, headers=OCT))
    while not began:
        await asyncio.sleep(0.01)
    return first


def test_a_repeated_last_piece_waits_for_the_one_check_and_gets_its_answer(slow_finish):
    async def scenario(c, uid, data):
        first = await _last_piece_started(c, uid, data, slow_finish)
        again = await c.put(f"/api/quick/uploads/{uid}?offset={len(data)}", content=b"", headers=OCT)
        return await first, again

    first, again = run(scenario)
    assert first.status_code == 200 and first.json()["done"] is True, first.text
    assert again.status_code == 200, again.text
    assert again.json()["job"]["id"] == first.json()["job"]["id"]
    assert len(slow_finish) == 1, "the file is checked and hashed once"
    assert db.one("SELECT COUNT(*) AS n FROM quick_jobs")["n"] == 1
    assert quick._finishing == {}


def test_a_cancel_while_the_file_is_being_checked_is_refused_in_words_and_the_upload_finishes(slow_finish):
    async def scenario(c, uid, data):
        first = await _last_piece_started(c, uid, data, slow_finish)
        cancel = await c.delete(f"/api/quick/uploads/{uid}", headers=SAME)
        return await first, cancel

    first, cancel = run(scenario)
    assert cancel.status_code == 409 and "being checked" in cancel.json()["detail"], cancel.text
    assert first.status_code == 200 and first.json()["done"] is True, first.text
    assert db.one("SELECT COUNT(*) AS n FROM quick_jobs")["n"] == 1


def test_a_file_removed_just_before_its_check_is_a_plain_404_not_a_500(monkeypatch):
    """A cancel (or the hourly sweep) that got in just ahead of the check: the upload is gone, said as such."""
    def finish(u, part):
        part.unlink()
        raise FileNotFoundError(str(part))
    monkeypatch.setattr(quick, "_finish", finish)

    async def scenario(c, uid, data):
        return await c.put(f"/api/quick/uploads/{uid}?offset=0", content=data, headers=OCT)

    r = run(scenario)
    assert r.status_code == 404 and "No such upload" in r.json()["detail"], r.text
    assert quick._finishing == {}
