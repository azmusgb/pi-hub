"""Claims, leases and ownership, ADVISORY (A43 §3, §3.10; plan 2026-12-04-a43-c1-advisory-claims): the routes under
/api/missions/claims and /api/missions/ownership, their events in the `ops` initiative, and the rule that a read that
can't be done is `unknown`, never free. In-memory clock, no sleeps, threads, network or session messaging."""
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from hub import app as hubapp, auth, db
from hub.missions import __main__ as cli, claims, claims_ledger, keys, store
from test_missions_ledger import KEY, SESSION, T0, clock, ev, fresh, logged, post, session, tables  # noqa: F401

client = TestClient(hubapp.app)
HEAD = {"X-Hub-Deploy-Key": KEY[keys.KEYS["claude"]]}
REPO = "azmusgb/pi-hub"
OTHER = "5e55a0b1-0000-4000-8000-000000000002"
SHA = "a" * 40
_n = iter(range(1, 10**6))


def idem():
    return f"key-{next(_n):08d}"


def claim(atoms=("branch:feat/x",), execution=SESSION, headers=HEAD, **more):
    return client.post("/api/missions/claims", headers=headers, json={
        "repo": REPO, "atoms": list(atoms), "execution": execution, "idempotency_key": idem(), **more})


def mutate(claim_id, verb, headers=HEAD, **body):
    return client.post(f"/api/missions/claims/{claim_id}/{verb}", headers=headers,
                       json={"idempotency_key": idem(), **body})


def point(**more):
    return {"step": "tests green", "head_sha": SHA, "branch": "feat/x", "next_action": "open the PR", **more}


def ownership(kind="branch", name="feat/x", headers=HEAD, repo=REPO):
    return client.get("/api/missions/ownership", params={"repo": repo, "kind": kind, "name": name}, headers=headers)


def listing(headers=HEAD, **params):
    return client.get("/api/missions/claims", params=params, headers=headers)


def attach(sid=SESSION, t=0):
    assert post("claude", [session("session.attached", t, sid=sid, cwd_name="pi-hub")]).status_code == 200


# ---- identity and ownership ----

def test_a_claim_is_recorded_with_its_atoms_fences_and_holder():
    attach()
    r = claim(("branch:feat/x", "pr:7", "path:hub/missions/claims.py"), mission="a43")
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "advisory" and body["enforced"] is False and body["conflicts"] == []
    got = body["claim"]
    assert got["execution"] == SESSION and got["lease"] == "active" and got["session"]["attached"] is True
    assert all(a["fence"] == 1 for a in got["atoms"])
    assert {a["atom"] for a in got["atoms"]} == {"branch:feat/x", "pr:7", "path:hub/missions/claims.py/"}
    assert [e["type"] for e in logged()] == ["session.attached", "claim.granted"]
    assert logged()[-1]["initiative"] == "ops" and logged()[-1]["source"] == "pi-hub"


def test_ownership_is_read_from_the_ledger_for_branch_pr_worktree_and_target_without_messaging_anyone():
    claim(("branch:feat/x", "pr:7", "target:pi-hub"), mission="a43")  # a session with no hook, no peer message
    for kind, name in (("branch", "feat/x"), ("worktree", "feat/x"), ("pr", "7"), ("target", "pi-hub")):
        body = ownership(kind, name).json()
        assert body["owner"] == SESSION and body["basis"] == "claim" and body["initiative"] == "a43"
        assert body["claim_state"] == "active" and body["reachability"] == "no_hook" and body["contested"] == []


def test_no_record_is_unknown_never_free():
    body = ownership("branch", "nobody-has-this").json()
    assert body["owner"] == "unknown" and body["basis"] == "none" and body["claim"] is None
    assert "free" not in json.dumps(body).lower()


def test_ownership_survives_release_and_takeover_with_the_state_shown():
    cid = claim().json()["claim"]["id"]
    mutate(cid, "release")
    body = ownership().json()
    assert (body["owner"], body["claim_state"]) == (SESSION, "released")
    cid2 = claim(execution=OTHER).json()["claim"]["id"]
    assert mutate(cid2, "takeover", execution=SESSION, reason="resuming").status_code == 200
    assert ownership().json()["owner"] == SESSION


