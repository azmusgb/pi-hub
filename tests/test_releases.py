import json
import os
import tempfile

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import app as hubapp, db, events, needs, records, releases  # noqa: E402
from tests.helpers_records import T, inputs  # noqa: E402

client = TestClient(hubapp.app)
A, B, C = "a" * 40, "b" * 40, "c" * 40


def iso(ts):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def report(commit=A, result="deployed", at=T, **kw):
    return {"commit": commit, "result": result, "at": iso(at), "mechanism": "pi-hub-release", **kw}


def put(target="pi-hub", now=T + 10, **kw):
    r = releases.valid(target, report(**kw), now)
    assert r is not None
    return releases.put(target, r, now)


@pytest.fixture(autouse=True)
def fresh_db(monkeypatch, tmp_path):
    os.environ["HUB_DB"] = os.path.join(tempfile.mkdtemp(), "hub.db")
    records._reset_memory()
    releases._refused.clear()
    events._forget()
    monkeypatch.setattr(events, "push", lambda *a, **k: "Sent.")
    monkeypatch.setattr(releases, "INBOX", str(tmp_path / "inbox"))
    monkeypatch.setattr(releases, "CURRENT", str(tmp_path / "missing"))
    events.ready()
    records.refresh(T, inputs=inputs())
    yield
    records._subscribers.clear()


def test_unknown_targets_are_seeded():
    releases.seed(T)
    for target in releases.TARGETS:
        r = records.get("release:" + target)
        assert (r["state"], r["severity"], r["headline"]) == ("unknown", "info", "Not publishing yet")


def test_deployed_sets_live_and_commit():
    r = put()
    assert (r["state"], r["severity"], r["detail"]["commit"], r["source"]) == ("live", "ok", A, "pi-hub-release")
    assert r["headline"] == "aaaaaaa is live" and r["detail"]["deployed_at"] == T


def test_failed_keeps_commit_and_sets_last():
    put()
    r = put(commit=B, result="failed", at=T + 5, message="Tests failed; nothing changed.")
    assert (r["state"], r["severity"], r["detail"]["commit"]) == ("live", "attention", A)
    assert r["detail"]["last"]["commit"] == B and r["detail"]["last"]["result"] == "failed"
    assert r["headline"] == "Pi Hub deploy failed: aaaaaaa is still running"
    assert r["cause"] == "Tests failed; nothing changed."


def test_rolled_back_keeps_restored_commit():
    put()
    r = put(commit=B, result="rolled-back", running=A, at=T + 5)
    assert (r["detail"]["commit"], r["detail"]["last"]["commit"], r["severity"]) == (A, B, "attention")
    assert r["headline"] == "Pi Hub deploy of bbbbbbb was rolled back: aaaaaaa is running"


def test_rolled_back_needs_running():
    assert releases.valid("pi-hub", report(result="rolled-back"), T) is None


def test_next_success_clears_attention():
    put()
    put(commit=B, result="failed", at=T + 5)
    r = put(commit=B, at=T + 9)
    assert (r["state"], r["severity"], r["detail"]["previous"]) == ("live", "ok", A)


def test_head_ahead_of_commit_is_behind():
    r = put(head=B)
    assert (r["state"], r["severity"]) == ("behind", "info")
    assert r["headline"] == "aaaaaaa is live; bbbbbbb is not deployed"


def test_no_head_stays_live():
    assert put()["state"] == "live"


@pytest.mark.parametrize("change", [
    {"commit": "XYZ1234"}, {"commit": "abc"}, {"result": "done"}, {"mechanism": "ssh"},
    {"at": iso(T + 601)}, {"at": "2026-11-02T10:00:00"}, {"at": "yesterday"}, {"message": "x" * 201},
    {"head": "nothex!"},
])
def test_invalid_body_is_refused(change):
    assert releases.valid("pi-hub", {**report(), **change}, T) is None


# A35 decision 13: a report may carry its test time; anything else in it, or out of range, makes the report invalid.
@pytest.mark.parametrize("tests", [
    {"python_s": 0, "js_s": 0, "workers": 1}, {"python_s": 3600, "js_s": 3600, "workers": 16},
    {"python_s": 412, "workers": 3},
])
def test_release_tests_field_valid_and_bounded(tests):
    assert releases.valid("pi-hub", report(tests=tests), T)["tests"] == tests
    r = put(tests=tests)
    assert r["detail"]["last"]["tests"] == tests


@pytest.mark.parametrize("tests", [
    {"python_s": -1, "workers": 3}, {"python_s": 3601, "workers": 3}, {"python_s": 412, "js_s": 3601, "workers": 3},
    {"python_s": 412, "workers": 0}, {"python_s": 412, "workers": 17}, {"python_s": 412.5, "workers": 3},
    {"python_s": "412", "workers": 3}, {"python_s": True, "workers": 3}, {"python_s": 412, "workers": True},
    {"python_s": 412, "js_s": None, "workers": 3}, {"workers": 3}, {"python_s": 412},
    {"python_s": 412, "workers": 3, "extra": 1}, {}, [412, 41, 3], "412 s",
])
def test_release_tests_field_out_of_bounds_is_refused(tests):
    assert releases.valid("pi-hub", report(tests=tests), T) is None


