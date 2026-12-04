"""The claims ledger's writes and reads (A43 §3.3-3.8, §3.10; ADVISORY). Each function takes the caller's connection
and `now` (seconds) and returns (status, body); the route adds headers. Nothing here knows HTTP or a session.

Advisory means: a second claimant is recorded and its conflicts are reported (never a 409), a take-over of a live
holder is recorded with that holder's state, and no answer here is an authorization. A read that can't be done is the
caller's 503: `sqlite3.Error` propagates, and an owner nobody can name is `unknown`, never `free`.

Every mutation takes an `idempotency_key`. It is the event id (uuid5 of its scope), so a repeat of the same request is
a replay of the same logged event, and the same key with another payload is 422 `idempotency_conflict`: nothing is
executed or appended (§3.8)."""
import hashlib
import json
import re
import secrets
import uuid

from . import claims, project, shown, store

KEY = re.compile(r"[A-Za-z0-9_.:-]{8,80}")
SOURCE = "pi-hub"


def refuse(status, error, detail, **more):
    return status, {"error": error, "detail": detail, "mode": claims.MODE, **more}


def _iso(now):
    return shown.iso(now)


def _hash(body):
    return hashlib.sha256(project.json_text({k: v for k, v in body.items() if k != "idempotency_key"}).encode()
                          ).hexdigest()


def _event_id(op, scope, key):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"pi-hub-claims:{op}:{scope}:{key}"))


def _key(body):
    key = body.get("idempotency_key")
    return key if isinstance(key, str) and KEY.fullmatch(key) else None


def _prior(c, event_id, payload_hash):
    """(None, None) for a key not seen; else ("replay", the logged body) or ("conflict", None)."""
    row = c.execute("SELECT body FROM mission_events WHERE event_id = ?", (event_id,)).fetchone()
    if row is None:
        return None, None
    logged = json.loads(row["body"])  # a corrupt body is a ValueError: the route answers 503, never a guess
    return ("replay", logged) if logged.get("payload_hash") == payload_hash else ("conflict", None)


def _append(c, state, now, etype, entity, body, event_id):
    at = _iso(now)
    logged = store.append(c, {"event_id": event_id, "at": at, "received_at": at, "source": SOURCE,
                              "initiative": claims.OPS, "entity": entity, "type": etype,
                              "body": project.json_text(body), "late": False, "behind": False})
    changes = project.apply(state, logged)
    store.write(c, changes)
    project.fold(state, changes)
    return logged


def _atoms_of(state, claim_id):
    return {k[2]: r for k, r in state["rows"]["mission_claim_atoms"].items() if k[1] == claim_id}


def _execution(c, exec_id):
    """The newest Claude execution row for a session id, or None: the session never attached (no hook)."""
    row = c.execute("SELECT * FROM mission_executions WHERE id = ? AND source = 'claude' ORDER BY logged_at DESC "
                    "LIMIT 1", (exec_id,)).fetchone()
    return dict(row) if row else None


def shaped(c, state, claim, now, executions=None):
    """One claim as the API shows it: stored facts, the derived lease state, and the holder's session."""
    ex = (executions or {}).get(claim["execution"]) if executions is not None else _execution(c, claim["execution"])
    lease = claims.lease_state(claim, ex, now)
    at, basis = claims.last_report(claim, ex, now)
    return {"id": claim["id"], "repo": claim["repo"], "execution": claim["execution"], "mission": claim["mission"],
            "atoms": [{"atom": a, "fence": r["fence"]} for a, r in sorted(_atoms_of(state, claim["id"]).items())],
            "status": claim["status"], "lease": lease, "version": claim["version"],
            "granted_at": claim["granted_at"], "last_report": None if at is None else _iso(at),
            "last_report_basis": basis, "session": {"attached": ex is not None,
                                                    "label": shown.shown(ex, now)["label"] if ex else "Not attached"},
            "reachability": claims.reachability(lease, ex),
            "checkpoint": json.loads(claim["checkpoint"]) if claim["checkpoint"] else None,
            "reason": claim["reason"], "taken_over_by": claim["taken_over_by"], "ended_at": claim["ended_at"]}


def _live(state):
    return [r for r in state["rows"]["mission_claims"].values() if r["status"] == claims.LIVE]