# ---- conflict detection: reported, not refused ----

def test_a_second_claimant_is_reported_and_still_recorded_with_a_higher_fence():
    first = claim(("branch:feat/x",)).json()["claim"]["id"]
    second = claim(("branch:feat/x",), execution=OTHER)
    assert second.status_code == 200
    body = second.json()
    assert body["reported"] is True and body["conflicts"][0]["claim"] == first
    assert body["claim"]["atoms"] == [{"atom": "branch:feat/x", "fence": 2}]
    owned = ownership().json()
    assert owned["owner"] == OTHER and owned["contested"] == [first]


@pytest.mark.parametrize("mine,theirs,clash", [
    ("path:hub/", "path:hub/missions/", True), ("path:hub/missions/", "path:hub/", True),
    ("path:hub/a/", "path:hub/ab/", False), ("path:hub/", "pathread:hub/", False),
    ("pr:7", "pr:7", True), ("pr:7", "pr:8", False), ("task:a43:c1", "task:a43:c1", True),
    ("path:a/b/c/d", "path:a/b/c/", True)])
def test_atom_conflicts_follow_the_a43_table(mine, theirs, clash):
    a, b = claims.normal_atom(mine), claims.normal_atom(theirs)
    assert claims.atoms_conflict(a, b) is clash


def test_a_contract_atom_conflicts_across_repositories_and_other_atoms_do_not():
    claim(("contract:lab-sync", "branch:same"))
    other = client.post("/api/missions/claims", headers=HEAD, json={
        "repo": "azmusgb/print-lab", "atoms": ["contract:lab-sync", "branch:same"], "execution": OTHER,
        "idempotency_key": idem()}).json()
    assert [(c["repo"], c["atoms"]) for c in other["conflicts"]] == [(REPO, ["contract:lab-sync"])]


def test_the_conflict_check_before_a_claim_is_advice_and_says_it_is_incomplete():
    claim(("path:hub/",))
    r = client.get("/api/missions/claims/conflicts", params={"repo": REPO, "atoms": "path:hub/missions/,branch:q"},
                   headers=HEAD)
    body = r.json()
    assert r.status_code == 200 and body["enforced"] is False
    assert [c["atoms"] for c in body["conflicts"]] == [["path:hub/missions/"]]
    assert body["complete"] is False and body["sources"]["github"] == "not_read"  # open PRs with no claim aren't read


# ---- leases ----

def test_the_lease_follows_the_holders_reports_and_recomputes_on_read():
    attach()
    session_turn = post("claude", [session("turn.started", 1, prompt_id=SESSION)])
    assert session_turn.status_code == 200
    clock[0] += 1
    cid = claim().json()["claim"]["id"]

    def lease():
        return listing().json()["claims"][0]["lease"]

    assert lease() == "active"
    clock[0] += 11 * 60
    assert lease() == "quiet"
    clock[0] += 20 * 60
    assert lease() == "stale"
    # a long tool keeps its claim through the 5-minute re-send of tool.running (§3.4)
    post("claude", [session("tool.running", clock[0] - T0, tool_use_id="t", tool="Bash", label="Gate run")])
    assert lease() == "active"
    clock[0] += 6 * 60  # the next re-send is late: quiet, then stale if none comes
    assert lease() == "active"
    clock[0] += 5 * 60
    assert lease() == "quiet"
    assert cid == listing().json()["claims"][0]["id"]


def test_a_session_left_at_its_prompt_is_waiting_then_stale():
    attach()
    post("claude", [session("turn.finished", 5)])
    claim()
    clock[0] += 60 * 60
    assert listing().json()["claims"][0]["lease"] == "waiting"
    clock[0] += 61 * 60
    assert listing().json()["claims"][0]["lease"] == "stale"


