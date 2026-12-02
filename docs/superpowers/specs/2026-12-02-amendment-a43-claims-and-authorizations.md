# Amendment A43: Claims, leases and the D2 merge authorization, reopened

Date: 2026-12-02 · Status: **proposed**. This is a proposal until this PR merges. Nothing below is built or approved
by being written down. Section 10 records the owner's decisions of 2 Dec 2026; those decisions are the direction, not
an approval of the design details this text adds.

Amends:
- **A35 §6.1**: adds a `Claim` entity (§3) and gives the `Authorization` entity ("off in v1") a defined shape (§5.2).
- **A35 §7.4**: new routes under `/api/missions/claims`, `/api/missions/authorizations` and the merge executor (§4).
- **A35 §9.4 and §11**: authorization becomes real, but only through GitHub protection and the executor (§5). Direction
  stays advisory everywhere else.
- **A35 §21.3 / D11**: answered "not now; revisit at M4" on 24 Nov; reopened on new evidence (§5.1) and **approved in
  direction on 2 Dec** (§10), subject to staged validation and intentional repository visibility.
- **Baseline §10**: rows changed and added (§6.5). Two of them change what the baseline says today; §6.5 states each.

Builds on:
- A35: the ledger, event log, per-source keys, execution freshness (§7.5), session lineage (§7.3), and the M0 spike
  (§21.2), which already verified the GitHub enforcement path.
- A33: decisions.
- Baseline D1/D7: `release:<target>` records.
- The release validation evidence spec (1 Dec 2026, R3): the Pi's root-owned verifier and policy, reused in §5.8.

Leaves unchanged:
- Every repo's tests, gates and deploy mechanisms, except where §6.2 and §6.5 say so.
- print-lab's printing rules. Nothing here starts, queues or approves a print.
- The owner's `CLAUDE.md`, and the rule that merges happen on the owner's chat "merge". The authorization in §5 is
  how that word gets enforced by GitHub, not a substitute for it.

Read on 2 Dec 2026:
- pi-hub `f372bfa`: A35 including §21-22, `hub/missions/store.py`, `deploy/pi-hub-pre-receive`,
  `deploy/pi-hub-release`, `tests/gates.sh`, the release validation evidence spec.
- LocalAI `330b0ec` (`scripts/local-ci.mjs` through `gh api`), appliance-ui `3718ea4`, print-lab `3153ef4`.
- GitHub settings through `gh api`: visibility, protection, workflows.
- Two earlier private session notes (a credential audit and a protection plan). They are data, not a source of
  decisions, and their contents are not reproduced here (§7.2).

Facts this text relies on:
- All four repos (pi-hub, LocalAI, print-lab, appliance-ui) are public.
- The GitHub Actions app id is 15368.
- No branch is protected anywhere. Sessions' `gh` token is the owner's admin OAuth token.
- `local-ci` (LocalAI) and `gates` (pi-hub) are statuses posted with that token.
- pi-hub has no GitHub CI: its gate runs on the Pi after `git push pi main`. LocalAI has no GitHub Actions: it uses
  `local-ci` on the Mac and `npm run ship`. appliance-ui has `ci.yml` (job `test`); print-lab has `checks.yml`
  (jobs `lint`, `test`). Both run on pull requests and on pushes to `main`.

Before this PR, an independent review read the first draft and found 4 blockers and 7 major issues (§11.2). The owner
then decided D1-D7 and D11 and listed ten required corrections; §11.1 answers each.

## 1. Why

Measured 2 Dec 2026.

**Collisions are found by hand:**
- LocalAI #640 duplicated #639 and was closed "in favour of" it.
- pi-hub #363 merged before its review fixes, which landed in #373.
- The Insights report counts 74 parallel-session overlap events across 88 sessions.

**Merges aren't tied to green checks on the exact revision.** Merges in the last 14 days whose head SHA wasn't
all-green:

| Repo | Not all-green / merged | Notes |
|---|---|---|
| appliance-ui | 19 / 47 | |
| LocalAI | 29 / 107 | #661 and #662 were merged on GitHub before `local-ci` ran |
| print-lab | 13 / 33 | #120 and #121 merged with `test` cancelled; #113 with `test` failing |
| pi-hub | every merge | it has no GitHub checks |

**No repo's `main` is protected.** All four return "Branch not protected", and the sessions' token is admin on all
of them.

**A35 records sessions but not who owns what.** Its §11 is advisory.

## 2. Goals, non-goals, boundaries

### 2.1 Goals, non-goals, anti-goals

Goals:
- One durable, auditable answer to "who is working on this, and are they still there?"
- Safe expiry and explicit, verified, fenced recovery.
- A merge that GitHub enforces against the owner's approval of the exact PR, base, head SHA and policy.
- Enforcement that sessions cannot edit: workflows, deploy scripts, gates, the policy and the authorization code are
  protected (§5.6).

Non-goals:
- A scheduler or queue.
- A new store, service, framework or dashboard. Everything here is rows and events in A35's ledger, shown on
  `/missions`. The merge executor (§5.5) is a route and a worker inside Pi Hub, not a service.
- Stopping a deliberately malicious process on the Mac. Claims and fences are **mistake guards** (§2.2).

Anti-goals:
- A claim never authorizes anything.
- A tap never deploys, restarts, prints or changes a house setting (A33 and A35 are unchanged). A merge tap merges
  one reviewed PR; nothing else.

### 2.2 What is a boundary and what is a convenience

Correction 7. The two kinds are different in kind, and this amendment names which each mechanism is.

**Integrity and convenience tooling.** It stops mistakes: a stale worker, a forgotten claim, a wrong SHA. A session
running as the owner can bypass every item here, because it reads the same files and keys the owner does:
- The pinned home MCP install and its tools.
- Local hooks and guards: `~/.claude` settings and deny/ask rules, the ask-first-guard, the cooperative `merge`
  guard, the mission hook.
- Claims, leases, fences and checkpoints (§3), and the `-o claim=` push option.
- `local-ci` and `gates` statuses, `--unclaimed`, `-o recover=`, and Mac-signed validation evidence (the runner key
  is on the Mac).
- `CLAUDE.md` and memory rules.

**Real security boundaries.** Each holds only if the credential that could undo it is not on the Mac:
- **GitHub protection** with `enforce_admins` on, checks pinned to an `app_id`, and **session tokens without
  administration** (§7.1). Settings are changed only with the owner's admin credential in the browser.
- **Root-owned Pi hooks** and a deploy identity with no shell and no sudo (§6.2).
- **App-held keys:** Pi Hub's GitHub App key lives in the Pi's root-owned secrets and is never on the Mac (§5.5).
- **GitHub Actions identity** (app 15368) for checks that a session can't post (§5.8).

Each row in §6.1 says which kind it is. Until a boundary's prerequisite ships (D4, D6), the row stays convenience and
says so. No document, status line or UI text may call a convenience mechanism "enforced".

## 3. Claims

### 3.1 Scope atoms

A claim names one repository (canonical `owner/name`, lower-cased, with GitHub's numeric repo id recorded beside it)
and a set of atoms. Two live claims conflict when they share the repository and a conflicting atom, or when they share
a contract atom in any repositories.

| Atom | Form | Conflicts with |
|---|---|---|
| objective | `objective:<slug>` | the same objective |
| task | `task:<initiative>:<task>` | the same task |
| pr | `pr:<n>` | the same PR |
| branch | `branch:<name>` | the same branch |
| path, write | `path:<dir>/` (deepest common directory of the intended changes, at most 3 segments) | a `path` write that equals, contains, or is contained by it, compared by segment |
| path, read | the same form | nothing |
| target | `target:<release target>` | the same target |
| contract | `contract:<id>` (no repository part) | the same contract, in any repository, when either side writes it |

**Path granularity (D7, decided).** The 3-segment rule is the initial setting. It misses two kinds of overlap, which
get explicit scopes instead of finer paths:

- **Shared contracts.** The policy source (§5.6) holds a `contracts` map: `contract:<id>` → the paths in each
  repository that define or vendor it. Pi Hub **derives** the contract atom from a claim's path atoms, shows it, and
  conflicts on it. A claim that writes `docs/contracts/` in pi-hub and one that writes the consumer's copy conflict
  through `contract:mission-events`, even though their paths never overlap. Consumers that only read hold `read`.
  The map starts with the contracts the cross-repo check already tracks (lab sync schema, quick-print start reference,
  house-facts endpoints, key headers, framing, kit versions); C1 writes the first entries from that list.
- **Cross-repository dependencies.** A kit release in appliance-ui and its consumer syncs are one objective in four
  repos. The claim states `objective:<slug>` in each repository; the objective atom conflicts across repositories when
  it has the same slug and the policy source lists it as `cross_repo`. A dependency that isn't a conflict (a sync that
  must come after a release) is a `blocks` dependency in A35's model, not a claim.

The 3-segment limit is a policy value (§3.4). Too many false conflicts, or a missed one, is read from the claim
counters (§8) and the value or a contract entry is changed by PR.