def conflicts_for(state, repo, atoms, execution):
    """The live claims (other than `execution`'s own) that overlap `atoms`, each with the atoms that clash."""
    out = []
    for row in _live(state):
        if row["execution"] == execution:
            continue
        theirs = list(_atoms_of(state, row["id"]))
        hit = claims.overlaps(repo, atoms, row["repo"], theirs)
        if hit:
            out.append({"claim": row["id"], "execution": row["execution"], "repo": row["repo"], "atoms": hit})
    return out


def _grant_body(state, req, claim_id, repo, atoms, mission):
    rows = list(state["rows"]["mission_claim_atoms"].values())
    return {"claim": claim_id, "repo": repo, "execution": req["execution"], "mission": mission,
            "atoms": [{"atom": a, "fence": claims.next_fence(rows, repo, a)} for a in atoms]}


def _bad_grant(body):
    """A 400 for a grant request that isn't well formed, else None."""
    exec_id, mission = body.get("execution"), body.get("mission")
    if not isinstance(exec_id, str) or not 1 <= len(exec_id) <= 80 or re.search(r"[\x00-\x1f\x7f]", exec_id):
        return refuse(400, "bad_field", "execution is the session id, 1 to 80 characters.")
    if mission is not None and not (isinstance(mission, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", mission)):
        return refuse(400, "bad_field", "mission is an initiative slug.")
    return None


def _claim_id(now):
    return f"clm_{int(now * 1000):011x}{secrets.token_hex(5)}"


def _unknown_claim():
    """The projection has no row for a claim that was just written or replayed: unknown, never an empty success."""
    return refuse(503, "unavailable", "The claim can't be read back. Treat it as unknown.")


def _done(c, state, claim_id, now, replayed=False, **more):
    """The 200 for a transition: the claim as the ledger now shows it (a 503 `unavailable` if it can't be read back)."""
    claim = state["rows"]["mission_claims"].get((claims.OPS, claim_id))
    if claim is None:
        return _unknown_claim()
    return 200, {"ok": True, "replayed": replayed, "mode": claims.MODE, "claim": shaped(c, state, claim, now), **more}


def _gate(c, op, scope, body):
    """(early response or None, event id, payload hash, prior kind, prior body) for a keyed request."""
    key = _key(body)
    if key is None:
        return refuse(400, "bad_field", "idempotency_key is 8 to 80 letters, digits or _.:-"), None, None, None, None
    eid, digest = _event_id(op, scope, key), _hash(body)
    kind, logged = _prior(c, eid, digest)
    if kind == "conflict":
        return (refuse(422, "idempotency_conflict", "That key was used for a different request."), eid, digest, kind,
                None)
    return None, eid, digest, kind, logged


def grant(c, body, now):
    """Records a claim and reports what it overlaps (§3.3, advisory: granted even when it conflicts)."""
    bad = _bad_grant(body)
    repo = claims.normal_repo(body.get("repo"))
    atoms, why = claims.normal_atoms(body.get("atoms"))
    if bad or repo is None or atoms is None:
        return bad or refuse(400, "bad_field", "repo is owner/name." if repo is None else why)
    scope = f"{repo}:{hashlib.sha256(' '.join(atoms).encode()).hexdigest()[:16]}"
    early, eid, digest, kind, logged = _gate(c, "claim", scope, body)
    state = store.load_state(c, claims.OPS)
    if early:
        return early
    if kind == "replay":
        return _done(c, state, logged["claim"], now, replayed=True)
    mission = body.get("mission")
    event = {**_grant_body(state, body, _claim_id(now), repo, atoms, mission), "payload_hash": digest,
             "conflicts": conflicts_for(state, repo, atoms, body["execution"])}
    _append(c, state, now, "claim.granted", event["claim"], event, eid)
    return _done(c, state, event["claim"], now, enforced=False, conflicts=event["conflicts"],
                 reported=bool(event["conflicts"]))


def _version(v):
    return isinstance(v, int) and not isinstance(v, bool) and v >= 1


def _held(state, claim_id, body):
    """(claim row, None) or (None, a refusal): the claim exists and is the version the caller saw."""
    row = state["rows"]["mission_claims"].get((claims.OPS, claim_id))
    if row is None:
        return None, refuse(404, "no_such_claim", "There is no such claim.")
    seen = body.get("if_version")
    if seen is not None and not _version(seen):
        return None, refuse(400, "bad_field", "if_version is the claim's version, a whole number of 1 or more.")
    if seen is not None and seen != row["version"]:
        return None, refuse(409, "version_conflict", "The claim changed since you read it.", version=row["version"])
    if row["status"] != claims.LIVE:
        return None, refuse(409, "superseded", f"The claim is {row['status']}.", claim_status=row["status"],
                            taken_over_by=row["taken_over_by"])
    return row, None


def _checked(c, claim_id, op, body, now):
    """Common front of release, checkpoint and take-over: (early response or None, state, held row, event id, hash).
    The row is set exactly when the early response is None."""
    early, eid, digest, kind, logged = _gate(c, op, claim_id, body)
    state = store.load_state(c, claims.OPS)
    if early:
        return early, state, None, eid, digest
    if kind == "replay":
        return (_done(c, state, (logged or {}).get("claim", claim_id), now, replayed=True), state, None, eid,
                digest)
    row, refused = _held(state, claim_id, body)
    return refused or (None if row else _unknown_claim()), state, row, eid, digest


def release(c, claim_id, body, now):
    early, state, _, eid, digest = _checked(c, claim_id, "release", body, now)
    if early:
        return early
    reason = body.get("reason")
    if reason is not None and not (isinstance(reason, str) and len(reason) <= claims.LIMITS["reason"]):
        return refuse(400, "bad_field", "reason is up to 200 characters.")
    _append(c, state, now, "claim.released", claim_id, {"claim": claim_id, "reason": reason, "payload_hash": digest},
            eid)
    return _done(c, state, claim_id, now)


def checkpoint(c, claim_id, body, now):
    point, why = claims.pending_checkpoint(body)
    if point is None:
        return refuse(400, "bad_field", why)
    early, state, _, eid, digest = _checked(c, claim_id, "checkpoint", body, now)
    if early:
        return early
    _append(c, state, now, "checkpoint.saved", claim_id, {"claim": claim_id, "checkpoint": point,
                                                          "payload_hash": digest}, eid)
    return _done(c, state, claim_id, now)


def takeover(c, claim_id, body, now):
    """Records a take-over with its reason (§3.5). ADVISORY and UNVERIFIED: no GitHub reader exists yet, so the heads
    are the taker's own words (`unverified: true`), and a live holder is taken over with a warning, not refused."""
    reason, taker = body.get("reason"), body.get("execution")
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= claims.LIMITS["reason"]:
        return refuse(400, "bad_field", "reason is 1 to 200 characters.")
    if _bad_grant({"execution": taker}):
        return refuse(400, "bad_field", "execution is the taker's session id.")
    head = body.get("seen_head")
    if head is not None and not (isinstance(head, str) and claims.SHA.fullmatch(head)):
        return refuse(400, "bad_field", "seen_head is a git SHA.")
    early, state, row, eid, digest = _checked(c, claim_id, "takeover", body, now)
    if early or row is None:
        return early or _unknown_claim()
    if row["execution"] == taker:
        return refuse(400, "bad_field", "The holder can't take over its own claim.")
    old = shaped(c, state, row, now)
    atoms = [a["atom"] for a in old["atoms"]]
    event = {**_grant_body(state, {"execution": taker}, _claim_id(now), row["repo"], atoms, row["mission"]),
             "old": claim_id, "old_execution": row["execution"], "old_state": old["lease"],
             "old_last_report": old["last_report"], "checkpoint": old["checkpoint"], "seen_head": head,
             "verified_heads": None, "unverified": True, "reason": reason.strip(),
             "tunables": dict(claims.TUNABLES), "payload_hash": digest}
    _append(c, state, now, "claim.taken_over", event["claim"], event, eid)
    warning = None if old["lease"] in ("stale", "expired") else f"The holder was {old['lease']}, not stale."
    return _done(c, state, event["claim"], now, enforced=False, taken_from=claim_id, unverified=True,
                 warning=warning, last_checkpoint=old["checkpoint"])


# ---- reads ----

def _executions(c, ids):
    if not ids:
        return {}
    marks = ", ".join("?" * len(ids))
    rows = c.execute(f"SELECT * FROM mission_executions WHERE source = 'claude' AND id IN ({marks}) "
                     "ORDER BY logged_at", tuple(ids)).fetchall()
    return {r["id"]: dict(r) for r in rows}  # the newest row of each id wins


def listing(c, now, repo=None, atom=None, lease=None):
    """The execution-state read: every claim with its lease state and holder, the attached sessions, and the sources
    that were and weren't read. Raises sqlite3.Error when the ledger can't be read."""
    store.ready()
    state = store.load_state(c, claims.OPS)
    rows = sorted(state["rows"]["mission_claims"].values(), key=lambda r: r["seq"], reverse=True)
    execs = _executions(c, {r["execution"] for r in rows})
    out = [shaped(c, state, r, now, execs) for r in rows if repo in (None, r["repo"])]
    if atom:
        out = [s for s in out if any(a["atom"] == atom for a in s["atoms"])]
    if lease:
        out = [s for s in out if s["lease"] == lease]
    return {"mode": claims.MODE, "enforced": False, "as_of": _iso(now), "claims": out, "sessions": sessions(c, now),
            "tunables": dict(claims.TUNABLES), "sources": sources_read(),
            "note": "Only attached sessions are shown. Advisory: a coordination record, not a security boundary; nothing "
            "here allows or blocks anything."}


def sources_read():
    """What this read did and didn't look at. GitHub is not read until the reporter App exists (A43 §3.10 O6), so
    claim-less open PRs are not part of any answer and the answer says so."""
    return {"claims": "ok", "executions": "ok", "github": "not_read"}


def sessions(c, now, limit=50):
    """Active Claude sessions (not ended), newest first, as the lease sees them."""
    rows = c.execute("SELECT * FROM mission_executions WHERE source = 'claude' AND state != 'ended' "
                     "ORDER BY logged_at DESC LIMIT ?", (limit,)).fetchall()
    return [{"execution": r["id"], "title": r["title"], "initiative": r["initiative"],
             "label": shown.shown(dict(r), now)["label"], "last_report": r["logged_at"]} for r in rows]


def conflicts_read(c, now, repo, atoms):
    """What `atoms` would overlap before a claim is made (§3.10 O2), advice only. `complete` is false: open PRs with no
    claim are not read, so "no conflicts" is never the whole story."""
    store.ready()
    state = store.load_state(c, claims.OPS)
    found = conflicts_for(state, repo, atoms, None)
    execs = _executions(c, {f["execution"] for f in found})
    for f in found:
        claim = state["rows"]["mission_claims"].get((claims.OPS, f["claim"]))
        f["lease"] = claims.lease_state(claim, execs.get(f["execution"]), now) if claim else "unknown"
    return {"mode": claims.MODE, "enforced": False, "as_of": _iso(now), "repo": repo, "atoms": atoms,
            "conflicts": found, "complete": False, "sources": sources_read()}


KIND_ATOM = {"branch": "branch", "worktree": "branch", "pr": "pr", "target": "target", "objective": "objective",
             "contract": "contract"}


def ownership(c, now, repo, kind, name):
    """Who owns a branch, PR, worktree or target, from the ledger alone (§3.10 O1): no message to any session. No
    record is the explicit `owner: unknown`, never an empty list and never "free". A claim that has ended or been
    taken over stays the owner of record, with its state."""
    store.ready()
    atom = claims.normal_atom(f"{KIND_ATOM[kind]}:{name}")
    if atom is None:
        return None
    state = store.load_state(c, claims.OPS)
    base = {"mode": claims.MODE, "enforced": False, "as_of": _iso(now), "repo": repo, "kind": kind, "name": name}
    ids = {k[1] for k, r in state["rows"]["mission_claim_atoms"].items() if k[2] == atom and r["repo"] == repo}
    found = [state["rows"]["mission_claims"].get((claims.OPS, i)) for i in ids]
    if any(r is None for r in found):  # an atom row with no claim row: the ledger is inconsistent, not "unowned"
        return {**base, "owner": "unknown", "basis": "inconsistent", "claim": None, "contested": []}
    rows = sorted((r for r in found if r), key=lambda r: r["seq"])
    if not rows:
        return {**base, "owner": "unknown", "basis": "none", "claim": None, "contested": []}
    live = [r for r in rows if r["status"] == claims.LIVE]
    record = (live or rows)[-1]
    shaped_claim = shaped(c, state, record, now)
    return {**base, "owner": record["execution"], "initiative": record["mission"], "basis": "claim",
            "claim": record["id"], "claim_state": shaped_claim["lease"], "last_report": shaped_claim["last_report"],
            "reachability": shaped_claim["reachability"], "contested": [r["id"] for r in live if r is not record]}