def test_a_session_that_ended_frees_its_claim_but_it_stays_the_owner_of_record():
    attach()
    claim()
    post("claude", [session("session.ended", 3)])
    body = ownership().json()
    assert (body["owner"], body["claim_state"], body["reachability"]) == (SESSION, "expired", "ended")


def test_a_claim_with_no_readable_time_is_unknown_never_active():
    row = {"status": "held", "last_seen_at": "not a time"}
    assert claims.lease_state(row, None, 0) == "unknown"
    assert claims.lease_state({"status": "held", "last_seen_at": None}, {"logged_at": "x", "tool_at": None}, 0) == "unknown"


def test_a_checkpoint_renews_a_claim_with_no_session_reports():
    cid = claim().json()["claim"]["id"]
    clock[0] += 25 * 60
    assert listing().json()["claims"][0]["lease"] == "quiet"
    assert mutate(cid, "checkpoint", **point()).status_code == 200
    assert listing().json()["claims"][0]["lease"] == "active"


# ---- take-over, checkpoints, release ----

def test_takeover_of_a_stale_claim_records_reason_fences_and_hands_over_the_checkpoint():
    old = claim().json()["claim"]["id"]
    mutate(old, "checkpoint", **point())
    clock[0] += 2 * 3600
    r = mutate(old, "takeover", execution=OTHER, reason="Session idle for two hours", seen_head=SHA)
    body = r.json()
    assert r.status_code == 200 and body["unverified"] is True and body["warning"] is None
    assert body["claim"]["atoms"] == [{"atom": "branch:feat/x", "fence": 2}]
    assert body["last_checkpoint"]["head_sha"] == SHA and body["claim"]["checkpoint"]["next_action"] == "open the PR"
    event = [e for e in logged() if e["type"] == "claim.taken_over"][0]
    recorded = json.loads(event["body"])
    assert recorded["reason"] == "Session idle for two hours" and recorded["old_state"] == "stale"
    assert recorded["verified_heads"] is None and recorded["tunables"]["stale_after"] == 1800
    assert ownership().json()["owner"] == OTHER


def test_takeover_needs_a_reason_and_a_live_holder_is_reported_not_refused():
    old = claim().json()["claim"]["id"]
    assert mutate(old, "takeover", execution=OTHER).status_code == 400
    assert mutate(old, "takeover", execution=OTHER, reason="   ").status_code == 400
    r = mutate(old, "takeover", execution=OTHER, reason="owner asked")
    assert r.status_code == 200 and "active" in r.json()["warning"]


def test_the_old_holder_after_a_takeover_is_told_superseded_and_changes_nothing():
    old = claim().json()["claim"]["id"]
    new = mutate(old, "takeover", execution=OTHER, reason="x").json()["claim"]["id"]
    before = tables()
    for verb, extra in (("release", {}), ("checkpoint", point())):
        r = mutate(old, verb, **extra)
        assert r.status_code == 409 and r.json()["error"] == "superseded" and r.json()["taken_over_by"] == new
    assert tables() == before


def test_compare_and_set_refuses_a_stale_version():
    cid = claim().json()["claim"]["id"]
    mutate(cid, "checkpoint", **point())
    r = mutate(cid, "release", if_version=1)
    assert r.status_code == 409 and r.json()["error"] == "version_conflict" and r.json()["version"] == 2
    assert mutate(cid, "release", if_version=2).status_code == 200


def test_release_ends_ownership_and_a_second_release_is_a_superseded_not_a_silent_free():
    cid = claim().json()["claim"]["id"]
    assert mutate(cid, "release", reason="done").json()["claim"]["lease"] == "released"
    assert mutate(cid, "release").status_code == 409
    assert listing().json()["claims"][0]["reason"] == "done"


def test_checkpoints_are_validated_and_kept_in_the_claim():
    cid = claim().json()["claim"]["id"]
    for bad in ({"step": ""}, {"head_sha": "xyz"}, {"next_action": "x" * 201}, {"branch": ""}):
        assert mutate(cid, "checkpoint", **point(**bad)).status_code == 400
    assert mutate(cid, "checkpoint", **point(step="rebased")).status_code == 200
    assert listing().json()["claims"][0]["checkpoint"]["step"] == "rebased"