### 3.2 Record

| Field | Notes |
|---|---|
| id | `clm_<ulid>` |
| repo, repo_id, atoms[] | as in §3.1 |
| execution | the A35 execution holding it; lineage carries over after `/clear`, resume or compaction |
| state | `active` · `quiet` · `waiting` · `stale` · `released` · `taken_over` · `expired` |
| fence | a per-atom integer, fixed when the claim is granted (§3.3) |
| version | an integer for compare-and-set |
| lease columns | `last_seen_at`, `lease_until`: in-place columns, recomputed when read (§3.4) |
| checkpoint | the latest one (§3.7) |
| idempotency | `scope`, `key`, `payload_hash` (§3.8) |
| reason | required for a take-over or an owner override |

### 3.3 Acquisition is atomic and replayable

`POST /api/missions/claims` `{repo, atoms, execution, idempotency_key}` runs in one SQLite `BEGIN IMMEDIATE`
transaction. With one writer, steps 1 and 2 can't interleave.

1. Read every live claim (`active`, `quiet`, `waiting`, `stale`) for the repo, and every live claim holding a derived
   contract atom, and test each atom for conflict. This read is the guarantee for `path:` overlap. A unique index can
   only catch equal atoms; the partial unique index on exclusive atoms is a second net for those alone.
2. If nothing conflicts, compute each atom's fence (the highest fence ever granted for that atom, plus 1). Append
   `claim.granted` **in the same transaction**, with the atoms and fences in its body, then write the projection
   from that event. Replay folds `claim.granted` by `seq` and takes fences from the body, so replay equals live.
3. If something conflicts, return `409` with the holder's execution, title, state, last report and checkpoint. A
   refusal is **not** appended to the log. Refusals count against the source's rate limit (A35: 60 a minute).

