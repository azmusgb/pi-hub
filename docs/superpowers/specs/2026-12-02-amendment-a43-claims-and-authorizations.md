# Amendment A43: Claims, leases and the D2 merge authorization, reopened

Date: 2026-12-02 · Status: **proposed**. This is a proposal until this PR merges. Nothing below is built or approved
by being written down.

Amends:
- **A35 §6.1**: adds a `Claim` entity (§3) and gives the `Authorization` entity ("off in v1") a defined shape (§5).
- **A35 §7.4**: new routes under `/api/missions/claims` (§4) and `/api/missions/authorizations` (§5).
- **A35 §21.3 / D11**: reopened on new evidence (§5.1). D11 was answered "not now; revisit at M4" on 24 Nov. This
  amendment asks again and changes nothing until the owner answers.
- **A35 §11**: direction stays advisory everywhere except the two operations in §6, and only after the owner answers
  D3 and D4.
- **Baseline §10**: one added row (§6.2) for a Pi release whose claim can't be checked.

Builds on:
- A35: the ledger, event log, per-source keys, execution freshness (§7.5), session lineage (§7.3), and the M0 spike
  (§21.2), which already verified the GitHub enforcement path.
- A33: decisions.
- Baseline D1/D7: `release:<target>` records.

Leaves unchanged:
- Every repo's tests, gates and deploy mechanisms.
- print-lab's printing rules. Nothing here starts, queues or approves a print.
- The owner's `CLAUDE.md`, and the rule that merges happen on the owner's chat "merge". The authorization in §5 is
  how that word gets enforced by GitHub, not a substitute for it.

Read on 2 Dec 2026:
- pi-hub `f372bfa`: A35 including §21-22, `hub/missions/store.py`, `deploy/pi-hub-pre-receive`,
  `deploy/pi-hub-release`.
- LocalAI `330b0ec`, appliance-ui `3718ea4`, print-lab `3153ef4`.
- GitHub settings via `gh api`.

Before this PR, an independent review read the first draft and found 4 blockers and 7 major issues. This text
includes the fixes; §11 lists them.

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

## 2. Goals, non-goals, anti-goals

Goals:
- One durable, auditable answer to "who is working on this, and are they still there?"
- Safe expiry and explicit recovery.
- A merge GitHub enforces against the owner's approval of the exact head SHA.

Non-goals:
- A scheduler or queue.
- A new store, service or dashboard. Everything here is rows and events in A35's ledger, shown on `/missions`.
- Stopping a deliberately malicious session. Every Mac-side source shares the owner's account. As in A35 §5 and
  §7.4, claims and fences are **mistake guards** that stop stale or confused workers.
- Enforcement inside the agent. The one real boundary is GitHub's (§5).

Anti-goals:
- A claim never authorizes anything.
- A tap never deploys, restarts, prints or changes a house setting (A33 and A35 are unchanged).

## 3. Claims

### 3.1 Scope atoms

A claim names one repository (canonical `owner/name`, lower-cased) and a set of atoms. Two live claims conflict when
they share the repository and a conflicting atom.

| Atom | Form | Conflicts with |
|---|---|---|
| objective | `objective:<slug>` | the same objective |
| task | `task:<initiative>:<task>` | the same task |
| pr | `pr:<n>` | the same PR |
| branch | `branch:<name>` | the same branch |
| path, write | `path:<dir>/` (deepest common directory of the intended changes, at most 3 segments; D7) | a `path` write that equals, contains, or is contained by it, compared by segment |
| path, read | the same form | nothing |
| target | `target:<release target>` | the same target |

This catches overlap that branch names miss:
- A second branch writing `tools/home-mcp/` conflicts with one writing `tools/home-mcp/src/`.
- A second PR for the same objective conflicts on `objective:`.

### 3.2 Record

| Field | Notes |
|---|---|
| id | `clm_<ulid>` |
| repo, atoms[] | as in §3.1 |
| execution | the A35 execution holding it; lineage carries over after `/clear`, resume or compaction |
| state | `active` · `quiet` · `waiting` · `stale` · `released` · `taken_over` · `expired` |
| fence | a per-atom integer, fixed when the claim is granted (§3.5) |
| version | an integer for compare-and-set |
| lease columns | `last_seen_at`, `lease_until`: in-place columns, recomputed when read (§3.4) |
| checkpoint | the latest one (§3.7) |
| reason | required for a take-over or an owner override |