# ---- idempotency ----

def test_a_replayed_request_returns_the_same_claim_and_a_changed_payload_is_422():
    body = {"repo": REPO, "atoms": ["branch:feat/x"], "execution": SESSION, "idempotency_key": "retry-key-0001"}
    first = client.post("/api/missions/claims", headers=HEAD, json=body).json()
    again = client.post("/api/missions/claims", headers=HEAD, json=body).json()
    assert again["replayed"] is True and again["claim"]["id"] == first["claim"]["id"]
    assert len([e for e in logged() if e["type"] == "claim.granted"]) == 1
    changed = client.post("/api/missions/claims", headers=HEAD, json={**body, "mission": "a43"})
    assert changed.status_code == 422 and changed.json()["error"] == "idempotency_conflict"
    assert len([e for e in logged() if e["type"] == "claim.granted"]) == 1


def test_a_mutation_without_a_key_or_with_bad_fields_is_400_and_writes_nothing():
    before = tables()
    for body in ({"repo": REPO, "atoms": ["branch:x"], "execution": SESSION},
                 {"repo": "nope", "atoms": ["branch:x"], "execution": SESSION, "idempotency_key": idem()},
                 {"repo": REPO, "atoms": ["wat:x"], "execution": SESSION, "idempotency_key": idem()},
                 {"repo": REPO, "atoms": ["path:../x"], "execution": SESSION, "idempotency_key": idem()},
                 {"repo": REPO, "atoms": [], "execution": SESSION, "idempotency_key": idem()},
                 {"repo": REPO, "atoms": ["branch:x"], "execution": "", "idempotency_key": idem()}):
        assert client.post("/api/missions/claims", headers=HEAD, json=body).status_code == 400
    assert tables() == before


# ---- the ledger: rebuild equals live, the contract, the pages ----

def test_rebuild_of_ops_reproduces_the_live_claims_exactly():
    a = claim(("branch:feat/x", "path:hub/")).json()["claim"]["id"]
    mutate(a, "checkpoint", **point())
    b = mutate(a, "takeover", execution=OTHER, reason="x").json()["claim"]["id"]
    mutate(b, "release", reason="done")
    claim(("pr:3",), execution=SESSION)
    assert cli.rebuild("ops", True) == 0
    live = tables()
    assert cli.rebuild("ops", False) == 0 and tables() == live


def test_a_source_can_not_write_claim_events_through_the_event_route():
    r = post("claude", [ev("claim.granted", {"claim": "clm_x", "repo": REPO, "execution": SESSION, "atoms": []},
                           initiative="ops")])
    assert r.status_code >= 400 and not [e for e in logged() if e["type"] == "claim.granted"]


def test_the_ops_initiative_is_not_a_mission_in_the_owners_list(monkeypatch):
    monkeypatch.setattr(auth, "session", lambda token, gate=False: {"role": "owner", "device": "p"})
    claim()
    r = client.get("/api/missions", cookies={auth.COOKIE: "t"})
    assert r.status_code == 200 and "ops" not in json.dumps(r.json())


# ---- keys and sessions ----

def test_writes_need_the_claude_source_key_and_reads_the_key_or_the_owner(monkeypatch):
    body = {"repo": REPO, "atoms": ["branch:x"], "execution": SESSION, "idempotency_key": idem()}
    assert client.post("/api/missions/claims", json=body).status_code == 401
    assert client.post("/api/missions/claims", json=body, headers={"X-Hub-Deploy-Key": "wrong"}).status_code == 401
    assert client.post("/api/missions/claims", json=body, headers={
        "X-Hub-Deploy-Key": KEY[keys.KEYS["importer"]]}).status_code == 401  # another source's key
    assert not logged()
    assert listing(headers={}).status_code == 401 and ownership(headers={}).status_code == 401
    monkeypatch.setattr(auth, "session", lambda token, gate=False: {"role": "household", "device": "p"})
    assert listing(headers={}).status_code == 401
    monkeypatch.setattr(auth, "session", lambda token, gate=False: {"role": "owner", "device": "p"})
    assert client.get("/api/missions/claims", cookies={auth.COOKIE: "t"}).status_code == 200