`mission_claims`, `mission_claim_atoms` and `mission_authorizations` are added to `project.KEYS`. The lease columns
are added to the in-place set (like executions' `tool_*`), so `replay()`/`differences()` cover them.

### 3.4 Lease: long work told apart from abandoned work

Claims renew from the execution's existing A35 events (`turn.*`, `tool.*`, `session.*`). One addition: while a tool
runs, the hook re-sends `tool.running` for the same tool every 5 minutes, in place. That is the liveness signal a
crashed process stops sending.

**These timings are defaults (D1, decided).** They are read from the `tunables` block of the policy source (§5.6) when
Pi Hub starts, and each is shown with its effective value on `/missions` (§8). A change is a normal PR (a tunable, not
an enforcement change: no scoped authorization, §5.6). Claim state is recomputed on read, so a changed value
reclassifies live claims at once; every `claim.taken_over` records the values in force.

Evaluated in this order when a claim is read:

| # | Condition | State | Can be taken over by |
|---|---|---|---|
| 1 | `session.ended` | `expired` (freed) | — |
| 2 | last report within 10 min | `active` | the owner |
| 3 | last report was `turn.finished`, within 2 h; or within 24 h when the claim holds a `pr:` atom with an open decision from that execution | `waiting` | the owner |
| 4 | last report 10-30 min ago | `quiet` ("No report since HH:MM") | the owner |
| 5 | otherwise | `stale` | any attached session, under §3.5 |

Defaults: `quiet_after` 10 min, `stale_after` 30 min, `waiting_hold` 2 h, `waiting_hold_decision` 24 h,
`tool_report_every` 5 min, `path_depth` 3.

- A 40-minute gate run keeps its claim through its 5-minute `tool.running` reports.
- A session killed mid-tool goes `quiet` at 10 min and `stale` at 30.
- A session left at its prompt holds the claim for 2 hours, or for a day if the owner owes it a decision.
- There is no "Mac asleep" state. Every Mac source going silent shows as `quiet` or `stale`, and the owner decides.

### 3.5 Take-over, verified and fenced

Stale-claim take-over is approved (D2). It is a recovery operation, so it checks what is true now rather than what the
claim last said.

`POST /claims/{id}/takeover {reason, if_version, seen_head}` is allowed per the §3.4 table. Pi Hub, not the caller:

1. **Recomputes the state** inside the transaction. A holder that reported while the request was in flight is no
   longer `stale`; the request fails `409 version_conflict` with the current row.
2. **Verifies the current work from GitHub.** For a `pr:` or `branch:` atom it reads the PR head and the branch head.
   If either differs from `seen_head` (what the taker saw), the request is refused with the new heads: the holder
   pushed since, and the taker must look again. The verified heads go into the event.
3. **Requires a reason**, free text up to 200 characters, kept in `claim.taken_over` and in the A33 decision if one
   was raised.
4. **Fences.** The new holder gets a new claim whose fences are each atom's highest + 1, so every operation that
   checks fences refuses the old holder's.
5. **Records it for audit.** `claim.taken_over` holds the old and new executions and claim ids, the old holder's state
   and last report time, the last checkpoint, the verified heads, the reason, the policy values in force and
   `unverified: false`.
6. **Hands over only what is on GitHub.** The new holder starts from the verified branch head. The old holder's
   unpushed work is unknown; the take-over view says "Last checkpoint head <sha>, branch head <sha>" so a difference
   is visible.
7. **Tells the old holder once.** Its next report gets `409 superseded` with the new holder (§3.8) and, through the
   hook's one-shot advisory context, a request to stop. "Delivered" never means "applied" (A35 §21.1).
8. **Invalidates authorizations.** A take-over of a `pr:` claim marks every authorization on that PR `invalidated`
   (`reason: taken_over`) and arms nothing for it (§5.4).

If GitHub can't be read, a session's take-over is **refused**: it can't be verified. The owner may take over with a
reason; the event then carries `unverified: true` and the take-over view and the daily sweep list it.

**What fences gate:** only the operations in §6.1. GitHub can't check a fence, so a merge by a superseded worker is
stopped by the authorization being invalidated, not by the fence.

**Decisions:** a session refused by a claim that isn't stale may raise an A33 decision ("take over X from Y?"). The
answer becomes the take-over's reason.

### 3.6 Compare-and-set

Every transition carries `if_version`. A mismatch returns `409 version_conflict` with the current row. The spool
and drainer (A35 M1a) retry with the same key.

### 3.7 Checkpoints

`checkpoint.saved {claim, step ≤80, head_sha, branch, next_action ≤200}`. A35's privacy rule holds: no prompts,
replies, tool inputs or outputs, file contents or reasoning. Worktree paths are not sent; the branch and SHA are
enough to resume. A take-over hands the latest checkpoint to the new holder, which starts a new execution with
`resumes: <old execution>` in its lineage. Checkpoints are reported (A35 §8 trust), never verified.

### 3.8 Idempotency, conflicting payloads and late events

Correction 6. Every mutating route takes an `idempotency_key`.

**Namespace.** A key is unique within `scope = <operation kind>:<repo_id>:<target>` and the source, never globally:

| Operation kind | Target in the scope | Key the caller sends |
|---|---|---|
| `claim` | the sorted atom list's digest | a ULID per attempt, reused on retry |
| `takeover` | the claim id | a ULID per attempt |
| `authorize` | `pr:<n>` | `sha256(repo_id, pr, head_sha, tap nonce)` |
| `merge` | `pr:<n>` | `merge:<pr>:<head_sha>` |
| `release` | the release target | the commit SHA |
| `checkpoint`, `release_claim` | the claim id | a ULID per attempt |

A `merge` key naming the same PR and head SHA is the same operation however often it is called.

**Payload binding.** Pi Hub stores `payload_hash`, the SHA-256 of the canonical JSON of the request body without the
key. A repeat is classified:
- Same scope, key and hash: **replay**. The stored response is returned with the row's *current* state beside it, so
  a replay of a grant after a take-over says `taken_over`, never `active`.
- Same scope and key, different hash: **conflict**. `422 idempotency_conflict`, nothing executed, nothing replayed. A
  conflict is not appended to the log (like a refusal); it counts in the source's rate limit and in the conflict
  counter on `/missions` (§8) and is written to the service log.
- A key seen after a refusal: evaluated again (a refusal stores no key).

**Retention.** A key is kept as columns on the row it created, so it lives as long as the row and then 14 days after
the row's last transition (a policy tunable). After that the key is unknown and a request is evaluated fresh. This is
safe because the operations that matter bind to the current state, not to the key: an authorization names its head
SHA and must equal the live PR head (§5.2), a claim must win the atom conflict test, a merge re-runs the whole gate.

**Delayed and duplicate events after supersession.**
- Duplicate `event_id`: dropped by A35's `known()`, as today.
- A new event id that refers to a superseded claim (an old holder's renew, checkpoint or release): appended with
  `late = 1` for the audit, changes nothing in the projection, and answers `409 superseded` naming the current
  holder. It cannot refresh the lease, change the checkpoint or release the new holder's claim: every claim event
  carries the atom fences, and a fence below the current one is stale.
- An event for an authorization that is `invalidated`, `expired` or `used`: appended `late`, no state change. An
  authorization never returns to `granted`; the owner taps again.
- A retried authorization request after the PR head moved: refused by the head check, whatever its key.

### 3.9 Work without a claim

Sessions without the hook, or not attached (A35 §7.3), hold no claims, so
nothing conflicts with them and they don't appear. `/missions` says so: "Only attached sessions are shown". Branches
already in flight when C1 ships get no claim until a session attaches to them. After C3b, an unattached session that
pushes to the Pi or ships is refused for `no_claim` (D16), which is how it learns to attach.

## 4. Routes, events, configuration and budget

| Route | Who |
|---|---|
| `POST /api/missions/claims`, `/claims/{id}/release`, `/claims/{id}/checkpoint` | that execution's source key (a mistake guard, A35 §7.4) |
| `POST /claims/{id}/takeover` | a source key per §3.4, or the owner session |
| `GET /api/missions/claims?repo=&atom=&state=` | Mac deploy key (read), owner session |
| `GET /api/missions/claims/check?repo=&atom=&fence=&sha=` | the §6.1 enforcers: `ok`, `no_claim`, `stale_fence` or `unavailable` |
| `POST /api/missions/authorizations` (grant), `/{id}/revoke` | the owner session only (passkey), never a source key |
| `POST /api/missions/authorizations/{id}/merge` | the owner session, or a source key while the authorization is `granted` (§5.5) |
| `GET /api/missions/authorizations/{id}/check` | read-only gate verdict (§5.3); used by wrappers and the page |

Events, all added to `docs/contracts/mission-events-v1.json`:
- Claims: `claim.granted`, `claim.released`, `claim.taken_over`, `claim.expired`.
- Checkpoints: `checkpoint.saved`.
- Authorizations: `authorization.granted`, `authorization.revoked`, `authorization.invalidated`,
  `authorization.expired`, `authorization.used`, `authorization.refused_at_merge` (executor verdicts, §5.5).
- Recovery: `override.used`, `recover.used`.

home-mcp gains one read-only tool, `claims`. The Mac CLI gains `claim`, `release` and `checkpoint`. The hook never
acquires claims, so attaching stays explicit (A35 D3).

**Configuration.** One policy source, `hub/missions/policy.json` in pi-hub, with two blocks: `tunables` (D1 timings,
D5 expiry bounds, sweep interval, key retention, path depth) and `enforcement` (§5.6: protected path classes, the
`contracts` map, required checks per repo, executor rules). It is read from the **deployed** release, never from a PR
under test. `enforcement` changes need a scoped authorization; `tunables` do not.

**Observable.** `/missions` and home-mcp `claims` show the effective tunables and the counters in §8. They are computed
from the event log; no new store.

**Pi test budget:** A43 adds at most 12 Pi test seconds, on top of A35 M1b's 15 s. Both fit inside the A34 P0 ceiling
(three releases under 600 s; the latest was 396 s). If the executor's fixtures need more, they run in the portable half
of the release validation evidence (R3) and the budget is re-measured.

## 5. Authorization: A35 D2, reopened (D11)

### 5.1 What changed since D11 was answered

A35 §21.2 verified the mechanism on 24 Nov:
- A merge without `owner-authorized` is refused.
- A new push invalidates the status.
- A status pinned to an `app_id` can't be satisfied by the owner's token.
- `enforce_admins: false` with `--admin` bypasses everything.

It found that real enforcement needs four conditions: (a) Pi Hub's own GitHub App; (b) `enforce_admins` on; (c)
session tokens without administration; (d) public repositories, or Pro.

D11 deferred this: "not now; revisit at M4". Private repos would have needed Pro.

**New on 2 Dec:**
- LocalAI and appliance-ui are now public. Condition (d) holds everywhere and protection is free.
- The merge record in §1 shows what "not now" has cost, and the owner has asked for policy to be enforced
  mechanically.
- The owner approved the direction of GitHub enforcement across all four repos on 2 Dec (D11, §10), **subject to
  staged validation and intentional repository visibility**. §7.2 is the visibility check; §10 is the staging.

What the first draft left open, and §5.2-5.8 close: a status is only a bit on a SHA. GitHub statuses are per
repository and SHA, can't expire, and aren't bound to a PR, a base branch or a policy. Gating on the status alone
would let an authorization be reused across PRs, survive a retarget or a reopen, outlive its expiry when Pi Hub is
down, and merge a diff that edits the enforcement itself.

### 5.2 The authorization record and what it binds

Correction 3. One row in `mission_authorizations`, created by `authorization.granted`:

| Field | Notes |
|---|---|
| id | `auth_<ulid>` |
| repo, repo_id | canonical name and GitHub's numeric id |
| pr | the PR number |
| base_ref | `main`, as the PR targeted when the owner tapped |
| head_sha | the full 40-hex head the owner saw |
| tested_base_sha | the base tip the evidence was produced against (§5.7) |
| policy_version | first 12 hex of SHA-256 over canonical JSON of {the policy's `enforcement` block, the live protection settings read from GitHub at the tap}; recomputed at every check |
| scope | `merge`, or `merge+protected:<class,...>` when the diff touches a protected class (§5.6) |
| diff_digest | SHA-256 of the sorted list of changed paths with their status, so a scoped authorization names exactly the files shown |
| evidence | the evidence ids the owner saw |
| granted_by, granted_at | the owner session |
| expires_at | default `granted_at + 2 h`; the owner may choose 10 min to 8 h at the tap (D5) |
| state | `granted` · `used` · `expired` · `invalidated` · `revoked` |
| reason | for `invalidated` and `revoked` |
| used_merge_sha | the merge commit, set by the executor |
| idempotency | `scope`, `key`, `payload_hash` (§3.8) |

**What a tap does.** On `/missions` the owner taps "Authorize merge of #N at <sha7>" and sees the PR's checks, QA
evidence and, for a protected diff, the list of protected files. Pi Hub re-reads the PR from GitHub and refuses if the
head differs from what was shown, if the PR is closed, a draft or has auto-merge enabled, if its base isn't the
repository's protected branch, or if a `pr:N` claim was taken over since the page loaded.

**Why a status alone is not the gate.** Each case below is closed by the check in §5.3 that names it:

| Case | What a status-only gate does | Closed by |
|---|---|---|
| Another PR points at the same head SHA | the status is per SHA, so the second PR looks authorized | check 1 (authorization row for this repo and PR) |
| The PR is retargeted to another base | the status is unchanged | check 3 (base_ref equals the live base) |
| The PR is closed and reopened | the status is still on the SHA | check 2 (state; closing invalidates, reopening never revives) |
| The protection or policy changed after the tap | the status doesn't know | check 6 (policy_version equals the current one) |
| The PR becomes a draft, or gets auto-merge | the status is unchanged | check 2 and §5.5 (executor refuses; auto-merge is turned off per repo, §7.1) |
| A branch with the same name is reused in a new PR | n/a, new SHA | check 4 (head_sha) |

**State changes the sweep and executor apply:**
- Head moves: `invalidated` (`head_moved`).
- PR closed: `invalidated` (`pr_closed`). A reopened PR needs a new tap and a new row.
- Base changed: `invalidated` (`base_changed`).
- `pr:` claim taken over: `invalidated` (`taken_over`).
- Policy changed: `invalidated` (`policy_changed`).
- `expires_at` passes: `expired`.
- The owner revokes: `revoked`.

These are applied when Pi Hub sees them (a one-minute sweep reading the open authorizations' PRs) and **again,
authoritatively, by the executor at the moment of use** (§5.5). The sweep is a courtesy; use-time checking is the
control.

### 5.3 The gate: one list, shared

`GET /authorizations/{id}/check` and the executor run the same function. A merge is allowed only if **all** hold, read
fresh from GitHub in the same call:

1. A row exists for this `repo_id` and PR number.
2. Its state is `granted`, and the PR is open and not a draft, with auto-merge off.
3. The PR's base ref equals `base_ref` and is a protected branch.
4. The PR head equals `head_sha`.
5. `now < expires_at`, where `now` is the later of the Pi's clock and the `Date` header of the GitHub response just
   read (a clock that runs behind can't extend an authorization).
6. `policy_version` equals the current computation.
7. Every required check for this repo (§5.6 policy) is `success` on `head_sha`, **with the pinned `app_id`**. A
   status without it, or by a different app, counts as missing.
8. The diff's changed paths, read from GitHub, equal `diff_digest`; any protected path needs `scope` to name its class
   (§5.6). A diff GitHub truncates (more files than the API returns) fails this check: unverifiable is refused.
9. Freshness holds (§5.7).
10. No `pr:N` claim take-over since the grant, and, if a claim exists, its fence is current.

Any other outcome is a named refusal (`head_moved`, `expired`, `policy_changed`, `protected_path`, `not_fresh`, ...),
recorded as `authorization.refused_at_merge`.

**Testable:** each of the ten has a fixture that flips only that one input and expects only that refusal (§9).

### 5.4 Expiry and revocation when Pi Hub or GitHub is down

Correction 1. Default expiry is **two hours** (D5, decided). Two ways to enforce it:

**A. Status only.** Pi Hub posts `owner-authorized` = `success` at the tap, with its expiry in the description
(`auth <id8> · policy <v12> · until <HH:MM DD Mon>`, at most 60 of GitHub's 140 characters), and a sweep posts
`failure` at `expires_at`. GitHub does not read the description, so the status is only as good as the sweep.

**B. Status plus a trusted merge path.** The status carries the expiry and the *merge path itself* checks it. GitHub
can't, so the path is the executor (§5.5). To close the window where a `success` lingers, the executor posts it only
inside the merge call (**armed**, below) and sets it to `failure` straight after.

**Failure windows**, status-only against armed-in-the-executor:

| Situation | A. Status only (sweep expires it) | B. Armed inside the executor |
|---|---|---|
| Expiry passes, Pi Hub and GitHub healthy | up to 1 min until the sweep posts `failure`; a merge by any session in that minute lands | nothing is armed after the grant, so a merge by a session is refused by GitHub; the executor refuses `expired` |
| Pi Hub down at expiry | the `success` stays; **any session can merge** the exact authorized SHA until Pi Hub returns and the sweep runs. The window is the outage, with no upper bound | no status exists, so nothing merges; the authorization is dead by the clock |
| GitHub API down when the sweep runs | the `failure` can't be posted; same window as above, ends when GitHub returns and the retry lands | nothing to post; the executor can't merge either |
| The sweep crashes or is delayed | same unbounded window | not involved |
| Owner revokes while GitHub is down | the row is `revoked` (Pi Hub is authoritative) but the status stays `success` on GitHub | the row is `revoked`; no status exists |
| Owner revokes while Pi Hub is down | impossible from the page; the owner can close the PR or push a commit (a new head has no status) | impossible, and unnecessary: nothing can merge without Pi Hub |
| Executor crashes after posting `success`, before merging | n/a | the `success` stays on this one SHA until Pi Hub restarts and its startup sweep posts `failure` on every `owner-authorized` it has no in-flight operation for. Bounded to one PR the owner authorized within the last 2 h; and the description shows `until <now+60 s>`, which any wrapper can read |
| Pi's clock wrong | the sweep fires early or late | check 5 uses the later of the Pi's and GitHub's clock |
| A merge landed after `expires_at` | the daily sweep finds a merge to `main` whose `authorization.used` is later than `expires_at` and raises a Needs-you item | the same sweep, expected never to fire |

**Conclusion:** status-only enforcement cannot bound the window when Pi Hub is down, because the expired `success`
stays on GitHub. B bounds it to a crash between two calls. Design B is therefore the target, and A is the interim
state in C2a; its residual window is stated in §10's phases and the daily sweep is its only compensating control.

**Revocation.** Revoking is a row change; nothing needs GitHub to take effect under B. Under A it also posts `failure`.
Revocation is honoured at use by check 2 in both.

**Armed.** `owner-authorized` is `pending` ("not armed") from the tap until a merge is requested; the executor posts
`success` on `head_sha` and merges in one call, then posts `failure` ("used") in a `finally`. The App is the only
identity that can post any of these (§5.8 pins it). A `success` posted by a session token doesn't satisfy protection.

### 5.5 A trusted merge executor

Correction 2. An executor is a worker in Pi Hub that performs the merge with the App's identity after running the gate
in §5.3.

**What it does** (`POST /authorizations/{id}/merge`):
1. Takes a per-PR lock and the idempotency key `merge:<pr>:<head_sha>` (§3.8).
2. Runs the gate (§5.3). A refusal ends here.
3. Posts `owner-authorized` = `success` on `head_sha` (armed).
4. Merges with `PUT /repos/{repo}/pulls/{n}/merge`, `sha=<head_sha>` and the repository's merge method (squash for
   the repos whose release gates read `(#N)` subjects). GitHub refuses the call if the head moved, which closes the
   gap between steps 2 and 4 for the head. Protection still applies: the App satisfies it, it does not bypass it.
5. Posts `failure` ("used"), records `authorization.used` with the merge commit and the verified inputs, and marks the
   row `used`.
6. On a GitHub error after step 3, it re-reads the PR: merged means record it, not merged means post `failure` and
   leave the row `granted`.

**Comparison with status-gating alone:**

| Property | Status-gating alone (A) | Executor (B) |
|---|---|---|
| Expiry enforced | by a sweep; stale `success` usable while Pi Hub is down (§5.4) | at use; no status exists to be stale |
| Binding to PR, base, policy | none: GitHub sees repo and SHA | checks 1-4, 6 at use |
| Protected paths, freshness | can't be checked by GitHub | checks 8 and 9 at use |
| Who may trigger a merge | any holder of a token that can merge, once the status is `success` | the owner's tap, or a session while the row is `granted`; every call recorded |
| Session token | can merge natively while `success` lingers | can't merge natively: nothing is `success` outside the call |
| Availability | a merge still works when Pi Hub is down while the status lasts | no merge when Pi Hub is down; recovery is §6.4 |
| Credentials | App with Commit statuses: write | App with Commit statuses, Pull requests: write and **Contents: write** (merging needs it) |
| Complexity | one status, one sweep | the gate function, a lock, error recovery, a route |
| Audit | `authorization.used` inferred from merge evidence | `authorization.used` written by the actor |

**Cost of B:** every merge in four repos depends on Pi Hub and its Pi being up, and the App key can write contents.
Protection limits that key: with a required `owner-authorized` check and non-admin standing it can only merge what the
gate passes, and a direct push of an untested commit to a protected `main` is refused for the same reason. A Pi Hub
or GitHub outage blocks merges; §6.3 and §6.4 say what happens.

**Recommendation: build B, in stages, and ship A as C2a only.**
1. **C2a, shadow.** The executor runs the gate on every PR the owner authorizes and records the verdict; it does not
   merge. Protection doesn't yet require `owner-authorized`. Compare its verdicts with what actually merged.
2. **C2b, enforce on appliance-ui and print-lab.** Protection requires the App-pinned `owner-authorized`. Merges go
   through the executor; the owner's web override remains.
3. **C2c, pi-hub, then LocalAI.** LocalAI's `npm run ship` replaces its merge call with the executor request, then
   moves `release` as before. `release` is protected the same way (an App-pinned `release-approved` status on the
   merge commit, posted by the executor after it verifies the trusted check of §5.8) so a session can't push it.
4. **The interim (A) is never the end state:** it is acceptable only while the executor is in shadow, and only for
   the two repos where Actions already runs `test`.

The owner can also tap "Merge now" on the page, which grants and executes in one action. That keeps merges possible
when the Mac is off.

**Merge queue.** GitHub's merge queue is the native version of the executor's freshness step (§5.7). To the best of
my knowledge it isn't offered for repositories owned by a personal account; that is **unverified** and the C0 spike
checks it.

### 5.6 Protecting the enforcement from the sessions it governs

Correction 4. An agent must not change its own rules. The protected set, `enforcement.protected` in the policy
source, is matched against **a PR's changed paths**, read from GitHub (renames count under both names; deletes,
mode changes and symlinks count; case is compared as written):

| Class | Paths (all four repos unless named) |
|---|---|
| `workflows` | `.github/**` (workflows, actions, CODEOWNERS, dependabot, funding) |
| `deploy` | pi-hub `deploy/**`; LocalAI `deploy/**`, `scripts/local-ci*.mjs`, `scripts/ship*`, `.githooks/**`; print-lab release scripts |
| `gates` | pi-hub `tests/gates.sh`, `tests/helpers/gates_plan.mjs`; each repo's CI entry (`npm test`, `package.json` `scripts.test`, `pyproject.toml` test config) |
| `policy` | pi-hub `hub/missions/policy.json`, `deploy/validation/**` |
| `authz` | pi-hub `hub/missions/**` authorization, executor, claims and projection code, and their tests |

**Three layers, in order of strength:**

1. **Sessions can't push workflow files at all.** The session credential (§7.1) is a fine-grained token **without** the
   Workflows permission, and GitHub refuses a push that adds or changes `.github/workflows/*` without it (documented
   behaviour; **verified in C0**, not assumed). Workflow changes are made by the owner in the web UI or with the
   admin credential. This also closes the case where a new workflow file defines a job named `test` to satisfy a
   pinned check.
2. **The executor refuses a protected diff without a scoped authorization** (check 8). The tap for such a PR is a
   different control: it names the classes, lists the changed protected files and their diff stat, uses a shorter
   default expiry (30 min), and can be granted only by the owner session. The row's `scope` and `diff_digest` bind it
   to exactly those files; one more file in the diff voids it. A session can't grant it, because grants take the
   owner's passkey, not a source key.
3. **CODEOWNERS plus required owner review (optional, depends on identity).** `* @azmusgb` and
   "require review from code owners" can't help while sessions authenticate as the owner: GitHub doesn't let an author
   approve their own PR. It works only if sessions use a separate identity (a machine user or a session GitHub App).
   That is an owner decision (§10, Q1); until then layers 1 and 2 carry it.

**Where the policy comes from.** The executor reads `enforcement` from the **deployed** Pi Hub release, not from the PR
under test and not from `main`'s future state. A PR that changes the policy is in class `policy`, so it needs a scoped
authorization, and it takes effect only when merged and deployed. If `main`'s policy differs from the deployed one, a
Needs-you item says so ("policy drift") and policy_version tracks the deployed one.

**The enforcement code on the Pi.** The executor and gate run as code in the deployed release. Until D4 lands, a
session holding the Pi key can edit that code in place, so **C2 does not start before D4's root-owned release path**
(§6.2).

**Residual risks, stated:**
- A PR that weakens an ordinary test or adds a skip is not protected-path. The release evidence's skipped-module
  count (policy v3) and the test-count line in the evidence shown at the tap are the defence; the owner reads them.
- Required checks and the policy are only as strong as the workflow that produces them; hence layer 1.
- GitHub repository settings (protection, secrets, Actions permissions) are changed only with the owner's admin
  credential.

### 5.7 Branch freshness, or an equivalent integration test

Correction 5. The risk: PR A and PR B each pass against yesterday's `main`, both merge, and `main` is red because
they interact. GitHub's `strict` ("require branches to be up to date") closes it by forcing a re-run after every
merge.

| Option | Cost in these repos | Verdict |
|---|---|---|
| `strict` on | Every merge makes every other open PR out of date. Merges per 14 days: pi-hub 153, LocalAI 107, appliance-ui 47, print-lab 33. LocalAI's `local-ci` takes about 15 minutes and pi-hub's Pi gate about 400 s, both after the merge, so strict would serialize merges behind a re-run each | no for pi-hub and LocalAI; possible for appliance-ui and print-lab only |
| GitHub merge queue | Tests the merge result; built for this | unverified for user-owned repos (§5.5); revisit if available |
| **Executor freshness rule** | A gate check, no re-run unless the rule trips | **recommended** |
| Post-merge verification only | `main` can be red for the length of a run | what pi-hub has today; kept as a backstop |

**The executor's rule (check 9).** `tested_base_sha` is the base tip the evidence ran against. At merge:
1. Base tip equals `tested_base_sha`: allowed.
2. Base moved, and none of the PR's changed paths is touched by the commits between `tested_base_sha` and the base
   tip, and no changed path is in a contract the intervening commits touched (§3.1): allowed, and the executor posts
   the "integrated" result to the evidence once main's post-merge check finishes.
3. Otherwise: refused `not_fresh`; the PR is updated by merging `main` into it (never a rebase), the checks re-run,
   and the owner taps again at the new head. The tap is cheap: it shows the diff since the previous one.

A path-disjoint rule is not a proof that two changes don't interact (a rename plus a new caller, a shared fixture).
It's an inexpensive approximation, with these backstops:
- **pi-hub:** the Pi's release gate tests the exact merge result and rolls back on failure (baseline §10), and
  `main`'s red after a deploy raises a Needs-you item.
- **LocalAI:** ship re-tests when `main` moved since the run (`shipNextStep`), as today; the executor rule adds a
  second net before the merge.
- **appliance-ui, print-lab:** their workflows run again on the push to `main`; a red raises a Needs-you item.

Where a repo's checks are cheap and merges are few (print-lab, appliance-ui), the owner may turn `strict` on as
well; that is a setting, and nothing here depends on it.

### 5.8 Trusted exact-revision CI for pi-hub and LocalAI

Correction 9. Today `gates` and `local-ci` are posted with the session's token. A session can post them itself, so they
prove "someone ran it", not "this code passed". They stay integrity signals and must not be required checks (first
draft §5.2). The question is what takes their place for the two repos with no GitHub CI.

| Option | Strengths | Weaknesses | Verdict |
|---|---|---|---|
| **GitHub Actions on the public repos**, running the hardware-free suites | Free on public repos. The check is posted by Actions (app 15368) and can be pinned, so a session token can't forge it. The exact head SHA is checked out. Matches appliance-ui and print-lab, which already work this way | Needs the suites to run on a hosted Ubuntu runner. Pi-bound tests and hardware stay on the Pi. Runner time is shared and logs are public. The workflow file is itself modifiable, so §5.6 layer 1 is a prerequisite | **recommended** |
| A self-hosted runner with an App-held identity | Runs anywhere, including with hardware | On a **public** repo a self-hosted runner executes code from PRs on the owner's machine. A runner on the Mac is a session-reachable machine, so its identity isn't a boundary | no, for the Mac. Not for the PC either, while the repos are public |
| The Pi's release gate posts a status through the App | The Pi already runs the full suite; its key is App-held and root-owned | It runs **after** the push to `main`, so it can't gate the merge, and running untrusted PR code on the production Pi before merging risks the camera and the household | yes, but **post-merge only** (T2): it posts `release-verified` on the merge commit, and it feeds the Pi's evidence verifier |

**Recommendation and stages:**
- **T0 (a spike, C0):** run each repo's hardware-free suites on `ubuntu-latest` from a throwaway branch and record
  which tests need the Pi, the PC or a printer. It's **unverified** that pi-hub's suites run on a hosted runner; the
  Pi gate stays authoritative for Pi-bound ones (`deploy/validation/policy.json` already names them).
- **T1:** add `ci.yml` to pi-hub and LocalAI running the portable suites, with `permissions: contents: read`, no
  secrets, and the repository's fork-PR approval setting on. The job names go into `enforcement.required_checks`
  pinned to 15368. Until T1, pi-hub's and LocalAI's only required check is `owner-authorized`, and the Pi's and PC's
  release gates carry the weight.
- **T2:** the Pi's release posts an App-pinned `release-verified` on the merge commit. It's evidence and the executor
  reads it: while the last merge's `release-verified` is `failure`, the executor shows a warning on the next tap. It
  isn't a hard block (a fix for a red release has to be mergeable).
- **Mac-signed evidence** (R3) remains what it is: a speed gain for the Pi's tests, trusted because the Pi verifies a
  signature, not because the Mac is safe (§2.2).

## 6. Enforcement points and failure behaviour

### 6.1 Where policy is enforced

| Operation | Enforced by | Checks | Kind today | If it can't check |
|---|---|---|---|---|
| Merge to `main` | GitHub (protection) and the executor (§5.5) | the gate (§5.3), pinned checks | boundary once D6 and C2b ship; before that, convenience | §6.3 |
| Authorize tap | Pi Hub | PR head equals the SHA shown; no take-over since load | boundary (owner passkey) | no button: fail closed |
| Pi release (`git push pi`) | the Pi's pre-receive | claim (`-o claim=<id>`), and that the tip is on GitHub's `main` | **convenience** until D4; a boundary after | §6.3 |
| LocalAI ship moving `release` | `scripts/local-ci.mjs`; the executor for the merge | `claims/check` for `pr:N`; the gate | convenience for the claim; boundary for the merge | §6.3 |
| Claim take-over | Pi Hub | §3.5 | convenience (a mistake guard) | §6.3 |
| Policy change | executor, class `policy` | scoped authorization | boundary | §6.3 |

**What the Pi check is.** `-o claim=` is supplied by the pusher, and any Mac session can read the current fence. So the
claim check stops a **stale or confused** worker, not a malicious one. What is a boundary after D4 is the second check:
the hook asks whether the pushed tip is on GitHub's `main` (`git ls-remote` of the public repo, no credentials). With
`main` protected, that means the commit passed the gate. The subject regex in the hook today is a speed bump that a
hand-written subject passes; it is replaced, not extended.

### 6.2 The Pi's hooks and deploy identity (D4, approved in direction)

Today the hooks in `/srv/pi-hub.git/hooks` are owned by the deploying user, who is in the `sudo` group, so a session
holding the Pi key can edit the hook or run the release script as root. The design:

- **Root-owned hooks.** `pre-receive` and `post-receive` are root-owned, mode 0755, in a directory only root can
  write. The repository's `config` is root-owned; hooks are located by an absolute `core.hooksPath` in the system
  gitconfig.
- **A deploy identity.** A user `pi-deploy` with no password, no sudo and no shell. Its authorized key (the Mac's push
  key) has `command="git-receive-pack /srv/pi-hub.git"` and `no-pty,no-port-forwarding,no-agent-forwarding`. The
  session's Pi key for *administration* is a different identity, and is retired from the Mac once this is proven.
- **No sudo for the release.** `post-receive` writes the pushed SHA and push options into a spool directory that
  `pi-deploy` can write and root reads, and a `pi-hub-release.path` systemd unit starts the root release service. The
  service re-reads `refs/heads/main`, treats the spool as untrusted text, and **re-runs the claim and emergency
  checks itself**. If a sudoers entry proves necessary it is one fixed script with no arguments. (The path unit is
  **unverified** on this Pi; the C3 spike confirms it.)
- **Reading Pi Hub from the hook.** The pre-receive calls `claims/check` on `127.0.0.1` with an enforcer key that
  `pi-deploy` can read and the Mac can't (the identity has no shell). If the service is down, it tries a read-only open
  of the database file the group can read; whether SQLite opens it read-only beside the running writer is
  **unverified** and checked in C3. It answers `unavailable` only when both fail.
- **The emergency file** (§6.4) is in a root-owned directory the hook can read and only root can create.

### 6.3 What happens when a dependency is unavailable

Correction 10. Every consequential operation, against every dependency. Words used:
- **FC**: fail closed. The operation is refused; the message says which source is missing. No bypass flag exists.
- **CR**: controlled recovery. A named, recorded path lets the operation proceed or complete; §6.4 defines it.
- **OK**: not affected.

Two kinds of unavailability are treated differently (D3, decided):
- **Coordination unavailable:** the claim can't be checked. This costs safety against a confused worker, not security.
  The operation proceeds only with an explicit `recover` (CR), and is recorded and reconciled afterwards.
- **Authorization unavailable:** whether the merge or deploy was approved can't be checked. This is a security
  question: FC, with the owner's own override as the only way through.
- **An answered refusal** (`no_claim`, `stale_fence`, or a failed gate) is never recoverable by a session: the
  operation is refused and the holder named.

| Operation | Pi Hub down (service) | GitHub down | Network cut (Pi or Mac from the internet or each other) | Mac down |
|---|---|---|---|---|
| **Merge** (executor) | **FC.** Nothing arms the status, so no merge, native or executor. Owner's GitHub override (CR, §6.4) | **FC.** The executor can't read the PR or merge | **FC** if the Pi can't reach GitHub | **OK.** The owner taps "Merge now" from a phone |
| **Deploy pi-hub** (`git push pi main`) | The hook asks `claims/check` locally. Answered: normal. Unanswered (service and DB unreadable): **CR**, only with `-o recover=<reason>` and the tip on GitHub `main` | Authorization unavailable: **FC**. The hook can't prove the tip is on `main`. CR is the owner's emergency file (§6.4) | Same as GitHub down for Pi to internet; a cut between the Mac and the Pi means no push | no push is possible; the Pi keeps its release |
| **Ship LocalAI** (`npm run ship`) | Claim unreachable: **CR** with `--recover=<reason>`. The merge step needs the executor: **FC** (CR: owner override) | **FC** (merge and `release` push) | **FC**. The PC keeps running its current `release` | no ship is possible; the PC keeps its release |
| **print-lab release** (merge to `main`, then the Mac updates) | merge **FC** (as Merge); the `release:print-lab` record is queued and retried, never blocking (baseline §10 kept) | merge **FC** | merge **FC** | **OK** for the merge; the Mac-side update waits |
| **Claim take-over** | **FC.** Claims live in Pi Hub. Work continues advisory | session: **FC**, it can't verify (§3.5). Owner: **CR** with a reason (`unverified: true`) | like Pi Hub down | **OK** (a dead session's claim goes `stale` and is taken over later) |
| **Authorization grant** | **FC.** No page | **FC.** Pi Hub can't re-read the head | **FC** | **OK** from a phone |
| **Authorization revoke** | no page; under B nothing can merge without Pi Hub, and the row expires by the clock. When Pi Hub returns the sweep applies it | recorded in Pi Hub; nothing to un-post under B (A also posts `failure` later) | like Pi Hub down | **OK** |
| **Authorization expiry** | by the clock, enforced at use (§5.4). Under A the status lingers; under B no status exists | enforced at use; not posted | enforced at use | **OK** |
| **Override** (GitHub rule turned off by the owner; Pi emergency file) | the GitHub override works; the Pi file works (root on the Pi, no Pi Hub) | the Pi file works; there is nothing to override on GitHub | GitHub override needs the internet; the Pi file needs a route to the Pi | the owner needs a shell on the Pi or a browser: **CR** from another device |
| **Policy change** (class `policy`, `authz`, `workflows`, `deploy`, `gates`) | **FC.** Needs a scoped authorization, then a deploy | **FC** | **FC** | **OK** (owner, phone) |
| **Protection or settings change** (owner, GitHub UI) | **OK.** It's GitHub-only. The next gate sees a new `policy_version` and refuses old authorizations: fail closed by construction | the owner can't change it | **FC** | **OK** |
| **Credential use** (App signs; deploy key; session token; owner admin credential) | the App can't sign (the key is on the Pi): **FC** | **FC** | **FC** | the owner's credential use is recorded by GitHub's own log; the sweep compares it with `authorization.used` and `override.used` |

**Reading the table with baseline §10.** Pi Hub's *service* being down no longer blocks a Pi release when its claims
and database can be read, and a release still isn't *blocked by Pi Hub* in the sense §10 means (the deploy keeps
working and keeps its record). What changes is in §6.5.

### 6.4 Emergency override and controlled recovery

There is one path per system, each recorded and each reconciled after:

- **`recover` (coordination unavailable).** `-o recover=<reason>` on a Pi push, `--recover=<reason>` on LocalAI ship.
  It is honoured **only** when the claim check returned `unavailable`; on any other answer it is ignored and the check's
  answer stands. It writes `recover.used` (queued locally and posted when Pi Hub is back, as release records are) and a
  Needs-you item that lists claims the operation would have violated.
- **Pi, authorization unavailable or an answered refusal the owner overrides.** `-o allow-direct` is honoured only
  when a one-time file exists in the root-owned emergency directory, created by the owner with sudo: a nonce, the SHA
  it names and a 10-minute expiry. The release records `override: emergency` with the nonce and consumes it (the root
  release service records the nonce; the hook refuses a reused one). Until D4, a session with the Pi key can create
  that file too, so before D4 the path is a convenience; the daily sweep is its audit.
- **GitHub.** The owner turns off a rule in the web UI with the admin credential (or merges with the rule bypass the
  C0 spike validates). GitHub's audit log records it. The daily Pi Hub sweep raises a Needs-you item for any merge to a
  protected branch without a matching `authorization.used`, and for any expired-authorization merge (§5.4).
- **LocalAI.** `--unclaimed` is replaced by `--recover=<reason>`. It is recorded on the `release:localai` record.

A session may use `recover`; only the owner can use the emergency file or the GitHub override.

### 6.5 Baseline §10: what changes

A43 changes two things the baseline says, and adds three rows. They are listed so nothing changes by accident:

**Changed:**
1. **"A deploy ... is not blocked by Pi Hub."** True for the *service* being down and for the release record
   (unchanged: the deploy keeps working and retries its record). New: a Pi release needs a readable claim check, and
   when that is unanswerable it needs `-o recover=<reason>`; and it needs GitHub to prove the tip is on `main`, else the
   owner's emergency file. A deploy is therefore **no longer unconditionally independent** of Pi Hub's database and of
   GitHub. The reason: a deploy is the one operation that can replace the enforcement itself, and "unavailable"
   mustn't mean "approved".
2. **"Pi Hub down" row, Keeps working.** Add: "Merges to the four repos' protected branches don't work while Pi Hub is
   down. The owner's GitHub override does."

**Added:**

| Failure | What fails | What still works |
|---|---|---|
| Pi Hub's database or service can't answer `claims/check` during a Pi release | the push is refused unless `-o recover=<reason>` is given | the running release; Pi Hub's other pages; the release record is queued |
| GitHub is unreachable from the Pi | a Pi release (the tip can't be proven on `main`) and every merge | the running release. The owner's emergency file and GitHub override are the way through |
| `claims/check` answers `no_claim` or `stale_fence` | the push is refused with the holder named; `recover` is ignored | Pi Hub and the running release |

## 7. Credentials and public exposure

### 7.1 Credentials (D6, approved in direction)

- **Sessions** use a fine-grained token on the four repos with Contents: write, Pull requests: write and Commit
  statuses: write, and **without** Administration and **without** Workflows. They can still post `local-ci` and
  `gates`; they can't satisfy an App-pinned check.
- **The owner's admin credential** stays in the browser, with a passkey. It is the override (§6.4), and GitHub's audit
  log records its use. It is never placed in a session's environment.
- **Repository settings the owner applies in C0:** protection with `enforce_admins` on, no force pushes, no deletions;
  **auto-merge off** (a session could otherwise arm a merge that fires when a status later turns `success`, and the
  gate would never run); default workflow permissions read-only; Actions can't create or approve PRs; secret scanning
  and push protection on (free on public repos); fork-PR workflows require approval.
- **Pi Hub's GitHub App** holds Commit statuses: write, Pull requests: read and write, and Contents: write (§5.5),
  installed on the four repos only. Its key is in the Pi's root-owned secrets; the Pi Hub service user can read it,
  nothing on the Mac can. Rotation is the owner's action on GitHub plus a file replace on the Pi.
- **Open (Q1):** a separate identity for sessions (a machine user or a session App) rather than a fine-grained token
  of the owner's own account. It gives CODEOWNERS review a second party (§5.6) and makes "who did this" a field in
  GitHub's log. It costs one more account to keep.
- **Not covered by A43:** the other credentials on the Mac (the Pi SSH key, the Windows key, Keychain items, the
  printer keys). A private note on them exists and is not reproduced here; the actions it recommends are separate from
  this amendment, apart from D4.

### 7.2 Validating public exposure, including history

Correction 8. D11 is approved "subject to intentional repository visibility". The four repos being public is the
premise of free protection (§5.1), so the premise is checked once and kept checked.

**Process**, owner-run or agent-run with the owner's yes, **before C0 enforces anything**:
1. **Scope.** For each of the four repos: every branch and tag, every pull request ref (`refs/pull/*`, which GitHub
   keeps after a branch is deleted), the default and non-default history, releases and assets, wiki, Actions logs and
   artifacts, and issue and PR text. Forks and caches are out of scope, but a finding is assumed to exist there.
2. **Secrets scan across full history**, using a scanner run on a throwaway clone outside any repo and outside CI. No
   dependency is added to a repository. It covers high-entropy strings and known token formats, private keys,
   `.env`-like files ever committed even if later deleted, and certificates. A working-tree scan doesn't count.
3. **Non-secret exposure** is classified separately: private IPs and tailnet addresses, hostnames, user names, key
   *names*, Keychain service names, file paths, and the shape of the owner's network. These are usually not
   exploitable alone and are an owner decision per class (accept, redact going forward, move to a private repo).
4. **Rotate first, rewrite second, assume compromise throughout.** Anything that is a live secret is **rotated before
   anything else** and treated as exposed whether or not history is rewritten: force pushes are denied in this
   workflow, a rewrite doesn't remove forks, caches or PR refs, and GitHub support can purge cached views on request.
   A rewrite, if the owner wants one, is the owner's act with the admin credential.
5. **A private findings channel.** Findings live in a private artifact the owner reads (a private repository or the
   owner's private notes), by repo, commit, file and line, class and severity, with **no secret value**. Pi Hub gets
   only a Needs-you item by reference ("Exposure finding E-3: rotate the key for X"). **No finding, value, fingerprint
   or path to one goes into a public PR, issue, commit message, CI log, status description or this document.**
6. **Prevention going forward:** secret scanning and push protection on (§7.1); the CI of §5.8 prints no environment;
   statuses and descriptions carry ids, never evidence text.
7. **Intentional visibility is a recorded decision per repo.** The owner confirms "stays public" for each, with the
   scan's status, in the A33 decision. Changing a repo to private on the Free plan would remove protection (§5.1); a
   gate checks the visibility at every `policy_version` computation, and a flip raises a Needs-you item.

**Status of the scan.** Another agent is running a scan now, as a separate private artifact. This amendment doesn't
read its contents or assume its outcome. C0 can't start until the owner records the scan result and the
visibility decision. Anything the scan finds that bears on this design (for instance a credential that touches
the App or the deploy path) is raised to the owner privately and, if it changes the design, folded in here by the owner's
instruction without quoting the finding.

## 8. Presentation

On `/missions`, and in the `waiting-on-me` pane through the home MCP:
- **Needs you:** authorizations to give; stale claims blocking someone; overrides, `recover` uses and unverified
  take-overs; policy drift; a merge without `authorization.used`; exposure findings by reference.
- **Active work and ownership:** claims by repo, with state and last report.
- **Blocked and interrupted:** stale claims, their checkpoint, and "Take over" (with the verified heads shown first).
- **Release drift:** `merged_not_live` from home-mcp (pi-hub #433).

**Policy and counters (D1: observable).** A "Policy" fold-out shows the effective tunables and, from the event log:
claims by state, quiet→stale transitions, take-overs (verified and unverified), refusals by cause, idempotency
conflicts, authorizations by state, executor verdicts by refusal reason, `recover` and override uses, sweep age, and
the last time the sweep ran. A stale sweep is itself a Needs-you item.

Every empty state names its source: "Only attached sessions are shown"; "GitHub not readable since <time>"; a
read that failed is never shown as zero. Nothing existing is retired until its behaviour is shown here and checked.

## 9. Acceptance

**Claims:**
- 100 concurrent claims on the same `objective:`, `pr:`, `branch:` or overlapping `path:` write: exactly 1 granted;
  the others get `409` naming the holder.
- Two claims in different repositories writing paths of the same `contract:` atom: exactly one granted.
- A holder in a 45-minute `tool.running` (with its 5-minute reports): stays `active`.
- A holder killed mid-tool: `quiet` at 10 min, `stale` at 30. Changing `stale_after` in the policy reclassifies it.
- Take-over: refused when the branch head moved since `seen_head`; refused for a session when GitHub is unreadable;
  allowed for the owner with `unverified: true`; fences all +1; the old holder's next report gets `409 superseded` and
  is logged `late` without refreshing the lease.
- A superseded holder pushes to `pi` or ships: refused with `stale_fence`.
- Replay: `differences(replay, live)` is empty, for claims and authorizations too.

**Idempotency (Correction 6):**
- Same key and same body: the same grant, no new event, current state shown. Same key, different body: `422`, no
  event, counter +1.
- Same key in two scopes (two repos, or `merge` and `claim`): independent.
- After retention, an old grant request for a moved head: refused by the head check.
- A late `checkpoint` from a superseded holder: appended `late`, projection unchanged.

**Authorizations (Corrections 1, 3):**
- For each of the ten checks in §5.3: a fixture that flips only that input and expects only that refusal.
- Two PRs share a head SHA; only one has a row: the other is refused (check 1).
- Retarget after the tap: refused `base_changed`. Close and reopen: the old row is `invalidated`; a new tap is needed.
- `policy.json` or the protection settings change: open authorizations are refused `policy_changed`.
- Authorize at SHA A, push SHA B: refused; merge by a session token: refused by GitHub.
- Expiry with Pi Hub stopped for 3 hours, then restarted: no merge succeeded in between (B); under A, the merge that
  did succeed shows up in the daily sweep.
- A `success` posted with a session token: doesn't satisfy protection.
- Executor killed between arming and merging: startup posts `failure`; no merge occurs.
- Auto-merge enabled on the PR: refused.

**Executor and paths (Corrections 2, 4):**
- A merge through the executor passes the gate with the exact `sha`; a head that moved during the call is refused by
  GitHub and leaves the row `granted`.
- A PR touching each protected class without a scoped authorization: refused `protected_path`. One extra file after a
  scoped tap: refused (`diff_digest`). A diff over the API's file limit: refused as unverifiable.
- A session token can't push a change to `.github/workflows/**` (verified in C0).
- A new workflow file defining a job named `test` doesn't satisfy a pinned check.
- A PR changing `policy.json`: needs a scoped authorization and takes effect only after deploy; "policy drift" shows in
  between.

**Freshness (Correction 5):**
- Base moved, paths disjoint, no shared contract: allowed. Overlapping path: `not_fresh`. Same contract: `not_fresh`.
- After an allowed merge, a red `main` check raises a Needs-you item within the sweep interval.

**Failure behaviour (Correction 10):** a test per cell of the table in §6.3 whose answer is FC or CR, with the
dependency faked unavailable:
- `claims/check` unreachable: a Pi push without `recover` is refused; with `recover`, it proceeds, `recover.used` is
  queued, and a Needs-you item follows. On `stale_fence`, `recover` is ignored.
- GitHub unreachable from the Pi hook: refused; with a valid emergency file, it proceeds once and the nonce can't be
  reused.
- Pi Hub stopped: no merge succeeds by any path except the owner's GitHub override, and that shows in the sweep.

**Exposure (Correction 8):** the scan has run on each repo's full history including PR refs; every live secret is
rotated; the private findings record exists; the owner's per-repo visibility decision is recorded; no public artifact
carries a finding.

**Boundaries (Correction 7):** `/missions` and the docs list a mechanism as "enforced" only if it is in §2.2's second
list and its prerequisite is live.

**Budget:** at most 12 Pi test seconds added.

## 10. Phases and decisions

| Phase | Scope | Depends on |
|---|---|---|
| C0 | Exposure review and visibility decision (§7.2). Owner settings, no code: a fine-grained session token without Administration or Workflows; protection with the pinned Actions checks and `enforce_admins` on appliance-ui and print-lab; auto-merge off, secret scanning, Actions permissions on all four. Spikes: Workflows-permission refusal, a session token isn't a bypass actor, merge queue on user repos, T0 (suites on a hosted runner) | D6, D11, §7.2 |
| C1 | Claims: tables, routes, the policy source and tunables, the `contracts` map, the home-mcp `claims` tool, the CLI, the 5-minute `tool.running` report; advisory (nothing checks fences yet) | A35 M1a installed and proven live |
| C3a | D4: root-owned hooks, `pi-deploy` identity, spool and path unit, localhost `claims/check`, the emergency directory | D4; the spikes in §6.2 |
| T1 | `ci.yml` on pi-hub and LocalAI with the portable suites; required checks pinned to app 15368 | C0 (workflows can't be pushed by sessions), T0 |
| C2a | Pi Hub GitHub App; authorization records; the gate and the executor in **shadow** (verdicts recorded, no merging); the sweep; status-only `owner-authorized` posted only on appliance-ui and print-lab, residual window documented | C0, C3a, D11 |
| C2b | Executor enforced on appliance-ui and print-lab; protection requires `owner-authorized` (armed model); protected-path classes live | C2a clean for two weeks, the owner's yes |
| C2c | pi-hub, then LocalAI: protection plus `release` protection; ship calls the executor; T2 `release-verified` | C2b, T1 |
| C3b | Fence checks at the Pi pre-receive and LocalAI ship; `recover`; checkpoints; the take-over UI | C1, C3a |

**Decisions.** D1-D7 and D11 were answered by the owner on 2 Dec 2026. The "Recorded as" column says how the decision
shows up in this text.

| # | Question | Decided 2 Dec 2026 | Recorded as |
|---|---|---|---|
| D1 | Lease timings | **Approved initially.** Make them configurable and observable | §3.4 defaults; `tunables` in the policy source; counters on `/missions` (§4, §8). Values are the first draft's, none changed |
| D2 | Who takes over a stale claim | **Approved:** stale-claim takeover with verified current state, a recorded reason, fencing and auditable recovery | §3.5: Pi Hub recomputes, reads GitHub's heads, records them and the reason, bumps fences, tells the old holder once. Unverifiable means refused for a session |
| D3 | A Pi push with no claim or a stale fence | **Revised.** Distinguish unavailable coordination from unavailable authorization. Refuse ordinary unclaimed or superseded operations. Keep an explicit, audited emergency recovery path | §6.3 and §6.4: `no_claim` and `stale_fence` refuse; `unavailable` coordination needs an explicit `recover`; unavailable authorization fails closed; the emergency file and GitHub override are the audited paths. This **replaces** the first draft's "proceed and record" |
| D4 | Root-owned Pi hooks, restricted deployment credentials, a deploy identity without unnecessary sudo | **Approved as the design direction** | §6.2. Details (path unit, spool, localhost check) are proposals pending the C3a spikes |
| D5 | Authorization expiry | **Two hours by default.** Address expiry and revocation during Pi Hub or GitHub outages | §5.2 (`expires_at`, bounds 10 min to 8 h) and §5.4 (failure windows, armed model). Replaces the first draft's 24 h |
| D6 | Session token without administration, and `enforce_admins` on | **Approved:** restricted session credentials and administrator enforcement as the architectural direction | §7.1, extended: no Workflows permission, auto-merge off |
| D7 | `path:` granularity | **Approved initially:** the proposed granularity, **plus** explicit conflict scopes for shared contracts and cross-repository dependencies | §3.1: the `contract:` atom, the `contracts` map and cross-repo objectives |
| D11 (A35, reopened) | GitHub enforcement now, on all four public repos | **Approved in direction across all four repos, subject to staged validation and intentional repository visibility** | §5.1, §7.2 (visibility), §10 phases (staging). Enforcement for pi-hub and LocalAI waits for T1 and C2c |

**New, proposed and unanswered** (the first four are the substance of the ten corrections; the owner answers by merging
or by decision):

| # | Question | Recommended |
|---|---|---|
| D12 | A trusted merge executor in Pi Hub (App-held key, Contents: write), staged C2a shadow → C2b → C2c, with status-only as a shadow-period interim | yes |
| D13 | Trusted CI for pi-hub and LocalAI on GitHub Actions (portable suites, pinned to app 15368), the Pi gate post-merge only, no self-hosted runner | yes, after the T0 spike |
| D14 | Protected paths need a scoped owner authorization (30-minute default), and sessions can't push workflow files | yes |
| D15 | Freshness by the executor's path-disjoint rule plus each repo's existing post-merge backstop, not `strict` for pi-hub and LocalAI | yes |
| D16 | Every Pi deploy needs a `target:pi-hub` claim; the `pi-hub-deploy` skill and `ship` call `claims/check` (a consequence of D3) | yes |
| D17 | The exposure review (§7.2) and a per-repo "stays public" decision before C0 | yes |

**Open questions for the owner (real ones):**
- **Q1.** Should sessions authenticate as a separate identity (a machine user or a session App) instead of a
  fine-grained token on the owner's account? It makes CODEOWNERS review possible and "who did this" visible, and costs
  an account. Without it the design stands on §5.6 layers 1 and 2.
- **Q2.** Is a pi-hub or LocalAI merge being impossible while Pi Hub is down acceptable, given the override is "turn a
  rule off in the GitHub UI"? The alternative is a GitHub ruleset with the owner as a bypass actor, if the C0 spike
  shows a session token isn't one.
- **Q3.** Is a Pi deploy needing GitHub reachable (to prove the tip is on `main`) acceptable? It is a baseline §10
  change (§6.5).

## 11. Responses to the required corrections, and the review fixes

### 11.1 The owner's ten required corrections (2 Dec 2026)

1. **Expiry and revocation when Pi Hub can't update GitHub: §5.4.** A status can't expire, so the status-only design
   leaves a stale `success` usable for the whole of a Pi Hub or GitHub outage. §5.4 gives the failure-window table for
   both designs and moves to "armed inside the executor", where no `success` exists outside the merge call and the
   expiry is checked at use (§5.3 check 5, clock rule included).
2. **A trusted merge executor: §5.5.** Compared with status-gating alone on ten properties. Recommended and staged:
   shadow (C2a), appliance-ui and print-lab (C2b), pi-hub and LocalAI (C2c). Decision D12.
3. **Reuse of a SHA's status across PRs, retargeting, reopening, policy changes: §5.2 and §5.3.** The authorization
   binds repo id, PR, base ref, head SHA and policy version, and the gate checks all of them at use; each of the five
   cases is a named row and a fixture in §9.
4. **Protecting workflows, gates, policy and authorization code: §5.6.** Five path classes; a session credential that
   can't push workflow files; the executor refusing a protected diff without a scoped owner authorization; policy read
   from the deployed release; CODEOWNERS described honestly (it needs a separate identity, Q1). Decision D14.
5. **Branch freshness: §5.7.** `strict` costed against each repo's merge rate and check time; the executor's
   path-disjoint and contract-aware rule recommended, with named backstops. Decision D15.
6. **Idempotency: §3.8.** Namespace per operation kind, repo and target; payload hash with `422` on conflict;
   14-day retention; late and duplicate events after supersession are appended `late` and change nothing.
7. **Boundaries versus convenience: §2.2.** Two lists, and §6.1's "Kind today" column labels each enforcement point.
8. **Public exposure and history: §7.2.** A full-history, all-refs scan; rotate before rewrite; a private findings
   channel; nothing in a public artifact; the other agent's scan referenced as a separate private artifact. Decision D17.
9. **Trusted exact-revision CI: §5.8.** Actions on the public repos (recommended, T0 to T1), a self-hosted runner
   (rejected on public repos), the Pi's gate posting through the App (post-merge only, T2). Decision D13.
10. **Fail-closed versus controlled recovery: §6.3.** A table of ten operations by four dependencies, with FC, CR and
    OK defined; §6.4 defines the recovery paths; §6.5 lists the two baseline §10 changes (a Pi deploy is no longer
    unconditionally independent of Pi Hub's database and of GitHub; merges stop while Pi Hub is down) and the three
    added rows.

### 11.2 Review fixes from the first draft

- **Merges and fences (B1).** The first draft claimed fences stopped merges, but GitHub can't check a fence. A
  take-over invalidates the PR's authorization (§3.5, §5.2).
- **The Pi check (B2).** It was presented as a lock. It is a mistake guard, and stays a speed bump until D4 (§6.1).
- **D11 (B3).** The first draft re-decided D11 silently. It is reopened on new evidence (§5.1), and the owner has since
  approved its direction.
- **Replay (B4).** It wasn't deterministic. Fences live in the `claim.granted` body, lease columns are in place, and
  the new tables are in `project.KEYS` (§3.3).
- **Lease holes (M1).** A 60-minute tool hold and a 24-hour prompt hold: a 5-minute tool report, and 2 hours waiting
  unless a decision is open (§3.4).
- **"Mac asleep" (M2)** had no record behind it. Removed (§3.4).
- **Refusals (M3)** were logged and replayed. They aren't logged, and they are re-evaluated (§3.3, §3.8).
- **Tap vs merge (M4).** Stated, along with the expiry race (§5.2-5.4).
- **Forgeable statuses (M5).** `local-ci` and `gates` were listed as required. They are integrity signals only (§5.8).
- **Status description (M6).** Its length is specified (§5.4).
- **Baseline §10 (M7).** It has its own section (§6.5).
- **Minor fixes:** unclaimed work is shown as such (§3.9); checkpoint privacy (§3.7); keys are mistake guards (§4); the
  combined test budget (§4); an `unavailable` code (§4); the partial index is limited to exact atoms (§3.3).