### 3.3 Acquisition is atomic and replayable

`POST /api/missions/claims` `{repo, atoms, execution, idempotency_key}` runs in one SQLite `BEGIN IMMEDIATE`
transaction. With one writer, steps 1 and 2 can't interleave.

1. Read every live claim (`active`, `quiet`, `waiting`, `stale`) for the repo and test each atom for conflict. This
   read is the guarantee for `path:` overlap. A unique index can only catch equal atoms; the partial unique index on
   exclusive atoms is a second net for those alone.
2. If nothing conflicts, compute each atom's fence (the highest fence ever granted for that atom, plus 1). Append
   `claim.granted` **in the same transaction**, with the atoms and fences in its body, then write the projection
   from that event. Replay folds `claim.granted` by `seq` and takes fences from the body, so replay equals live.
3. If something conflicts, return `409` with the holder's execution, title, state, last report and checkpoint. A
   refusal is **not** appended to the log. Refusals count against the source's rate limit (A35: 60 a minute).

`mission_claims`, `mission_claim_atoms` and `mission_authorizations` are added to `project.KEYS`. The lease columns
are added to the in-place set (like executions' `tool_*`), so `replay()`/`differences()` cover them.

**Idempotency.** The key is stored only on a grant. A retry after a grant returns that grant. A retry after a refusal
is evaluated again, so it can succeed once the holder has released.

### 3.4 Lease: long work told apart from abandoned work

Claims renew from the execution's existing A35 events (`turn.*`, `tool.*`, `session.*`). One addition: while a tool
runs, the hook re-sends `tool.running` for the same tool every 5 minutes, in place. That is the liveness signal a
crashed process stops sending.

Evaluated in this order when a claim is read:

| # | Condition | State | Can be taken over by |
|---|---|---|---|
| 1 | `session.ended` | `expired` (freed) | — |
| 2 | last report within 10 min | `active` | the owner |
| 3 | last report was `turn.finished`, within 2 h; or within 24 h when the claim holds a `pr:` atom with an open decision from that execution | `waiting` | the owner |
| 4 | last report 10-30 min ago | `quiet` ("No report since HH:MM") | the owner |
| 5 | otherwise | `stale` | any attached session, with a reason (D2) |

- A 40-minute gate run keeps its claim through its 5-minute `tool.running` reports.
- A session killed mid-tool goes `quiet` at 10 min and `stale` at 30.
- A session left at its prompt holds the claim for 2 hours, or for a day if the owner owes it a decision.
- There is no "Mac asleep" state. Every Mac source going silent shows as `quiet` or `stale`, and the owner decides.

### 3.5 Recovery and fencing

- **Release:** the holder releases explicitly, or `session.ended` frees the claim.
- **Take-over:** `POST /claims/{id}/takeover {reason, if_version}`, allowed per the §3.4 table. It appends
  `claim.taken_over`. The new holder gets a new claim whose fences are each atom's highest + 1, so every operation
  that checks fences refuses the old holder's.
- **What fences gate:** only the operations in §6.1. GitHub can't check a fence. So after a take-over of a `pr:`
  claim, Pi Hub **marks every authorization on that PR invalidated** and posts `failure` on its SHA (§5.3). A
  superseded worker then can't merge, because GitHub has no valid status for it.
- **Decisions:** a session refused by a claim that isn't stale may raise an A33 decision ("take over X from Y?").
  The answer becomes the take-over's reason.

### 3.6 Compare-and-set

Every transition carries `if_version`. A mismatch returns `409 version_conflict` with the current row. The spool
and drainer (A35 M1a) retry with the same key.

### 3.7 Checkpoints

`checkpoint.saved {claim, step ≤80, head_sha, branch, next_action ≤200}`. A35's privacy rule holds: no prompts,
replies, tool inputs or outputs, file contents or reasoning. Worktree paths are not sent; the branch and SHA are
enough to resume. A take-over hands the latest checkpoint to the new holder, which starts a new execution with
`resumes: <old execution>` in its lineage. Checkpoints are reported (A35 §8 trust), never verified.

### 3.8 Work without a claim

Sessions without the hook, or not attached (A35 §7.3), hold no claims, so nothing conflicts with them and they
don't appear. `/missions` says so: "Only attached sessions are shown". Branches already in flight when C1 ships get
no claim until a session attaches to them.

## 4. Routes and events

| Route | Who |
|---|---|
| `POST /api/missions/claims`, `/claims/{id}/release`, `/claims/{id}/checkpoint` | that execution's source key (a mistake guard, A35 §7.4) |
| `POST /claims/{id}/takeover` | a source key per §3.4, or the owner session |
| `GET /api/missions/claims?repo=&atom=&state=` | Mac deploy key (read), owner session |
| `GET /api/missions/claims/check?repo=&atom=&fence=&sha=` | the §6.1 enforcers: `ok`, `stale_fence`, `no_claim` or `unavailable` |

Events, all added to `docs/contracts/mission-events-v1.json`:
- Claims: `claim.granted`, `claim.released`, `claim.taken_over`, `claim.expired`.
- Checkpoints: `checkpoint.saved`.
- Authorizations: `authorization.granted`, `authorization.invalidated`, `authorization.expired`,
  `authorization.used`.

home-mcp gains one read-only tool, `claims`. The Mac CLI gains `claim`, `release` and `checkpoint`. The hook never
acquires claims, so attaching stays explicit (A35 D3).

**Pi test budget:** A43 adds at most 10 Pi test seconds, on top of A35 M1b's 15 s. Both fit inside the A34 P0 ceiling
(three releases under 600 s; the latest was 396 s).

## 5. Authorization: A35 D2, reopened (D11)

### 5.1 What changed since D11 was answered

A35 §21.2 verified the whole mechanism on 24 Nov:
- A merge without `owner-authorized` is refused.
- A new push invalidates the status.
- A status pinned to an `app_id` can't be satisfied by the owner's token.
- `enforce_admins:false` with `--admin` bypasses everything.

It found that real enforcement needs four conditions:
- (a) Pi Hub's own GitHub App;
- (b) `enforce_admins` on;
- (c) session tokens without administration;
- (d) public repositories, or Pro.

D11 deferred this: "not now; revisit at M4". Private repos would have needed Pro.

**New on 2 Dec:**
- LocalAI and appliance-ui are now public. `gh api repos/azmusgb/<repo> .visibility` returns `public` for all four.
  Condition (d) holds everywhere, and protection is free.
- The merge record above shows what "not now" has cost, and the owner has asked for policy to be enforced
  mechanically.

### 5.2 Design (as A35 §9.4, made specific)

1. **The GitHub App.** Pi Hub's GitHub App has Commit statuses: write and Pull requests: read on the four public
   repos. Its key is in `/etc/pi-hub/secrets/` (root-owned). No Mac process holds it.
2. **The tap.** On `/missions`, the owner taps "Authorize merge of #N at <sha7>" and sees the PR's checks and QA
   evidence. Pi Hub re-reads the PR head from GitHub and refuses if it differs from what was shown. It also refuses
   if a `pr:N` claim exists and was taken over since the page loaded. Otherwise it records `authorization.granted`:
   - repo, PR, head_sha, owner session
   - `expires_at` (D5, default 24 h)
   - `policy_version`: the first 12 hex characters of a SHA-256 over the protection settings read at tap time
   - the evidence ids shown

   It then posts `owner-authorized` = `success` on that SHA, with the description
   `auth <id8> · policy <v12> · until <HH:MM DD Mon>`. That is at most 60 characters, against GitHub's 140.
3. **Protection on `main`:**
   - the repo's own checks: appliance-ui `test`, print-lab `lint` and `test`, each pinned to GitHub Actions
     (`app_id` 15368);
   - `owner-authorized`, pinned to Pi Hub's App;
   - `enforce_admins` on, no force pushes, no deletions;
   - `strict` off, since ship already re-tests on a moved main.
4. **Unpinned statuses.** LocalAI `local-ci` and pi-hub `gates` are posted with the session token, so a session can
   post them itself. They are **not** required checks. They are integrity signals the owner sees before tapping. For
   those two repos the boundary is the owner's tap plus the deploy-side gates (the Pi's release tests, the PC's
   candidate test).