def test_the_state_read_lists_active_sessions_and_says_only_attached_ones_are_shown():
    attach()
    attach(OTHER)
    post("claude", [session("session.ended", 4, sid=OTHER)])
    body = listing().json()
    assert [s["execution"] for s in body["sessions"]] == [SESSION]
    assert "Only attached sessions" in body["note"] and body["tunables"]["quiet_after"] == 600


# ---- a read that can't be done is unknown, never free (each read) ----

class Broken:
    def execute(self, *a, **k):
        raise sqlite3.OperationalError("database is locked")


@pytest.fixture
def broken(monkeypatch):
    claim()
    monkeypatch.setattr(store, "ready", lambda: None)
    monkeypatch.setattr(db, "conn", lambda: Broken())


def test_failed_ownership_read_is_503_owner_unknown(broken):
    r = ownership()
    assert r.status_code == 503 and r.json()["owner"] == "unknown" and r.json()["error"] == "unavailable"
    assert "free" not in r.text.replace("Treat ownership as unknown, not free", "")


def test_failed_state_read_is_503_claims_unknown(broken):
    r = listing()
    assert r.status_code == 503 and r.json()["claims"] == "unknown" and "sessions" not in r.json()


def test_failed_conflict_read_is_503_conflicts_unknown_never_none(broken):
    r = client.get("/api/missions/claims/conflicts", params={"repo": REPO, "atoms": "branch:feat/x"}, headers=HEAD)
    assert r.status_code == 503 and r.json()["conflicts"] == "unknown"


def test_a_failed_session_source_is_unknown_not_idle(monkeypatch):
    claim()
    real = claims_ledger._executions

    def boom(c, ids):
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(claims_ledger, "_executions", boom)
    assert listing().status_code == 503 and ownership().status_code == 200  # ownership doesn't need the sessions
    monkeypatch.setattr(claims_ledger, "_executions", real)


def test_a_failed_write_is_503_and_nothing_is_recorded(monkeypatch):
    def boom(*a, **k):
        raise sqlite3.OperationalError("database is locked")

    with monkeypatch.context() as m:
        m.setattr(store, "append", boom)
        r = claim()
    assert r.status_code == 503 and r.json()["error"] == "unavailable"
    assert ownership().json()["owner"] == "unknown" and not [e for e in logged() if e["type"] == "claim.granted"]


# ---- concurrency, restart, fencing, wording ----

def test_concurrent_acquisition_serializes_every_claimant_is_recorded_with_a_distinct_fence():
    from concurrent.futures import ThreadPoolExecutor
    import os

    def one(i):
        c = TestClient(hubapp.app)  # each thread has its own connection: BEGIN IMMEDIATE is the only serializer
        return c.post("/api/missions/claims", headers=HEAD, json={
            "repo": REPO, "atoms": ["target:pi-hub"], "execution": f"sess-{i}", "idempotency_key": idem()}).json()

    assert os.environ["HUB_DB"]
    with ThreadPoolExecutor(6) as pool:
        got = list(pool.map(one, range(6)))
    assert sorted(g["claim"]["atoms"][0]["fence"] for g in got) == [1, 2, 3, 4, 5, 6]
    assert sorted(len(g["conflicts"]) for g in got) == [0, 1, 2, 3, 4, 5]  # each sees only the ones before it
    assert len(ownership("target", "pi-hub").json()["contested"]) == 5
    assert cli.rebuild("ops", True) == 0


def test_a_restart_loses_no_claim_and_a_wiped_projection_rebuilds_from_the_log():
    cid = claim(("branch:feat/x", "pr:9")).json()["claim"]["id"]
    mutate(cid, "checkpoint", **point())
    live = tables()
    store._ready.clear()  # a new process: schema check runs again, connections are new
    db._local.__dict__.clear()
    assert ownership().json()["owner"] == SESSION and tables() == live
    for t in ("mission_claims", "mission_claim_atoms"):
        db.conn().execute(f"DELETE FROM {t}")
    assert ownership().json()["owner"] == "unknown"  # the projection is gone: said, not guessed
    assert cli.rebuild("ops", False) == 0
    assert tables() == live and listing().json()["claims"][0]["checkpoint"]["head_sha"] == SHA


