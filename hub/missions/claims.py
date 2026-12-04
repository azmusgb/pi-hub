"""Claims, leases and ownership, ADVISORY (A43 §3, §3.10; plan 2026-12-04-a43-c1-advisory-claims). Pure functions: no
clock, database or network. The routes (claims_routes.py) read and write; this module decides.

A claim names one repository and a set of atoms (§3.1). Two live claims conflict when they share the repo and an
exclusive atom, or overlapping `path:` directories, or a `contract:` atom in any repository. In advisory mode a
conflict is REPORTED, never refused: nothing here, and nothing that reads it, allows or denies any operation.

Claim events live in the system initiative `ops` (§4), written by Pi Hub itself (source `pi-hub`), and `apply` folds
them into `mission_claims` and `mission_claim_atoms` (project.KEYS), so rebuild = live like every other projection.
The lease is never stored: `lease_state` recomputes it from the last report whenever it is read (§3.4)."""
import json
import re

from .contract import parse_at

OPS = "ops"
EVENTS = frozenset({"claim.granted", "claim.released", "claim.taken_over", "checkpoint.saved"})
MODE = "advisory"
# §3.4 defaults, in seconds. A future PR moves them into the policy source's `tunables` (D1).
TUNABLES = {"quiet_after": 600, "stale_after": 1800, "waiting_hold": 7200, "tool_report_every": 300, "path_depth": 3}
LIVE = "held"  # a claim's stored status; the other two are `released` and `taken_over`
EXCLUSIVE = ("objective", "task", "pr", "branch", "target")
KINDS = EXCLUSIVE + ("path", "pathread", "contract")
MAX_ATOMS, MAX_ATOM = 20, 120
REPO = re.compile(r"[a-z0-9][a-z0-9._-]{0,99}/[a-z0-9][a-z0-9._-]{0,99}")
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
SHA = re.compile(r"[0-9a-f]{7,64}")
LIMITS = {"step": 80, "next_action": 200, "reason": 200}