5. **This is the D2 path A35 reserved.** A35 §9.4 named this enforceable path and kept it off. The tap is still not a
   merge: a session must still run the merge, and only on the owner's "merge".

### 5.3 Invalidation and expiry

- **A new push:** the new head has no status (GitHub semantics; verified in A35 §21.2).
- **Expiry:** GitHub statuses can't expire. Pi Hub checks open authorizations every minute and posts `failure` at
  `expires_at`. A merge already in flight in that minute can still land. The merge itself uses
  `--match-head-commit`, and `authorization.used` is recorded from the merge evidence.
- **A take-over of a `pr:` claim, or the PR closing:** `failure` is posted and `authorization.invalidated` recorded.

### 5.4 Credentials

- Sessions use a fine-grained token with Contents: write, Pull requests: write and Commit statuses: write, and no
  Administration.
- The owner's admin credential stays in the browser, with a passkey. It is the emergency override (§7), and
  GitHub's audit log records its use.

## 6. Enforcement points

### 6.1 Where policy is enforced

| Operation | Enforced by | Checks | If it can't check |
|---|---|---|---|
| Merge to `main` | GitHub | pinned checks plus `owner-authorized` on the head SHA | GitHub refuses: fail closed |
| Authorize tap | Pi Hub | PR head equals the SHA shown; no take-over since load | no button: fail closed |
| Pi release (`git push pi`) | the Pi's pre-receive, once D4 makes it root-owned | `-o claim=<id>` → `claims/check` for `target:pi-hub` with the pushed SHA | D3 |
| LocalAI ship moving `release` | `scripts/local-ci.mjs` | `claims/check` for `pr:N` | refuse, unless `--unclaimed` (recorded on the release record) |