def test_a_stale_holders_late_write_is_rejected_by_its_fence_and_the_new_holder_keeps_the_lease():
    old = claim().json()["claim"]
    new = mutate(old["id"], "takeover", execution=OTHER, reason="idle").json()["claim"]
    assert new["atoms"][0]["fence"] == old["atoms"][0]["fence"] + 1
    clock[0] += 5
    late = mutate(old["id"], "checkpoint", **point(step="late"))
    assert late.status_code == 409 and late.json()["error"] == "superseded"
    held = [c for c in listing().json()["claims"] if c["id"] == new["id"]][0]
    assert held["checkpoint"] is None and held["status"] == "held" and held["last_report"] == new["last_report"]


def test_every_answer_says_advisory_and_none_claims_enforcement():
    cid = claim().json()["claim"]["id"]
    answers = [listing().json(), ownership().json(), mutate(cid, "checkpoint", **point()).json(),
               client.get("/api/missions/claims/conflicts", params={"repo": REPO, "atoms": "pr:1"}, headers=HEAD).json()]
    assert all(a["mode"] == "advisory" for a in answers)
    assert not any(a.get("enforced") for a in answers)
    assert "not a security boundary" in answers[0]["note"]


# ---- QA fixes: clock skew, corrupt stored rows, boolean versions ----

def test_a_future_dated_session_report_cannot_keep_a_lease_active():
    post("claude", [session("session.attached", 10 * 86400, cwd_name="pi-hub")])  # `at` ten days ahead of the hub
    claim()
    clock[0] += 40 * 60
    body = listing().json()["claims"][0]
    assert body["lease"] == "stale" and body["last_report_basis"] == "claim"


def test_a_lease_with_only_a_future_report_is_unknown_not_active():
    ahead = {"logged_at": "2099-01-01T00:00:00+00:00", "tool_at": None, "state": "working"}
    assert claims.lease_state({"status": "held", "last_seen_at": None}, ahead, 1_764_093_600) == "unknown"
    assert claims.lease_state({"status": "held", "last_seen_at": "2025-11-25T18:00:30+00:00"}, None,
                              1_764_093_600 - 30) == "active"  # a few seconds of skew is normal


def corrupt(sql, *args):
    db.conn().execute(sql, args)


def test_a_corrupt_stored_checkpoint_reads_as_unknown_not_a_500():
    cid = claim().json()["claim"]["id"]
    mutate(cid, "checkpoint", **point())
    corrupt("UPDATE mission_claims SET checkpoint = '{not json'")
    r, o = listing(), ownership()
    assert (r.status_code, r.json()["claims"]) == (503, "unknown")
    assert (o.status_code, o.json()["owner"]) == (503, "unknown")


def test_a_corrupt_logged_body_on_an_idempotent_retry_is_503_not_a_500():
    body = {"repo": REPO, "atoms": ["branch:feat/x"], "execution": SESSION, "idempotency_key": "retry-key-0002"}
    assert client.post("/api/missions/claims", headers=HEAD, json=body).status_code == 200
    corrupt("UPDATE mission_events SET body = '{not json' WHERE type = 'claim.granted'")
    r = client.post("/api/missions/claims", headers=HEAD, json=body)
    assert r.status_code == 503 and r.json()["error"] == "unavailable"


@pytest.mark.parametrize("version", [True, False, "1", 1.0, 0, -1])
def test_if_version_is_a_positive_integer_not_a_boolean(version):
    cid = claim().json()["claim"]["id"]
    r = mutate(cid, "release", if_version=version)
    assert r.status_code == 400 and r.json()["error"] == "bad_field"
    assert listing().json()["claims"][0]["status"] == "held"