def _text(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def normal_repo(value):
    """`owner/name` lower-cased, or None."""
    repo = value.strip().lower() if isinstance(value, str) else ""
    return repo if REPO.fullmatch(repo) else None


def normal_atom(value):
    """One atom in its canonical form, or None. A path is cut to `path_depth` segments and ends in `/` (§3.1)."""
    if not isinstance(value, str) or len(value) > MAX_ATOM or CONTROL.search(value) or ":" not in value:
        return None
    kind, _, rest = value.partition(":")
    if kind not in KINDS or not rest.strip() or rest != rest.strip():
        return None
    if kind in ("path", "pathread"):
        parts = [p for p in rest.split("/") if p]
        if not parts or ".." in parts or "." in parts or rest.startswith("/"):
            return None
        return f"{kind}:{'/'.join(parts[:TUNABLES['path_depth']])}/"
    if kind == "pr":
        return f"pr:{int(rest)}" if rest.isdigit() and int(rest) > 0 else None
    if kind == "task" and rest.count(":") != 1:
        return None
    return value


def normal_atoms(values):
    """(sorted unique canonical atoms, None) or (None, why)."""
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_ATOMS:
        return None, f"atoms is a list of 1 to {MAX_ATOMS} atoms"
    out = set()
    for v in values:
        atom = normal_atom(v)
        if atom is None:
            return None, f"not an atom this hub knows: {str(v)[:40]}"
        out.add(atom)
    return sorted(out), None


def _segments(atom):
    return atom.partition(":")[2].strip("/").split("/")


def _prefix(a, b):
    n = min(len(a), len(b))
    return a[:n] == b[:n]


def atoms_conflict(mine, theirs):
    """Whether two atoms of two claims in the SAME repository conflict (§3.1 table). Reads conflict with nothing; a
    contract atom is compared by the caller across repositories."""
    ka, kb = mine.partition(":")[0], theirs.partition(":")[0]
    if ka == "path" and kb == "path":
        return _prefix(_segments(mine), _segments(theirs))
    return ka == kb and ka in EXCLUSIVE + ("contract",) and mine == theirs


def overlaps(repo, atoms, other_repo, other_atoms):
    """The atoms of `atoms` that conflict with a claim of `other_atoms` in `other_repo`: same repository, or any
    repository for a contract atom."""
    out = []
    for a in atoms:
        for b in other_atoms:
            same = repo == other_repo
            if (a.startswith("contract:") and a == b) or (same and atoms_conflict(a, b)):
                out.append(a)
                break
    return out


def next_fence(rows, repo, atom):
    """The highest fence ever granted for `atom` in `repo`, plus 1 (§3.3). Released claims count: rows are kept."""
    return 1 + max((r["fence"] for r in rows if r["repo"] == repo and r["atom"] == atom), default=0)


SKEW = 60  # seconds a source's clock may run ahead of the hub's before its report stops counting


def last_report(claim, execution, now):
    """(seconds or None, source) of the claim holder's latest sign of life: the later of the claim's own last_seen_at
    (grant, checkpoint: the hub's clock) and its execution's last report (§3.4). A time that can't be read is not a
    report, and neither is one dated more than SKEW ahead of `now`: a source's own clock can't hold a lease open."""
    times = []
    own = parse_at(claim.get("last_seen_at"))
    if own:
        times.append((own.timestamp(), "claim"))
    if execution:
        for col in ("logged_at", "tool_at"):
            t = parse_at(execution.get(col))
            if t and t.timestamp() <= now + SKEW:
                times.append((t.timestamp(), "execution"))
    return max(times) if times else (None, None)


def lease_state(claim, execution, now):
    """The derived lease state (§3.4), evaluated in the spec's order. `unknown` when the claim has no readable time:
    never `active` and never free. `execution` is the holder's mission_executions row, or None when it never attached
    (no hook): then only the claim's own times renew it."""
    if claim["status"] == "released":
        return "released"
    if claim["status"] == "taken_over":
        return "taken_over"
    if execution and execution.get("state") == "ended":
        return "expired"
    at, _ = last_report(claim, execution, now)
    if at is None:
        return "unknown"
    age = now - at
    if age < TUNABLES["quiet_after"]:
        return "active"
    if execution and execution.get("state") == "turn_finished" and age < TUNABLES["waiting_hold"]:
        return "waiting"
    return "quiet" if age < TUNABLES["stale_after"] else "stale"


def reachability(state, execution):
    """Why the holder may not be reached, for display only; never an input to a lease or a take-over (§3.10 O3)."""
    if state in ("expired",):
        return "ended"
    if execution is None:
        return "no_hook"
    if state == "stale":
        return "idle"
    if state == "unknown":
        return "unknown"
    return "reporting"


def pending_checkpoint(body):
    """(checkpoint dict, None) or (None, why) from a request body. No prompts, replies, paths or file contents (§3.7)."""
    out = {}
    for field, limit in (("step", LIMITS["step"]), ("next_action", LIMITS["next_action"])):
        v = body.get(field)
        if not isinstance(v, str) or not v.strip() or len(v) > limit or CONTROL.search(v):
            return None, f"{field} is text of 1 to {limit} characters"
        out[field] = v.strip()
    sha, branch = body.get("head_sha"), body.get("branch")
    if not isinstance(sha, str) or not SHA.fullmatch(sha):
        return None, "head_sha is a git SHA"
    if not isinstance(branch, str) or not 1 <= len(branch) <= 100 or CONTROL.search(branch):
        return None, "branch is a branch name"
    return {**out, "head_sha": sha, "branch": branch}, None


# ---- the projection (called from project.apply) ----

def _claim_row(event, body, **more):
    return {"initiative": OPS, "id": body["claim"], "repo": body["repo"], "execution": body["execution"],
            "mission": body.get("mission"), "status": LIVE, "version": 1, "granted_at": event["at"],
            "last_seen_at": event["at"], "ended_at": None, "reason": None, "taken_over_by": None,
            "checkpoint": None, "seq": event["seq"], **more}


def _atom_rows(body):
    return [("put", "mission_claim_atoms", {"initiative": OPS, "claim": body["claim"], "atom": a["atom"],
                                            "repo": body["repo"], "fence": a["fence"]}) for a in body["atoms"]]


def _update(state, claim, event, **more):
    row = state["rows"]["mission_claims"].get((OPS, claim))
    return [("put", "mission_claims", {**row, "version": row["version"] + 1, "seq": event["seq"], **more})] if row \
        else []


def apply(state, event):
    """The changes one claim event makes. A claim an event names but the tables lack changes nothing: the route checked
    first, and a rebuild folds in `seq` order."""
    body, etype = event["body"], event["type"]
    if etype == "claim.granted":
        return [("put", "mission_claims", _claim_row(event, body)), *_atom_rows(body)]
    if etype == "claim.released":
        return _update(state, body["claim"], event, status="released", ended_at=event["at"],
                       reason=body.get("reason"))
    if etype == "checkpoint.saved":
        return _update(state, body["claim"], event, last_seen_at=event["at"], checkpoint=_text(body["checkpoint"]))
    changes = _update(state, body["old"], event, status="taken_over", ended_at=event["at"], reason=body["reason"],
                      taken_over_by=body["claim"])
    new = _claim_row(event, body, reason=body["reason"],
                     checkpoint=_text(body["checkpoint"]) if body.get("checkpoint") else None)
    return changes + [("put", "mission_claims", new), *_atom_rows(body)]