**What the Pi check is.** `-o claim=` is supplied by the pusher, and any Mac session can read the current fence. So
this check stops a **stale or confused** worker, not a malicious one, like every other Mac-side source (A35 §5).
Until D4 moves the Pi's hooks to root and gives the push a deploy user without sudo, the pre-receive stays "a speed
bump, not a lock" (its own header), and C3 does not claim more.

### 6.2 Baseline §10: one new row

| Failure | What fails | What still works |
|---|---|---|
| Pi Hub's database can't answer `claims/check` during a Pi release | nothing. The release proceeds, records `claim: unavailable`, and a Needs-you item follows | the deploy (baseline §10 kept) |
| `claims/check` answers `no_claim` or `stale_fence` (D3) | the push is refused with the holder named | Pi Hub, and the running release |

## 7. Emergency override

There is one path per system, each recorded:
- **GitHub:** the owner turns off a rule in the web UI with the admin credential. A daily Pi Hub sweep raises a
  Needs-you item for any merge to `main` without a matching `authorization.used`.
- **Pi:** `-o allow-direct` is honoured only when a one-time file exists that the owner created with sudo. It is
  good for 10 minutes and one release, and the release record carries `override: allow-direct`. Until D4, a session
  with the Pi key can create that file too. The sweep is the audit.
- **LocalAI:** `--unclaimed` is recorded on the `release:localai` record.

## 8. Presentation