def test_report_without_tests_still_valid():
    r = releases.valid("pi-hub", report(), T)
    assert r is not None and "tests" not in r
    assert "tests" not in put()["detail"]["last"]
    # a later report without the field does not keep the earlier one's
    put(commit=B, at=T + 5, tests={"python_s": 412, "js_s": 41, "workers": 3})
    assert "tests" not in put(commit=C, at=T + 9)["detail"]["last"]


def test_unknown_target_is_refused():
    assert releases.valid("toaster", report(), T) is None


def test_duplicate_is_noop():
    put()
    before = db.rows("SELECT COUNT(*) AS n FROM record_events WHERE thing = 'release:pi-hub'")[0]["n"]
    r = put(now=T + 50)
    assert r["as_of"] == T + 10
    assert db.rows("SELECT COUNT(*) AS n FROM record_events WHERE thing = 'release:pi-hub'")[0]["n"] == before


def test_older_report_is_ignored():
    put(commit=B, at=T + 5)
    assert put(commit=A, at=T)["detail"]["commit"] == B


def test_release_records_are_in_api_records():
    releases.seed(T)
    put()
    ids = [r["id"] for r in client.get("/api/records").json()["records"]]
    assert ids[-len(releases.TARGETS):] == releases.ids()
    assert "printer" in ids


def test_release_records_load_without_stale():
    put()
    records._reset_memory()
    records.load()
    assert records.get("release:pi-hub")["stale"] is False
    assert records.get("printer")["stale"] is True


def test_failed_deploy_raises_one_needs_item():
    releases.seed(T)
    put()
    put(commit=B, result="failed", at=T + 5)
    items = [i for i in needs.build([], {"cards": []}, T + 10, problems=records.problems())["items"] if "release:" in i["id"]]
    assert len(items) == 1
    assert items[0]["id"] == "pi:release:pi-hub" and items[0]["title"] == "Pi Hub deploy"
    assert items[0]["link"] == "/versions"


def test_unknown_and_live_raise_no_needs_item():
    releases.seed(T)
    put()
    assert not [r for r in records.problems() if r["id"].startswith("release:")]


# ---- the inbox on the Pi ----

def drop(path, name, body):
    path.mkdir(exist_ok=True)
    (path / name).write_text(json.dumps(body))


def test_inbox_report_is_applied(tmp_path):
    drop(tmp_path / "inbox", "pi-hub-1-x.json", {"target": "pi-hub", **report()})
    assert releases.read_inbox(T + 10) == 1
    assert records.get("release:pi-hub")["detail"]["commit"] == A


def test_inbox_written_while_down_is_read_on_start(tmp_path):
    drop(tmp_path / "inbox", "pi-hub-1-x.json", {"target": "pi-hub", **report()})
    records._reset_memory()  # the hub restarts after the deploy wrote its report
    records.load()
    events.loop_pass(False, now=T + 30, inputs=inputs())
    assert records.get("release:pi-hub")["state"] == "live"
    assert records.get("release:localai")["state"] == "unknown"


def test_inbox_order_is_by_time(tmp_path):
    drop(tmp_path / "inbox", "pi-hub-2-a.json", {"target": "pi-hub", **report(commit=B, at=T + 5)})
    drop(tmp_path / "inbox", "pi-hub-1-b.json", {"target": "pi-hub", **report(commit=A, at=T)})
    releases.read_inbox(T + 10)
    r = records.get("release:pi-hub")
    assert (r["detail"]["commit"], r["detail"]["previous"]) == (B, A)


def test_inbox_read_twice_is_noop(tmp_path):
    drop(tmp_path / "inbox", "pi-hub-1-x.json", {"target": "pi-hub", **report()})
    releases.read_inbox(T + 10)
    releases.read_inbox(T + 40)
    assert records.get("release:pi-hub")["as_of"] == T + 10


def test_bad_inbox_file_is_logged_once(tmp_path, capsys):
    drop(tmp_path / "inbox", "pi-hub-1-x.json", {"target": "pi-hub", "commit": "nope"})
    (tmp_path / "inbox" / "broken.json").write_text("{")
    releases.read_inbox(T)
    releases.read_inbox(T + 30)
    err = capsys.readouterr().err
    assert err.count("pi-hub-1-x.json") == 1 and err.count("broken.json") == 1
    assert records.get("release:pi-hub") is None


def test_missing_inbox_is_fine():
    assert releases.read_inbox(T) == 0


# ---- Pi Hub's own drift check ----

def release_dirs(tmp_path, running):
    rel = tmp_path / "releases"
    rel.mkdir(exist_ok=True)
    (rel / running[:10]).mkdir(exist_ok=True)
    cur = tmp_path / "current"
    if cur.is_symlink():
        cur.unlink()
    cur.symlink_to(rel / running[:10])
    return str(cur)


def test_match_is_verified_once(tmp_path):
    put()
    cur = release_dirs(tmp_path, A)
    r = releases.verify_pi_hub(T + 20, cur)
    assert r["state"] == "live" and r["detail"]["verified"]["commit"] == A[:10]
    assert releases.verify_pi_hub(T + 50, cur)["detail"]["verified"]["at"] == T + 20


