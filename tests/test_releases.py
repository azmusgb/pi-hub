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


# ---- the record's named times and shas: a deployment, an observation, a report and an upstream check apart ----

NEW = ("deployed_sha", "deployed_at", "observed_at", "reported_at", "upstream_sha", "upstream_checked_at",
       "verified_at", "drift_state", "drift_reason")


def fields(r):
    return {k: r["detail"].get(k) for k in NEW}


def test_a_first_deploy_names_each_field():
    r = lab(main=main(), now=T + 10)
    assert fields(r) == {"deployed_sha": A, "deployed_at": T, "observed_at": T, "reported_at": T + 10,
                         "upstream_sha": A, "upstream_checked_at": T - 60, "verified_at": None,
                         "drift_state": "current", "drift_reason": None}
    assert (r["detail"]["commit"], r["detail"]["last"]["at"], r["detail"]["main"]["state"]) == (A, T, "current")


def test_a_same_commit_re_report_moves_observed_and_reported_not_deployed():
    lab(main=main())
    r = lab(main=main("behind", github_main=B, behind=BEHIND, fetched_at=T + 800), head=B, at=T + 900, now=T + 910)
    f = fields(r)
    assert (f["deployed_at"], f["observed_at"], f["reported_at"]) == (T, T + 900, T + 910)
    assert (f["upstream_sha"], f["upstream_checked_at"], f["drift_state"]) == (B, T + 800, "behind")


def test_a_new_commit_moves_deployed_sha_and_deployed_at():
    lab(main=main())
    r = lab(commit=B, main=main(github_main=B, live=B, fetched_at=T + 850), at=T + 900, now=T + 910)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"]) == (B, T + 900, T + 900)


def test_a_dirty_re_deploy_moves_deployed_at_and_is_drift():
    put(target="netmon", mechanism="netmon-deploy", dirty=True)
    r = put(target="netmon", mechanism="netmon-deploy", dirty=True, at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], fields(r)["drift_state"], fields(r)["drift_reason"]) == (T + 5, "drift", "dirty")


def test_an_unknown_check_keeps_the_last_good_upstream_and_says_why():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    r = lab(main=main("unknown", github_main=C, live=A, fetched_at=T + 500, reason="fetch_failed"), at=T + 900,
            now=T + 910)
    f = fields(r)
    assert (f["upstream_sha"], f["upstream_checked_at"]) == (B, T - 60), "the last good check, not the unknown one's"
    assert (f["drift_state"], f["drift_reason"]) == ("unknown", "fetch_failed")
    assert (f["deployed_at"], f["observed_at"]) == (T, T + 900)


def test_an_invalid_main_is_an_unknown_drift_state_with_its_reason():
    r = lab(main={**main(), "state": "ahead"})
    assert (fields(r)["drift_state"], fields(r)["drift_reason"], fields(r)["upstream_sha"]) == ("unknown", "invalid_main", None)


def test_without_main_head_is_the_upstream_comparison_for_drift_state():
    assert (fields(put(head=A))["drift_state"], fields(put(head=A))["upstream_sha"]) == ("current", None)
    r = put(head=B, at=T + 1, now=T + 11)
    assert fields(r)["drift_state"] == "behind"
    r = put(at=T + 2, now=T + 12)
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("unknown", "no_upstream")


def test_not_publishing_yet_is_unknown_with_no_times():
    releases.seed(T)
    f = fields(records.get("release:netmon"))
    assert f == {**{k: None for k in NEW}, "drift_state": "unknown", "drift_reason": "not_reported"}


def test_a_failed_deploy_is_not_an_observation():
    put()
    r = put(commit=B, result="failed", at=T + 5, now=T + 20)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"], fields(r)["reported_at"]) \
        == (A, T, T, T + 20)


def test_a_roll_back_is_a_transition_and_an_observation():
    put()
    put(commit=B, at=T + 5, now=T + 15)
    r = put(commit=C, result="rolled-back", running=A, at=T + 9, now=T + 19)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"]) == (A, T + 9, T + 9)