On `/missions`, and in the `waiting-on-me` pane through the home MCP:
- **Needs you:** authorizations to give; stale claims blocking someone; overrides used.
- **Active work and ownership:** claims by repo, with state and last report.
- **Blocked and interrupted:** stale claims, their checkpoint, and "Take over".
- **Release drift:** `merged_not_live` from home-mcp (pi-hub #433).

Nothing existing is retired until its behaviour is shown here and checked.

## 9. Acceptance

**Claims:**
- 100 concurrent claims on the same `objective:`, `pr:`, `branch:` or overlapping `path:` write: exactly 1 granted;
  the others get `409` naming the holder.
- A holder in a 45-minute `tool.running` (with its 5-minute reports): stays `active`.
- A holder killed mid-tool: `quiet` at 10 min, `stale` at 30, taken over with every fence + 1.
- A superseded holder pushes to `pi` or ships: refused with `stale_fence`.
- A superseded holder's PR: its authorization is invalidated, and GitHub refuses the merge.
- Same idempotency key after a grant: the same grant, no new event. After a refusal: re-evaluated.
- Stale `if_version`: `409 version_conflict`.
- Replay: `differences(replay, live)` is empty, for claims and authorizations too.

**Authorizations:**
- Authorize #N at SHA A, then push SHA B: B unauthorized; merge refused.
- An expired authorization: `failure` posted within 1 minute.
- `owner-authorized` posted with the session token: doesn't satisfy protection.

**Failure cases:**
- `claims/check` unreachable: the Pi release proceeds, records `claim: unavailable`, and raises a Needs-you item.
- A merge without `authorization.used`: Needs-you within a day.

**Budget:** ≤10 Pi test seconds added.

## 10. Phases and decisions

| Phase | Scope | Depends on |
|---|---|---|
| C0 | Owner settings, no code: a fine-grained session token; protection with the pinned Actions checks and `enforce_admins` on all four public repos | D6 |
| C1 | Claims: tables, routes, the home-mcp `claims` tool, the CLI, the 5-minute `tool.running` report; advisory (nothing checks fences yet) | A35 M1a installed and proven live |
| C2 | Pi Hub GitHub App, authorizations, the expiry sweep; protection requires `owner-authorized` | C0, D11 reopened as yes |
| C3 | Fence checks at the Pi pre-receive and LocalAI ship; checkpoints; the take-over UI | C1, D3, D4 |

| # | Question | Recommended |
|---|---|---|
| D1 | Lease timings: 10 min quiet, 30 min stale, 2 h waiting (24 h with an open decision), 5-minute tool report | as listed |
| D2 | Who takes over a `stale` claim | any attached session, with a reason; `active`, `quiet` and `waiting` claims by the owner only |
| D3 | A Pi push with no claim or a stale fence | refuse and name the holder; proceed and record when the check is `unavailable` |
| D4 | Root-owned Pi hooks and a deploy user without sudo for `git push pi` | yes; C3's Pi check depends on it |
| D5 | Authorization expiry | 24 h |
| D6 | A fine-grained session token without administration, and `enforce_admins` on | yes |
| D7 | `path:` granularity | deepest common directory, at most 3 segments |
| D11 (A35, reopened) | GitHub enforcement now, on all four public repos | yes. The Pro condition no longer applies |

## 11. Review fixes (first draft → this text)

- **Merges and fences (B1).** The first draft claimed fences stopped merges, but GitHub can't check a fence. Now a
  take-over invalidates the PR's authorization (§3.5, §5.3).
- **The Pi check (B2).** It was presented as a lock. Now it is a mistake guard, and stays a speed bump until D4 (§6.1).
- **D11 (B3).** The first draft re-decided D11 silently. Now it is reopened on new evidence (LocalAI and
  appliance-ui are public) (§5.1).
- **Replay (B4).** It wasn't deterministic. Now fences live in the `claim.granted` body, lease columns are in place,
  and the new tables are in `project.KEYS` (§3.3).
- **Lease holes (M1).** A 60-minute tool hold and a 24-hour prompt hold. Now a 5-minute tool report, and 2 hours
  waiting unless a decision is open (§3.4).
- **"Mac asleep" (M2)** had no record behind it. Removed (§3.4).
- **Refusals (M3)** were logged and replayed. Now they aren't logged, and they are re-evaluated (§3.3).
- **Tap vs merge (M4).** Now stated, along with the expiry race (§5.2-5.3).
- **Forgeable statuses (M5).** `local-ci` and `gates` were listed as required. Now they are integrity signals only
  (§5.2).
- **Status description (M6).** Its length is specified (§5.2).
- **Baseline §10 (M7).** It now has its own row (§6.2).
- **Minor fixes:**
  - Unclaimed work is shown as such (§3.8).
  - Checkpoint privacy (§3.7).
  - Keys are mistake guards (§4).
  - The combined test budget (§4).
  - An `unavailable` code (§4).
  - The partial index is limited to exact atoms (§3.3).