def test_symlink_change_is_drift(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    r = releases.verify_pi_hub(T + 20 + releases.PROBE_LAG, release_dirs(tmp_path, B))
    assert (r["state"], r["severity"]) == ("drifted", "attention")
    assert r["headline"] == "Pi Hub is running bbbbbbb, not the recorded aaaaaaa"
    items = [i for i in needs.build([], {"cards": []}, T + 30 + releases.PROBE_LAG, problems=records.problems())["items"] if i["id"] == "pi:release:pi-hub"]
    assert len(items) == 1


def test_drift_clears_on_match(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    r = releases.verify_pi_hub(T + 40, release_dirs(tmp_path, A))
    assert (r["state"], r["severity"]) == ("live", "ok")


def test_next_deploy_clears_drift(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    assert put(commit=B, at=T + 30, now=T + 40)["state"] == "live"


def test_no_record_no_drift(tmp_path):
    assert releases.verify_pi_hub(T, release_dirs(tmp_path, B)) is None


# ---- Local AI's drift check (its /healthz, read by pi-status) ----

def test_localai_drift():
    r = releases.valid("localai", {**report(), "mechanism": "safe-deploy"}, T + 10)
    releases.put("localai", r, T + 10)
    releases.verify_localai(T + 20, {"ai_release": B})
    d = releases.verify_localai(T + 20 + releases.PROBE_LAG, {"ai_release": B})
    assert (d["state"], d["severity"]) == ("drifted", "attention")
    assert d["detail"]["verified"]["by"] == "localai healthz"
    assert releases.verify_localai(T + 30 + releases.PROBE_LAG, {"ai_release": A})["state"] == "live"


def test_a_mismatch_is_drift_only_once_it_has_lasted_probe_lag():
    for at, commit in ((T, B), (T + 100, A)):  # B was live; A deploys at T + 100
        releases.put("localai", releases.valid("localai", {**report(commit=commit, at=at), "mechanism": "safe-deploy"}, at + 1), at + 1)
    assert releases.verify_localai(T + 160, {"ai_release": B})["state"] == "live"  # pi-status's cache, 60 s on
    assert releases.verify_localai(T + 200, {"ai_release": B})["state"] == "live"
    assert releases.verify_localai(T + 160 + releases.PROBE_LAG, {"ai_release": B})["state"] == "drifted"
    assert releases.verify_localai(T + 600, {"ai_release": A})["state"] == "live"


def test_a_new_release_seen_before_its_report_is_not_drift(tmp_path):
    put(now=T + 10)  # A is live
    assert releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))["state"] == "live"  # the runner switched first
    rec = put(commit=B, at=T + 50, now=T + 60)  # its report lands
    assert rec["state"] == "live" and "mismatch" not in rec["detail"]
    assert releases.verify_pi_hub(T + 400, release_dirs(tmp_path, B))["state"] == "live"


def test_a_changing_mismatch_restarts_the_wait():
    releases.put("localai", releases.valid("localai", {**report(), "mechanism": "safe-deploy"}, T + 1), T + 1)
    releases.verify_localai(T + 10, {"ai_release": B})
    releases.verify_localai(T + 100, {"ai_release": "c" * 40})
    assert releases.verify_localai(T + 10 + releases.PROBE_LAG, {"ai_release": "c" * 40})["state"] == "live"
    assert releases.verify_localai(T + 100 + releases.PROBE_LAG, {"ai_release": "c" * 40})["state"] == "drifted"


def test_pc_asleep_is_not_drift():
    r = releases.valid("localai", {**report(), "mechanism": "safe-deploy"}, T + 10)
    releases.put("localai", r, T + 10)
    for reading in (None, {}, {"ai_release": None}, {"ai_release": "not a sha"}):
        assert releases.verify_localai(T + 20, reading) in (None, records.get("release:localai"))
    assert records.get("release:localai")["state"] == "live"


def test_localai_without_record_is_unchanged():
    assert releases.verify_localai(T, {"ai_release": A}) is None


# ---- the firmware: published by the OTA hook, live only when the display runs it ----

def publish(commit=A, version="12.7.1", now=T + 10):
    r = releases.valid("firmware", report(commit=commit, mechanism="ota-hook", version=version), now)
    assert r is not None
    return releases.put("firmware", r, now)


def test_published_not_running_is_behind():
    r = publish()
    assert (r["state"], r["severity"]) == ("behind", "info")
    assert r["headline"] == "Published aaaaaaa; the display hasn't reported it yet"
    r = releases.verify_firmware(T + 20, {"sourceSha": B, "version": "12.4.4"})
    assert (r["state"], r["headline"]) == ("behind", "Published aaaaaaa; the display runs bbbbbbb")
    assert r["detail"]["display"] == {"commit": B, "version": "12.4.4", "at": T + 20}


def test_heartbeat_match_is_live():
    publish()
    r = releases.verify_firmware(T + 20, {"sourceSha": A.upper(), "version": "12.7.1"})
    assert (r["state"], r["severity"], r["headline"]) == ("live", "ok", "aaaaaaa is live")
    again = releases.verify_firmware(T + 30, {"sourceSha": A, "version": "12.7.1"})
    assert (again["since"], again["detail"]["display"]["at"]) == (r["since"], T + 20)  # an unchanged beat writes nothing


def test_newer_display_is_ahead():
    publish()
    r = releases.verify_firmware(T + 20, {"sourceSha": B, "version": "12.8.0"})
    assert (r["state"], r["headline"]) == ("ahead", "The display runs bbbbbbb, newer than the published aaaaaaa")


def test_a_later_build_of_the_same_version_is_ahead_not_behind():
    # 12 Nov 2026: 12.9.0 was published from 076c460 and the display ran 4d52dc3, a later commit on main with the same
    # version number. The record said "behind". The publish hook now lists the commits after the published one.
    r = releases.valid("firmware", {**report(commit=A, mechanism="ota-hook", version="12.9.0"), "newer": [C[:12], B[:12]]}, T + 10)
    assert r is not None and r["newer"] == [C[:12], B[:12]]
    releases.put("firmware", r, T + 10)
    ahead = releases.verify_firmware(T + 20, {"sourceSha": B, "version": "12.9.0"})
    assert (ahead["state"], ahead["severity"]) == ("ahead", "info")
    assert ahead["headline"] == "The display runs bbbbbbb, newer than the published aaaaaaa"
    # A commit the hook did not list is still behind: the hub never guesses an order.
    other = releases.verify_firmware(T + 30, {"sourceSha": "d" * 40, "version": "12.9.0"})
    assert (other["state"], other["headline"]) == ("behind", "Published aaaaaaa; the display runs ddddddd")
    # The next publish replaces the list: what was newer than the old release says nothing about the new one.
    publish(commit=C, version="12.9.1", now=T + 40)
    assert records.get("release:firmware")["detail"]["newer"] == []
    assert releases.verify_firmware(T + 50, {"sourceSha": B, "version": "12.9.0"})["state"] == "behind"


@pytest.mark.parametrize("newer", ["abc1234", ["not a sha"], [A, 7], ["a" * 12] * 201])
def test_a_bad_newer_list_is_refused(newer):
    assert releases.valid("firmware", {**report(mechanism="ota-hook", version="12.9.0"), "newer": newer}, T + 10) is None


def test_only_the_firmware_may_list_newer_commits():
    assert releases.valid("pi-hub", {**report(), "newer": [B[:12]]}, T + 10) is None


def test_no_heartbeat_keeps_state():
    publish()
    live = releases.verify_firmware(T + 20, {"sourceSha": A, "version": "12.7.1"})
    for beat in (None, {}, {"sourceSha": None}, {"sourceSha": "not a sha"}):
        assert releases.verify_firmware(T + 30, beat) is None
    assert records.get("release:firmware")["state"] == live["state"] == "live"


def test_new_publish_is_behind_until_the_display_updates():
    publish()
    releases.verify_firmware(T + 20, {"sourceSha": A, "version": "12.7.1"})
    r = publish(commit=C, version="12.8.0", now=T + 30)
    assert (r["state"], r["headline"]) == ("behind", "Published ccccccc; the display runs aaaaaaa")
    assert r["detail"]["previous"] == A
    assert releases.verify_firmware(T + 40, {"sourceSha": C, "version": "12.8.0"})["state"] == "live"


def test_heartbeat_without_record_is_unchanged():
    assert releases.verify_firmware(T, {"sourceSha": A}) is None


@pytest.mark.parametrize("version", ["", "12.7.1 beta", "x" * 33, 12])
def test_bad_version_is_refused(version):
    assert releases.valid("firmware", report(mechanism="ota-hook", version=version), T + 10) is None


def test_loop_reads_the_display_heartbeat(monkeypatch):
    from hub import display_messages
    publish()
    monkeypatch.setattr(display_messages, "last_heartbeat", lambda **k: {"sourceSha": A, "version": "12.7.1"})
    releases.loop(T + 20)
    assert records.get("release:firmware")["state"] == "live"


def test_dirty_deploy_is_kept_until_the_next_clean_one():
    r = put(target="netmon", mechanism="netmon-deploy", dirty=True, message="deployed from uncommitted changes")
    assert (r["state"], r["detail"]["dirty"]) == ("live", True)
    assert put(target="netmon", now=T + 20, at=T + 5, mechanism="netmon-deploy")["detail"]["dirty"] is False


@pytest.mark.parametrize("dirty", ["yes", 1, "true"])
def test_dirty_must_be_a_bool(dirty):
    assert releases.valid("netmon", report(mechanism="netmon-deploy", dirty=dirty), T + 10) is None


# ---- failure evidence (deploy/pi-hub-release): a Pi report points at a bounded JSON file beside the inbox; the hub reads
# it when it applies the report. A pointer it can't resolve is "unknown" with the reason, never left out or shown empty.
import hashlib  # noqa: E402

EVIDENCE = {"schema": "release-failure.v1", "target": "pi-hub", "sha": B, "stage": "tests", "exit_code": 1,
            "at": "2026-12-02T10:00:00+00:00", "failing_tests": ["tests/test_a.py::test_one"], "failing_tests_total": 1,
            "log_tail": "FAILED tests/test_a.py::test_one - assert 0", "rollback": {"attempted": False, "ok": None},
            "timings": {"unpack_s": 2, "js_s": 90, "python_s": 400, "total_s": 495}}
NAME = "pi-hub-bbbbbbbbbb-1.json"


def failed_with_evidence(tmp_path, data=None, name=NAME, digest=None, place=None):
    """`place(path, data)` puts something other than a plain file at the evidence path."""
    folder = tmp_path / "failures"
    folder.mkdir(exist_ok=True)
    data = json.dumps(EVIDENCE).encode() if data is None else data
    (place or (lambda path, data: path.write_bytes(data)))(folder / NAME, data)
    pointer = {"file": name, "sha256": digest or hashlib.sha256(data).hexdigest()}
    drop(tmp_path / "inbox", "pi-hub-2-x.json",
         {"target": "pi-hub", **report(commit=B, result="failed", message="Tests failed; nothing changed."), "evidence": pointer})
    assert releases.read_inbox(T + 10) == 1
    return records.get("release:pi-hub")["detail"]["last"].get("evidence")


def test_failure_evidence_is_read_into_the_record(tmp_path):
    ev = failed_with_evidence(tmp_path)
    assert ev["state"] == "read" and ev["file"] == NAME
    assert (ev["stage"], ev["exit_code"], ev["failing_tests"], ev["failing_tests_total"]) == ("tests", 1, ["tests/test_a.py::test_one"], 1)
    assert ev["log_tail"].startswith("FAILED") and ev["rollback"] == {"attempted": False, "ok": None}
    assert ev["timings"]["python_s"] == 400


def test_null_failing_tests_keep_their_reason(tmp_path):
    data = json.dumps({**EVIDENCE, "failing_tests": None, "failing_tests_total": None,
                       "failing_tests_reason": "the log names no failing test (exit 1)"}).encode()
    ev = failed_with_evidence(tmp_path, data)
    assert ev["state"] == "read" and ev["failing_tests"] is None and ev["failing_tests_reason"].startswith("the log")


@pytest.mark.parametrize("data, digest, name, why", [
    (b"{not json", None, NAME, "isn't valid JSON"),
    (None, "0" * 64, NAME, "doesn't match"),
    (json.dumps({**EVIDENCE, "failing_tests": []}).encode(), None, NAME, "isn't valid"),  # an empty list reads as "none failed"
    (json.dumps({**EVIDENCE, "stage": "elsewhere"}).encode(), None, NAME, "isn't valid"),
    (json.dumps({**EVIDENCE, "log_tail": "x" * 5000}).encode(), None, NAME, "isn't valid"),
    (b" " * 70000, None, NAME, "too large"),
    (b"[" * 60000, None, NAME, "isn't valid JSON"),
    (None, None, "pi-hub-bbbbbbbbbb-2.json", "couldn't be read"),  # pruned, or never written
    (None, None, "../../etc/passwd", "pointer isn't valid"),
])
def test_evidence_that_cannot_be_trusted_is_unknown_with_a_reason(tmp_path, data, digest, name, why):
    ev = failed_with_evidence(tmp_path, data, name, digest)
    assert ev["state"] == "unknown" and why in ev["reason"], ev
    assert "failing_tests" not in ev and "log_tail" not in ev
    assert records.get("release:pi-hub")["detail"]["last"]["result"] == "failed"  # the failure itself is still recorded


def _symlink_to_file(path, data):
    real = path.parent.parent / "elsewhere.json"
    real.write_bytes(data)
    path.symlink_to(real)


def _symlink_to_fifo(path, data):
    fifo = path.parent.parent / "fifo"
    os.mkfifo(fifo)
    path.symlink_to(fifo)


@pytest.mark.parametrize("place", [
    _symlink_to_file,  # even when the target matches the digest: the hub never follows a link out of failures/
    _symlink_to_fifo,
    lambda path, data: path.mkdir(),
    lambda path, data: os.mkfifo(path),
], ids=["symlink-to-matching-file", "symlink-to-fifo", "directory", "fifo"])
def test_evidence_that_is_not_a_regular_file_is_unknown_and_never_blocks(tmp_path, place):
    import threading
    out = {}
    worker = threading.Thread(target=lambda: out.update(ev=failed_with_evidence(tmp_path, place=place)), daemon=True)
    worker.start()
    worker.join(5)
    try:
        assert not worker.is_alive(), "reading the evidence blocked inbox processing"
    finally:
        fifo = next((p for p in (tmp_path / "fifo", tmp_path / "failures" / NAME) if p.is_fifo()), None)
        if fifo is not None and worker.is_alive():  # a reader stuck opening the FIFO gets EOF: a failure can't hang the suite
            os.close(os.open(fifo, os.O_WRONLY | os.O_NONBLOCK))
        worker.join(5)
    ev = out["ev"]
    assert ev["state"] == "unknown" and "isn't a regular file" in ev["reason"], ev
    assert "failing_tests" not in ev and "log_tail" not in ev
    assert records.get("release:pi-hub")["detail"]["last"]["result"] == "failed"


def test_a_report_without_evidence_has_none(tmp_path):
    drop(tmp_path / "inbox", "pi-hub-1-x.json", {"target": "pi-hub", **report()})
    releases.read_inbox(T + 10)
    assert "evidence" not in records.get("release:pi-hub")["detail"]["last"]


def test_a_report_posted_over_https_never_makes_the_hub_read_a_file():
    r = releases.valid("pi-hub", report(result="failed", evidence={"file": NAME, "sha256": "0" * 64}), T + 10)
    assert "evidence" not in r and "evidence_from" not in r


# ---- where a checkout stands against GitHub main (print-lab's lab pull, through mac-watch) ----

def main(state="current", github_main=A, live=A, behind=None, **kw):
    if behind is None and state != "unknown":
        behind = {"commits": 0, "prs": [], "prs_more": 0}
    return {"state": state, "reason": None, "github_main": github_main, "live": live, "behind": behind,
            "fetched_at": T - 60, **kw}


BEHIND = {"commits": 3, "prs": [12, 13], "prs_more": 0}


def lab(now=T + 10, **kw):
    return put(target="print-lab", now=now, mechanism="lab-pull", **kw)


def test_a_valid_main_is_stored_as_sent():
    r = lab(main=main())
    assert r["detail"]["main"] == {"state": "current", "reason": None, "github_main": A, "live": A,
                                   "behind": {"commits": 0, "prs": [], "prs_more": 0}, "fetched_at": T - 60}
    assert (r["state"], r["headline"]) == ("live", "aaaaaaa is live")


def test_behind_main_is_behind_with_its_commits_and_prs():
    r = lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    assert (r["state"], r["severity"]) == ("behind", "info")
    assert r["detail"]["main"]["behind"] == BEHIND and r["detail"]["head"] == B
    assert r["headline"] == "aaaaaaa is running; 3 commits behind GitHub main bbbbbbb (#12, #13)"


def test_behind_main_without_head_is_still_behind():
    r = lab(main=main("behind", github_main=B, behind={"commits": 1, "prs": [], "prs_more": 0}))
    assert r["state"] == "behind" and r["detail"]["head"] == B
    assert r["headline"] == "aaaaaaa is running; 1 commit behind GitHub main bbbbbbb"


def test_more_prs_than_listed_say_so():
    r = lab(main=main("behind", github_main=B, behind={"commits": 30, "prs": list(range(1, 21)), "prs_more": 4}),
            head=B)
    assert r["headline"].endswith("(#1, #2, #3 and 21 more)")


@pytest.mark.parametrize("reason,words", [
    ("fetch_failed", "couldn't fetch GitHub main"), ("no_github_main", "GitHub main isn't known on the Mac"),
    ("log_failed", "couldn't compare it with GitHub main"), ("something_new", "GitHub main couldn't be checked")])
def test_unknown_main_is_unknown_not_live(reason, words):
    r = lab(main=main("unknown", github_main=None, live=A, fetched_at=None, reason=reason, error="exit 128"))
    assert (r["state"], r["severity"]) == ("unknown", "info")
    assert r["detail"]["commit"] == A and r["detail"]["main"]["state"] == "unknown"
    assert r["detail"]["main"]["error"] == "exit 128"
    assert r["headline"] == f"aaaaaaa is running; whether it is GitHub main's latest isn't known: {words}"
    assert not [p for p in records.problems() if p["id"].startswith("release:")]


def test_unknown_main_keeps_the_last_comparison_for_reference():
    r = lab(main=main("unknown", github_main=B, behind=BEHIND, reason="fetch_failed", error="timeout"))
    assert r["state"] == "unknown"
    assert (r["detail"]["main"]["github_main"], r["detail"]["main"]["behind"]) == (B, BEHIND)


def test_a_drift_outranks_an_unknown_main(tmp_path):
    lab(main=main("unknown", github_main=None, fetched_at=None, reason="fetch_failed"))
    detail = records.get("release:print-lab")["detail"]
    rec = releases._build("print-lab", {**detail, "drift_from": A, "verified": {"commit": B}}, None, T + 20, "lab-pull")
    assert rec["state"] == "drifted"


@pytest.mark.parametrize("bad,why", [
    ("current", "main is not an object"),
    ({**main(), "state": "ahead"}, "state"),
    ({**main(), "state": None}, "state"),
    ({**main(), "github_main": "nothex!"}, "github_main"),
    ({**main(), "live": 7}, "live"),
    ({**main(), "reason": "Not A Token"}, "reason"),
    ({**main(), "reason": "fetch_failed"}, "reason"),
    ({**main(), "fetched_at": "yesterday"}, "fetched_at"),
    ({**main(), "fetched_at": True}, "fetched_at"),
    ({**main(), "fetched_at": T + 10 + releases.FUTURE + 1}, "fetched_at"),
    ({**main(), "error": "x" * 201}, "error"),
    ({**main(), "behind": {"commits": 0, "prs": []}}, "behind"),
    ({**main(), "behind": {"commits": -1, "prs": [], "prs_more": 0}}, "behind"),
    ({**main(), "behind": {"commits": 1, "prs": list(range(1, 22)), "prs_more": 0}}, "behind"),
    ({**main(), "behind": {"commits": 1, "prs": ["12"], "prs_more": 0}}, "behind"),
    ({**main(), "behind": {"commits": 1.5, "prs": [], "prs_more": 0}}, "behind"),
    (main(github_main=B), "current"),
    (main(behind={"commits": 2, "prs": [], "prs_more": 0}), "current"),
    (main("behind", github_main=B, behind={"commits": 0, "prs": [], "prs_more": 0}), "behind"),
    (main("behind", github_main=None, behind=BEHIND), "behind"),
    (main(live=None), "current"),
])
def test_an_invalid_main_is_dropped_and_the_report_kept(bad, why, capsys):
    r = lab(main=bad)
    assert r["detail"]["commit"] == A and r["detail"]["last"]["result"] == "deployed"
    m = r["detail"]["main"]
    assert (m["state"], m["reason"], m["github_main"], m["behind"]) == ("unknown", "invalid_main", None, None)
    assert why in m["error"]
    assert r["state"] == "unknown", "a main that was sent but couldn't be read is never shown as current"
    err = capsys.readouterr().err
    assert "releases: print-lab: the report's main was dropped:" in err and why in err


def test_a_main_about_another_commit_is_dropped():
    r = lab(main=main("current", github_main=B, live=B))
    assert (r["state"], r["detail"]["main"]["reason"]) == ("unknown", "other_commit")


def test_a_main_that_disagrees_with_head_is_dropped():
    r = lab(main=main("current"), head=B)
    assert (r["state"], r["detail"]["main"]["reason"]) == ("unknown", "invalid_main")
    r = lab(main=main("behind", github_main=B, behind=BEHIND), head=C, at=T + 1, now=T + 11)
    assert (r["state"], r["detail"]["main"]["reason"]) == ("unknown", "invalid_main")


def test_unknown_keys_in_main_are_left_out():
    r = lab(main={**main(), "extra": "x" * 50})
    assert "extra" not in r["detail"]["main"] and r["state"] == "live"


def test_a_report_without_main_clears_the_last_one():
    lab(main=main("unknown", github_main=None, fetched_at=None, reason="fetch_failed"))
    r = lab(at=T + 5, now=T + 20)
    assert "main" not in r["detail"] and r["state"] == "live"


def test_other_targets_without_main_are_unchanged():
    r = put()
    assert "main" not in r["detail"] and "main" not in releases.valid("pi-hub", report(), T + 10)


def test_the_largest_valid_main_fits_the_body_limit():
    big = main("behind", github_main=B, reason=None, error="e" * 200,
               behind={"commits": 99999, "prs": list(range(9999980, 10000000)), "prs_more": 99999})
    body = report(mechanism="lab-pull", head=B, message="m" * 200, main=big, dirty=True,
                  tests={"python_s": 3600, "js_s": 3600, "workers": 16}, previous=C, version="v" * 32)
    assert len(json.dumps(body).encode()) <= releases.MAX_BODY
    assert releases.valid("print-lab", body, T + 10)["main"]["behind"]["prs_more"] == 99999


# ---- deployed_at: when the commit went live, not when it was last reported ----

def test_same_commit_re_reported_keeps_deployed_at():
    lab(main=main())
    r = lab(main=main("behind", github_main=B, behind=BEHIND), head=B, at=T + 900, now=T + 910)
    assert r["detail"]["deployed_at"] == T and r["detail"]["last"]["at"] == T + 900
    assert r["detail"].get("previous") is None


def test_a_new_commit_resets_deployed_at():
    lab(main=main())
    r = lab(commit=B, main=main(github_main=B, live=B), at=T + 900, now=T + 910)
    assert r["detail"]["deployed_at"] == T + 900 and r["detail"]["previous"] == A


@pytest.mark.parametrize("target,mechanism", [("pi-hub", "pi-hub-release"), ("localai", "safe-deploy"),
                                              ("mac-watch", "mac-install"), ("x2d-bridge-mac", "mac-install")])
def test_each_target_keeps_deployed_at_for_its_running_commit_and_resets_it_for_a_new_one(target, mechanism):
    put(target=target, mechanism=mechanism)
    assert put(target=target, mechanism=mechanism, at=T + 5, now=T + 20)["detail"]["deployed_at"] == T
    assert put(target=target, mechanism=mechanism, commit=B, at=T + 9, now=T + 30)["detail"]["deployed_at"] == T + 9


def test_a_dirty_re_deploy_of_the_same_commit_resets_deployed_at():
    put(target="netmon", mechanism="netmon-deploy", dirty=True)
    r = put(target="netmon", mechanism="netmon-deploy", dirty=True, at=T + 5, now=T + 20)
    assert r["detail"]["deployed_at"] == T + 5, "uncommitted changes may differ: the commit doesn't say what runs"


def test_a_new_firmware_version_of_the_same_commit_resets_deployed_at():
    put(target="firmware", mechanism="ota-hook", version="12.7.0")
    assert put(target="firmware", mechanism="ota-hook", version="12.7.1", at=T + 5,
               now=T + 20)["detail"]["deployed_at"] == T + 5


def test_a_same_time_report_with_a_new_main_is_applied():
    lab(main=main())
    r = lab(main=main("behind", github_main=B, behind=BEHIND), head=B, now=T + 20)
    assert r["state"] == "behind"


def test_the_same_report_with_a_main_is_applied_once(capsys):
    body = report(mechanism="lab-pull", main=main("current", github_main=B, live=B))
    first = releases.put("print-lab", releases.valid("print-lab", body, T + 10), T + 10)
    again = releases.put("print-lab", releases.valid("print-lab", body, T + 20), T + 20)
    assert again["as_of"] == first["as_of"] and again["detail"]["main"]["reason"] == "other_commit"
    assert capsys.readouterr().err.count("the report's main was dropped") == 1


# A48 (one repo): a report may name the monorepo commit its running commit was replayed from (40 lowercase hex). The
# record keeps it for the running commit; a report without one leaves it null, never the commit itself.
M = "0123456789abcdef0123456789abcdef01234567"


def test_monorepo_commit_is_kept_for_the_running_commit():
    assert releases.valid("pi-hub", report(monorepo_commit=M), T)["monorepo_commit"] == M
    r = put(monorepo_commit=M)
    assert r["detail"]["monorepo_commit"] == M and r["detail"]["last"]["monorepo_commit"] == M


def test_monorepo_commit_absent_or_null_is_null_not_the_commit():
    for body in (report(), report(monorepo_commit=None)):
        assert "monorepo_commit" not in releases.valid("pi-hub", body, T)
    r = put()
    assert r["detail"].get("monorepo_commit") is None and "monorepo_commit" not in r["detail"]["last"]
    # a new commit without one does not keep the earlier commit's
    put(commit=B, at=T + 5, monorepo_commit=M)
    assert put(commit=C, at=T + 9)["detail"].get("monorepo_commit") is None


def test_a_failed_deploy_keeps_the_running_commits_monorepo_commit():
    put(monorepo_commit=M)
    r = put(commit=B, result="failed", at=T + 5, monorepo_commit="f" * 40)
    assert r["detail"]["monorepo_commit"] == M and r["detail"]["last"]["monorepo_commit"] == "f" * 40


def test_a_rollback_to_another_commit_does_not_claim_a_monorepo_commit():
    put(commit=B, monorepo_commit=M)
    r = put(commit=C, result="rolled-back", running=A, at=T + 5)
    assert r["detail"]["commit"] == A and r["detail"].get("monorepo_commit") is None


@pytest.mark.parametrize("bad", [M.upper(), M[:39], M + "0", M[:7], 123, ["x"], ""])
def test_a_malformed_monorepo_commit_is_refused(bad):
    assert releases.valid("pi-hub", report(monorepo_commit=bad), T) is None


# A failed read of the commit message is its own state (monorepo_commit_unread), kept by the same rules as the commit.
def test_monorepo_commit_unread_is_kept_for_the_running_commit():
    assert releases.valid("pi-hub", report(monorepo_commit_unread=True), T)["monorepo_commit_unread"] is True
    r = put(monorepo_commit_unread=True)
    assert r["detail"]["monorepo_commit_unread"] is True and r["detail"].get("monorepo_commit") is None
    assert r["detail"]["last"]["monorepo_commit_unread"] is True


def test_monorepo_commit_unread_false_or_absent_is_absent():
    for body in (report(), report(monorepo_commit_unread=False), report(monorepo_commit_unread=None)):
        assert "monorepo_commit_unread" not in releases.valid("pi-hub", body, T)
    r = put(monorepo_commit_unread=False)
    assert "monorepo_commit_unread" not in r["detail"] and "monorepo_commit_unread" not in r["detail"]["last"]


def test_monorepo_commit_unread_follows_the_running_commit():
    put(monorepo_commit_unread=True)
    r = put(commit=B, result="failed", at=T + 5, monorepo_commit=M)
    assert r["detail"]["monorepo_commit_unread"] is True, "a failed report leaves the running commit's state alone"
    r = put(commit=C, at=T + 9, monorepo_commit=M)
    assert "monorepo_commit_unread" not in r["detail"] and r["detail"]["monorepo_commit"] == M, "a new commit doesn't inherit it"
    r = put(commit=C, at=T + 10, monorepo_commit_unread=True)  # a commit's message never changes: a failed re-read keeps M
    assert r["detail"]["monorepo_commit"] == M and "monorepo_commit_unread" not in r["detail"]
    r = put(commit=B, at=T + 12, monorepo_commit_unread=True)
    assert r["detail"]["monorepo_commit_unread"] is True and r["detail"].get("monorepo_commit") is None
    r = put(commit=C, result="rolled-back", running=A, at=T + 15)
    assert "monorepo_commit_unread" not in r["detail"], "a rollback to another commit drops it"


@pytest.mark.parametrize("bad", ["true", 1, 0, [True], {}])
def test_a_malformed_monorepo_commit_unread_is_refused(bad):
    assert releases.valid("pi-hub", report(monorepo_commit_unread=bad), T) is None