def test_probe_drift_is_drift_state_drift(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    r = releases.verify_pi_hub(T + 20 + releases.PROBE_LAG, release_dirs(tmp_path, B))
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("drift", "drifted")
    assert fields(r)["verified_at"] is None, "a commit probe is not a live check of behaviour"


def test_firmware_ahead_is_drift_and_behind_is_behind():
    put(target="firmware", mechanism="ota-hook", version="12.7.0")
    assert fields(records.get("release:firmware"))["drift_state"] == "behind"
    r = releases.verify_firmware(T + 20, {"sourceSha": C, "version": "12.8.0"})
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("drift", "ahead")


# ---- review fixes: a deploy that ends a drift, an unstated version, an upstream that never goes back ----

def test_a_clean_deploy_that_ends_a_drift_moves_deployed_at(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    assert releases.verify_pi_hub(T + 20 + releases.PROBE_LAG, release_dirs(tmp_path, B))["state"] == "drifted"
    r = put(at=T + 900, now=T + 910)
    assert (r["state"], fields(r)["deployed_at"], fields(r)["observed_at"]) == ("live", T + 900, T + 900), \
        "something else ran in between: putting A back is a deployment"


def test_a_mismatch_shorter_than_the_probe_lag_is_not_a_transition(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    assert fields(put(at=T + 30, now=T + 40))["deployed_at"] == T


def test_a_re_report_that_leaves_out_the_version_keeps_deployed_at_and_the_version():
    put(version="1.0.0")
    r = put(at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T, "1.0.0"), "an absent version is not stated"
    r = put(version="1.0.0", at=T + 6, now=T + 21)
    assert fields(r)["deployed_at"] == T


def test_a_first_stated_version_of_the_running_commit_keeps_deployed_at():
    put()
    r = put(version="1.0.0", at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T, "1.0.0")


def test_a_new_commit_without_a_version_drops_the_old_version():
    put(version="1.0.0")
    r = put(commit=B, at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T + 5, None)


def test_version_case_still_counts_as_a_change():
    # Owner decision, not settled here: v1.0.0 and V1.0.0 compare strictly, so the second moves deployed_at.
    put(version="v1.0.0")
    assert fields(put(version="V1.0.0", at=T + 5, now=T + 20))["deployed_at"] == T + 5


def test_an_older_upstream_reading_never_replaces_a_newer_one():
    lab(main=main(fetched_at=T + 500), now=T + 600)
    r = lab(main=main(fetched_at=T + 100), at=T + 700, now=T + 710)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (A, T + 500)
    r = lab(main=main(fetched_at=T + 500), at=T + 800, now=T + 810)
    assert fields(r)["upstream_checked_at"] == T + 500


@pytest.mark.parametrize("state,github_main,behind", [("current", A, None), ("behind", B, BEHIND)])
def test_a_main_without_fetched_at_leaves_upstream_alone(state, github_main, behind):
    r = lab(main=main(state, github_main=github_main, behind=behind, fetched_at=None), head=github_main)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (None, None), \
        "never an upstream sha without the time it was checked"
    lab(main=main(fetched_at=T + 5), at=T + 6, now=T + 20)
    r = lab(main=main(state, github_main=github_main, behind=behind, fetched_at=None), head=github_main, at=T + 7,
            now=T + 30)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (A, T + 5), "the last good values stay"


@pytest.mark.parametrize("target,mechanism", [("mac-watch", "mac-install"), ("localai", "safe-deploy"),
                                              ("pi-hub", "pi-hub-release")])
def test_any_target_may_send_main(target, mechanism):
    r = put(target=target, mechanism=mechanism, main=main("behind", github_main=B, behind=BEHIND), head=B)
    assert (r["state"], r["detail"]["main"]["state"], fields(r)["upstream_sha"]) == ("behind", "behind", B)


# ---- the last good check's behind count, for Versions' "Last checked …" (one source: the hub's upstream_*) ----

def test_the_last_good_check_keeps_its_behind_count_through_an_unknown_one():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    assert records.get("release:print-lab")["detail"]["upstream_behind"] == 3
    r = lab(main=main("unknown", github_main=C, live=A, behind={"commits": 99, "prs": [], "prs_more": 0},
                      reason="fetch_failed"), at=T + 900, now=T + 910)
    assert (r["detail"]["upstream_sha"], r["detail"]["upstream_behind"]) == (B, 3), "never the unknown main's numbers"
    assert lab(main=main(fetched_at=T + 950), at=T + 960, now=T + 970)["detail"]["upstream_behind"] == 0


def test_a_new_commit_forgets_the_behind_count_of_the_old_one():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    r = lab(commit=C, main=main("unknown", github_main=None, live=C, fetched_at=None, reason="fetch_failed"),
            at=T + 900, now=T + 910)
    assert (r["detail"]["upstream_sha"], r["detail"]["upstream_behind"]) == (B, None), \
        "the count was about the commit that ran then"


def test_a_record_with_no_check_has_no_behind_count():
    assert put()["detail"]["upstream_behind"] is None
