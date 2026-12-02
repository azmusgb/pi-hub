# Amendment A43: Claims, leases and the D2 merge authorization, reopened

Date: 2026-12-02 · Status: **proposed**. This is a proposal until this PR merges. Nothing below is built or approved
by being written down. Section 10 records the owner's decisions of 2 Dec 2026; those decisions are the direction, not
an approval of the design details this text adds.

Amends:
- **A35 §6.1**: adds a `Claim` entity (§3) and gives the `Authorization` entity ("off in v1") a defined shape (§5.2).
- **A35 §7.4**: new routes under `/api/missions/claims`, `/api/missions/authorizations` and the merge executor (§4).
- **A35 D2 mechanism and App scope**: D2's "status on the head SHA, set by Pi Hub on your tap" becomes a merge
  executor in Pi Hub whose GitHub App holds Pull requests and Contents write and no Administration (§5.5, §7.1). The
  status is no longer the control.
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
- The owner's `CLAUDE.md` rule that a merge happens only on the owner's word for that PR. The tap in §5.2 **is** that
  word, for that PR and SHA, enforced by GitHub and the executor; a session can only request it.

Rule changes that need the owner's own yes, separate from merging this PR:
1. **T1 reverses the standing rule that GitHub Actions doesn't run for LocalAI** (§5.8, D13).
2. **`CLAUDE.md`'s "deploys do not need my confirmation"** stays true about confirmation but becomes conditional on
   GitHub: a Pi deploy is refused if GitHub can't show the commit is on `main` (§6.2, §6.5, D18).
3. **LocalAI can't ship while Pi Hub is down**, a change to the failure-independent path baseline D2 gave it (§6.5).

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
then decided D1-D7 and D11 and listed ten required corrections; §11.1 answers each. A second independent review
of the revision (approve with fixes) is answered in §11.3.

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
  `/missions`. The merge executor (§5.5) is a second small process, the signer, in the same release, kept apart so the web service
  never holds the App key.
- Stopping a deliberately malicious process on the Mac. Claims and fences are **mistake guards** (§2.2).

Anti-goals:
- A claim never authorizes anything.
- A tap never deploys, restarts, prints or changes a house setting (A33 and A35 are unchanged). A merge tap merges
  one reviewed PR at one SHA; nothing else.

### 2.2 What is a boundary and what is a convenience

Correction 7, and the design review's first blocker. Sessions run as the owner on the Mac. They read the same files and
Keychain, and they have browser-driving tools (Chrome, Playwright, devtools) that can use any browser session the
owner is logged in to. So a credential that "stays in the browser", sits behind a cookie, or is a key file is
**reachable by a session**. A credential counts as a boundary only if using it needs **physical presence or user
verification** that a session cannot supply.

**Integrity and convenience tooling.** It stops mistakes: a stale worker, a forgotten claim, a wrong SHA. A session
running as the owner can bypass every item here:
- The pinned home MCP install and its tools.
- Local hooks and guards: `~/.claude` settings and deny/ask rules, the ask-first-guard, the cooperative `merge`
  guard, the mission hook.
- Claims, leases, fences and checkpoints (§3), and the `-o claim=` push option. Claims are **not** an input to any
  security gate (§5.3, §10).
- `local-ci` and `gates` statuses, `-o recover=`, and Mac-signed validation evidence (the runner key is on the Mac).
- `CLAUDE.md` and memory rules.

**Credentials, and what makes each a boundary.** Until the named test passes in C0 (or C3a for the Pi), the row is
labelled **convenience**, in this document and on `/missions`:

| Credential | Reachable by a session today | Required to count as a boundary | Test (§9) | Label now |
|---|---|---|---|---|
| Owner's GitHub admin access: the browser login, and the admin OAuth token in the `gh` configuration | yes: the logged-in browser profile can be driven, and the token is a plaintext file | the admin token is removed from the Mac. Admin actions (settings, rulesets, App keys) need GitHub **sudo mode** with a passkey or security key (touch or biometric), **and S10 shows that sudo mode gates ruleset and App-key edits**; if it doesn't, admin actions are done only from a browser profile or device a session can't reach (a separate macOS user with its own Keychain and no shared login, or the phone). No password or one-time-code generator is stored where a session can read it | X1, X2 | convenience until S10 passes with that property tested |
| Owner's Pi admin route (SSH and sudo on the Pi) | yes: a passphraseless key file | a FIDO2 `ed25519-sk` key with `verify-required`, held on a security key or a second device, for a dedicated `owner-admin` account whose sudo needs the same; the Mac's session key is retired (§6.2) | X3 | convenience until D4 |
| The Authorize/Merge tap (A35's cookie-based page) | yes: a session can drive the page | a per-tap **WebAuthn assertion with `userVerification=required`**. The challenge binds repo id, PR, **base ref, head SHA, scope (`merge`, `merge+release`, `merge+protected:<classes>`, `+ack:superseded_push`), `diff_digest`, `policy_version`, the merge method**, a tap nonce and an expiry, and is single-use. Source keys and cookies alone are refused | X4 | convenience |
| Every other GitHub credential a session can reach: SSH keys on the account, `git-credential-osxkeychain` entries, `GH_TOKEN`/`GITHUB_TOKEN` and similar environment variables, a second account in `gh`'s multi-account store, deploy keys | yes, each | each is **removed or limited to the session token's scope**. Git and `gh` use **HTTPS with the fine-grained token only**; no SSH key for GitHub exists on the Mac that isn't a repo-scoped deploy key without write on `main`'s ruleset targets | X1, X5 | convenience |
| Session token (fine-grained) | yes, by design | restricted scope (§7.1); the admin token and every row above are gone | X5 | boundary by restriction, once X1 and X5 pass |
| The merge App key (the signer's) | no route from the Mac once there is no Pi shell; readable only by the signer's unix user | D4 (§6.2) | X6 | convenience until D4 |
| Pi deploy identity | the forced-command key can push, nothing else | D4 | X7 | convenience until D4 |

**Stated residual.** A platform authenticator on the same Mac can be *prompted* by a session; the owner's touch or
biometric is still required, so the risk is the owner approving a prompt they did not start. From C2a, **the default tap is
the owner's phone loading the tap page in its own browser**, so the repo, PR, SHA and scope render on a device the
session isn't driving, and the phone asserts only after that page is shown. A cross-device passkey prompt alone is
not enough: it shows the relying party, not the transaction. Tapping on the Mac is the exception. The tap row stays
**convenience** until S10 shows this holds. What the phone shows is rendered by Pi Hub, so the phone default protects
against a session driving the Mac's browser, not against a compromised Pi Hub web service: that service could display
text that differs from the challenge. The signer still refuses anything the signed challenge does not name, so the
worst case is the owner approving the PR, SHA and scope the challenge actually carries. The tap page renders those
fields from the challenge bytes in the browser, not from separate page text, to narrow that gap.

**Real security boundaries**, each only once its row above and its prerequisite are live:
- **GitHub protection** with required PRs, no bypass actor except the App (not the owner's role, not the session identity), checks pinned to
  an `app_id`, and **session tokens without administration** (§7.1).
- **Root-owned Pi hooks** and a deploy identity with no shell and no sudo (§6.2).
- **App-held keys:** Pi Hub's GitHub App key lives in the Pi's root-owned secrets and is never on the Mac (§5.5).
- **GitHub Actions identity** (app 15368) for checks a session can't post (§5.8).

Each row in §6.1 says which kind it is. No document, status line or UI text may call a convenience mechanism
"enforced".

**Reviews and identity.** While sessions use a fine-grained token on the owner's own account, every session PR is
authored by the owner. A reviewer-required rule can't help: GitHub doesn't let an author approve their own PR. So the
"owner reads the diff" layer of §5.6 is a human control, **not a mechanical one**, until Q1 gives sessions an identity
of their own.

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
| owner of record | per branch, PR and target atom, the latest verified `claim.granted`, `pr.opened` or `branch.pushed` (§3.10 O1). A **projection table in `project.KEYS`** (rebuilt by replay of `ops`), retained until the PR merges or closes or the branch is deleted, plus 30 days; **not a new store** |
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

`mission_claims`, `mission_claim_atoms`, `mission_authorizations` and the owner-of-record projection (`mission_owners`) are added to `project.KEYS`. The lease columns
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
8. **Doesn't touch merges.** Merging is the owner's tap and the executor's gate (§5), and no session can merge
   (§5.5), so a take-over doesn't invalidate authorizations. The tap shows a warning if the PR's claim changed hands.

If GitHub can't be read, a session's take-over is **refused**: it can't be verified. The owner may take over with a
reason; the event then carries `unverified: true` and the take-over view and the daily sweep list it.

**What fences gate:** only the Pi push and LocalAI ship coordination checks (§6.1, C3b). A fence is not an input to
any merge or security gate (§5.3).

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

**Retention.** A key is stored only when an operation was granted or completed, as columns on the row it created, and
is kept until 14 days after that row's last transition (a policy tunable). Refusals, gate refusals and **transient
failures** (GitHub 5xx, a lock timeout, an executor restart) store no key, so a retry is evaluated afresh. After
retention the key is unknown and a request is evaluated fresh. This is safe because the operations that matter bind to
the current state, not to the key: an authorization names its head SHA and must equal the live PR head (§5.2), a claim
must win the atom conflict test, a merge re-runs the whole gate.

**Delayed and duplicate events after supersession.**
- Duplicate `event_id`: dropped by A35's `known()`, as today.
- A new event id that refers to a superseded claim (an old holder's renew, checkpoint or release): appended with
  `superseded = 1` for the audit (a new event field, §4; `late` keeps A35's meaning), changes
  nothing in the projection, and answers `409 superseded` naming the current
  holder. It cannot refresh the lease, change the checkpoint or release the new holder's claim: every claim event
  carries the atom fences, and a fence below the current one is stale.
- An event for an authorization that is `invalidated`, `expired` or `used`: appended with `superseded = 1`, no state change. An
  authorization never returns to `granted`; the owner taps again.
- A retried authorization request after the PR head moved: refused by the head check, whatever its key.

### 3.9 Work without a claim

Sessions without the hook, or not attached (A35 §7.3), hold no claims, so
nothing conflicts with them and they don't appear. `/missions` says so: "Only attached sessions are shown". Branches
already in flight when C1 ships get no claim until a session attaches to them. After C3b, an unattached session that
pushes to the Pi or ships is refused for `no_claim` (D3, coordination stage), which is how it learns to attach.

### 3.10 Ownership discovery, conflict detection and stale-session recovery

**Evidence (2 Dec 2026, reported by the coordinating session; not re-verified here).** pi-hub PR #432
(release-sandbox) had an unknown owner. Its author is the owner's account, as every session's PR is, so authorship says
nothing about which session holds it. Its worktree had been idle for 2 hours. Two peer sessions tried cross-session
messages and the messages were held, because their permission modes differ, and expired undelivered. #432 and #434
both touch `tests/gates.sh`, a protected path (§5.6), and nothing flagged it. Ownership could not be discovered, and
silence was at risk of being read as availability. The five requirements below are each testable (§9); none adds a
store, framework or dashboard: they are projections and reads over A35's ledger and the `ops` initiative (§4).

**O1. Durable ownership discovery.** Every branch, PR, worktree and deploy target maps to an owning session and
initiative through the ledger, and the map can be read **without messaging the session**.
- *Sources of ownership:* the claim atoms (§3.1), and two reported events the mission-report hook sends: `pr.opened`
  and `branch.pushed`, each carrying the session id (the execution), repo, branch or PR, and head SHA. They are
  **reported** facts (A35 §8 trust), never verified.
- *Query:* `GET /api/missions/ownership?repo=&kind=branch|pr|worktree|target&name=` on Pi Hub, and a read-only
  home-mcp tool `owner` (an extension of `claims`). The answer is `{owner execution, initiative, claim id,
  claim state, last report, basis: claim|reported|none, as_of}`. **No record is an explicit `owner: unknown`**, never an
  empty list and never "free".
- *A worktree* is keyed by repo and branch (the `wt new` layout makes the branch name the worktree's identity), not by
  a path: §3.7's rule that no worktree paths are sent holds.
- *Survives the session ending:* the latest `claim.granted`, `pr.opened` or `branch.pushed` per atom is retained as the
  **owner of record** until the PR is merged or closed, or the branch is deleted, plus 30 days (a tunable). A claim
  freed by `session.ended` leaves the owner of record in place with `claim state: ended`, so "who had this" stays
  answerable.
- *Ownerless PRs get activity from GitHub, not from reports:* idleness and activity of a PR with no verified claim are
  derived from GitHub's **push time** (the Events API or the PR timeline), not the commit date, which a session
  controls, and **ignoring comments** (anyone can comment, and a comment isn't work). A reported event never keeps a PR "active" or
  makes it "idle".
- *Authorship is not evidence:* a PR's GitHub author is shown but never used as an owner, because it is the same
  account for every session.

**O2. Conflict detection before and after the fact.**
- *Before a branch or PR is created:* `GET /api/missions/claims/conflicts?repo=&atoms=` (and the CLI's `claim` dry
  run) reports every overlap: live claims, **open PRs whose owner is unknown or ended** (their changed paths are read
  from GitHub, so a PR with no claim still counts), overlapping paths, contracts (§3.1) and release targets. It is
  advice: it reports and doesn't refuse (coordination, §2.2).
- *Standing detection:* Pi Hub's sweep compares the changed paths of all open PRs per repository. **Two open PRs that
  touch the same protected path** (today #432 and #434 on `tests/gates.sh`) raise a Needs-you item naming both PRs,
  their owners of record (or `unknown`) and the path. The same applies to a shared contract.

**O3. Stale-session recovery.** A session is *unreachable* for one of these recorded reasons, shown beside the claim as
`reachability`: **ended** (`session.ended`), **idle** past the lease (`stale`, §3.4), **message held** (a cross-session
message queued and not delivered), **permission mismatch** (a peer whose permission mode can't receive it), or
**no hook** (§3.9). The emitter of `coordination.limited {claim, kind, at}` is a **PostToolUse hook on the cross-session message tool's
result**, which classifies it as `held`, `expired` or `permission_mismatch`. What that tool's result reports, and
whether a hook sees it, is **spike S14** (C1); until it passes the event has no emitter and the reachability reasons
that need it show "unknown". **Reachability reasons are display-only: they are never inputs to §3.4 or §3.5.**
- *An unanswered or held message is never evidence of consent or of availability.* It doesn't extend a lease, doesn't
  move a claim out of `stale`, and doesn't authorize or block a take-over. Only the lease (§3.4) and the verified
  state of §3.5 decide.
- *Take-over* is §3.5 unchanged: Pi Hub recomputes the state, verifies the PR and branch heads from GitHub, requires a
  recorded reason, bumps fences, hands over only what is on GitHub, and tells the old holder once.
- *Unknown owner:* an open PR with owner `unknown` and no activity past `stale_after` is listed under "Blocked and
  interrupted" (§8) with the take-over action; the first take-over creates the claim that was missing, with the same
  verified heads and reason.

**O4. A mistake guard for PR-branch pushes after a take-over.** This is a guard against a **confused but hooked**
worker, not a fence against a hostile or unhooked one: the hook's reports are forgeable and an unhooked session sends
none (O6). GitHub can't run a fence on a push, so no push can be refused at the source. The choice, **made at the executor: a push by a superseded session is refused at merge, and flagged
earlier.**
- *Detection:* after a take-over, a `branch.pushed` event from the old execution for that branch is stored with
  `superseded = 1` (§3.8), and the head SHA it names is marked "pushed by a superseded session".
- *Flag:* the tap page (§5.2) shows "head <sha7> was pushed by a superseded session at <time>", **with the event,
  its source, and whether GitHub verified the SHA (O6)**, so an acknowledgement is an informed decision and not a habit.
- *Refuse:* the gate gains check 10 (§5.3): refused `superseded_push` if the head SHA to merge, or any commit between
  the verified take-over head and it, is marked. The owner's tap may acknowledge it explicitly
  (`scope` gains `+ack:superseded_push`, inside the signed challenge, §2.2), which is the owner's decision and not
  ownership data allowing anything. **`superseded_push` ends the row `invalidated`, the same as `not_fresh`**; the owner
  taps again with the acknowledgement, which makes a new row.
- *Why refuse rather than only flag:* the executor is the only enforcement point on a PR branch, a flag alone lets a
  stale worker's push merge on a routine tap, and the refusal can be lifted by the owner at no cost. *Why it is safe to
  refuse on reported data:* the hook is a convenience, so an unreported push is simply not marked (no refusal), and a
  marked one adds a refusal only (O5). The head-moved check (§5.3 check 4) already invalidates any authorization whose
  head the stale push changed.

**O6. The reports are verified at ingest, and GitHub is read by a named identity.**
- *Verify before it counts.* Every `pr.opened` and `branch.pushed` is checked against GitHub when it arrives (every
  Mac session shares one key, so the key proves nothing about which session spoke). The PR or branch must **exist in
  this repo id**, and the event's SHA must be **the branch head or an ancestor of it** (compare endpoint). Otherwise
  the event is appended `superseded = 0` with `verified = false`, **sets no mark and creates no owner of record**.
  A verified event records `verified = true` and the SHA's verification result, which the tap shows.
- *The mark is a mistake guard.* The superseded mark can be forged by any session on the Mac at the cost of one
  re-tap (O4): a forged mark only adds a refusal the owner can acknowledge. **Unverified events never count, in any
  phase**: before the reporter's reads exist, or while GitHub can't be read, an event is stored unverified and sets
  no mark and no owner of record.
- *Why a forged report can't do much.* A session that sends another execution's id, a SHA not on the branch, or a PR in
  another repo gets no mark and no ownership. A session can still *truthfully* push, which is just a push. Nothing in
  the claim grant or the take-over reads an owner of record, so a forged one can't block either (§9).
- *The read identity.* The sweep, the ingest verification, the take-over's reads (§3.5) and the tap's re-read (§5.2)
  run in the **Pi Hub web service** with the **reporter App** (§7.1), which is created **in C1 with only read-only
  Pull requests: read, Contents: read and Metadata**. C2a adds its write permissions (Commit statuses, Checks). It still can't merge or push. (The signer reads GitHub itself with its own App for
  the gate, §5.5.) A separate third read-only App was considered and rejected: it adds a key to rotate for no extra
  isolation, since the reporter already has no write on Contents or Pull requests.
- *Rate budget.* Requests use `ETag` and `If-None-Match`, so an unchanged answer is a `304` and costs nothing against
  the primary limit. The sweep lists each repository's open PRs every 60 seconds (4 conditional requests a minute),
  and reads a PR's files and commits only when its head SHA changed, cached by SHA. The budget is at most 1,500
  requests an hour of an installation's 5,000; on `403` or `429` it backs off to `Retry-After` or the reset time.
- *A failed read is a state.* If GitHub can't be read, the page and the `conflicts` route say **"GitHub not readable
  since <time>"** and `unavailable`, never "no conflicts" and never an empty list.

**O5. Enforcement is independent of ownership.** Ownership, claims, fences and reachability are coordination data.
- **No enforcement point trusts them to allow anything:** the merge gate's checks 1 to 9, the rulesets, the signer and
  the Pi hooks' authorization stage (§6.2) give the same answer with the ownership data missing, wrong or stopped
  (§9). Ownership data can **only add a refusal or a warning**, and the sole refusal it adds is check 10, which the
  owner's tap can acknowledge.
- **Cross-session permission boundaries are not weakened to improve coordination.** There is no relay, no "deliver
  anyway" hook, no shared elevated channel and no permission-mode override between sessions. Coordination works by
  **reading the ledger** (O1, O2), not by messaging a session that may not be allowed to receive.
- **A held message is a coordination limitation, recorded as such** (O3), not an error to be worked around.

## 4. Routes, events, configuration and budget

| Route | Who |
|---|---|
| `POST /api/missions/claims`, `/claims/{id}/release`, `/claims/{id}/checkpoint` | that execution's source key (a mistake guard, A35 §7.4) |
| `POST /claims/{id}/takeover` | a source key per §3.4, or the owner session |
| `GET /api/missions/ownership?repo=&kind=&name=` and `GET /api/missions/claims/conflicts?repo=&atoms=` | Mac deploy key (read), owner session; home-mcp `owner` and `claims` (§3.10) |
| `GET /api/missions/claims?repo=&atom=&state=` | Mac deploy key (read), owner session |
| `GET /api/missions/claims/check?repo=&atom=&fence=&sha=` | the §6.1 enforcers: `ok`, `no_claim`, `stale_fence` or `unavailable` |
| `POST /api/missions/authorizations` (the tap: "Merge #N at <sha7>"), `/{id}/revoke` | the owner session only, with a WebAuthn assertion (user verification required, §2.2). Source keys and cookies alone are refused |
| `POST /api/missions/merge-requests` `{repo, pr, head_sha}` | a source key: creates a Needs-you item naming the session, PR and SHA. It never merges |
| `GET /api/missions/authorizations/{id}/check` | read-only gate verdict (§5.3); used by wrappers and the page |

Events, all added to `docs/contracts/mission-events-v1.json`:
- Claims: `claim.granted`, `claim.released`, `claim.taken_over`, `claim.expired`.
- Checkpoints: `checkpoint.saved`.
- Authorizations: `authorization.granted`, `authorization.revoked`, `authorization.invalidated`,
  `authorization.expired`, `authorization.used`, `authorization.refused_at_merge` (executor verdicts, §5.5).
- Recovery: `override.used`, `override.ended`, `recover.used`.

**Who may write which event (the ingest allow-list).** The ingest contract gains a per-source allow-list in
`mission-events-v1.1.json` (`emitters`). A source key may emit **only** `claim.released`, `checkpoint.saved`,
`pr.opened`, `branch.pushed`, `coordination.limited`, `merge_request.created` (**capped at 5 open requests per source and 1 per PR, and 10 a minute per source; a repeat
for the same PR and SHA updates the existing item**) and (the Pi hook and LocalAI sources only) `recover.used`. **Pi Hub itself** writes, and no
source key can: `claim.granted`, `claim.taken_over`, `claim.expired`, every `authorization.*` (including
`authorization.used`), every `override.*`. Claims are granted and taken over through the routes above, which validate and
then append the event as Pi Hub. The ingest endpoint rejects any other type from a source with `403`, appends nothing,
and rejects `initiative: ops` from a source except for the four allowed types. The table-driven test of §9 runs every
event type against every source key.

**Where these events live, and the contract change (M7).** A35's replay is per initiative (`store.replay(c, initiative)`),
but a fence is global per atom, and a contract atom spans repositories. So **all claim, checkpoint and authorization
events belong to one system initiative, `ops`**, whose tables carry `initiative = 'ops'`. Each claim's body names the
mission initiative it serves, for display. `ops` is a **system initiative**: `kind = system`, reserved id, no
manifest, no revisions, no plan changes. The `/missions` initiative list and the revision and manifest machinery
filter it out (`WHERE kind != 'system'`), a manifest import can't create or edit it, and it appears only in the
claims, authorization and Needs-you views. `replay(c, 'ops')` folds `claim.granted` in `seq` order and takes each
atom's fence from the body, so the highest fence per atom is reproduced exactly; authorizations fold the same way.
The change to A35's frozen contract (§21) is **additive and declared**: `mission-events-v1.json` gains the event types
above and the event field `superseded` (set by the server, never by a source), and `mission_events` gains the column
`superseded INTEGER NOT NULL DEFAULT 0` by `ALTER TABLE` in `store.SCHEMA`. It is released as `v1.1`, additive, with a
round-trip test that old events replay unchanged.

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

It found that real enforcement needs four conditions: (a) Pi Hub's own GitHub App; (b) `enforce_admins` on (in ruleset terms: no bypass for the owner's role, §7.1); (c)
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
| tested_base_sha | the base tip the pinned check run tested (defined in §5.7); `null` where no pre-merge evidence exists |
| policy_version | first 12 hex of SHA-256 over canonical JSON of {the policy's `enforcement` block, the effective rules for the base branch from `GET /repos/{r}/rules/branches/{b}`, which needs no Administration (§7.1)}; recomputed at every check |
| scope | `merge`, or `merge+protected:<class,...>` when the diff touches a protected class (§5.6) |
| diff_digest | SHA-256 of the sorted list of changed paths with their status, so a scoped authorization names exactly the files shown |
| evidence | the evidence ids the owner saw |
| granted_by, granted_at | the owner session |
| expires_at | default `granted_at + 2 h`; the owner may choose 10 min to 8 h at the tap (D5) |
| state | `granted` · `used` · `expired` · `invalidated` · `revoked` |
| reason | for `invalidated` and `revoked` |
| used_merge_sha | the merge commit, set by the executor |
| idempotency | `scope`, `key`, `payload_hash` (§3.8) |

**What a tap is.** The tap **is the owner's merge instruction** for that PR and that SHA. It is labelled "Merge #N at
<sha7>", not "Authorize". On `/missions` the owner sees the PR's checks, QA evidence and, for a protected diff, the
list of protected files, then taps; the tap is a WebAuthn assertion with user verification (§2.2). Pi Hub re-reads the
PR from GitHub and refuses if the head differs from what was shown, if the PR is closed, a draft or has auto-merge
enabled, or if its base isn't the repository's protected branch. A `pr:N` claim that changed hands since the page
loaded shows a warning and never refuses (§5.3). The executor then merges "when ready", within `expires_at` (§5.5).
Only the owner's tap triggers a merge; a session's source key can request one and nothing more. That keeps the rule
that a merge happens only on the owner's word for that PR.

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
- PR closed: `invalidated` (`pr_closed`). A reopened PR needs a new tap and a new row. The tap row's `granted_by` carries the assertion's credential id.
- Base changed: `invalidated` (`base_changed`).
- Policy or effective rules changed: `invalidated` (`policy_changed`, `settings_drift`).
- `expires_at` passes: `expired`.
- The owner revokes: `revoked`.

These are applied when Pi Hub sees them (a one-minute sweep reading the open authorizations' PRs) and **again,
authoritatively, by the executor at the moment of use** (§5.5). The sweep is a courtesy; use-time checking is the
control.

### 5.3 The gate: one list, shared

`GET /authorizations/{id}/check` and the executor run the same function. A merge is allowed only if **all** hold, read
fresh from GitHub in the same call:

1. A row exists for this `repo_id` and PR number, **and the stored WebAuthn credential id and assertion verify**: the
   assertion over the challenge (repo id, PR, base ref, head SHA, scope, `diff_digest`, `policy_version`, merge method,
   nonce, expiry) verifies against the credential's registered
   public key (read from a root-owned file the owner's admin route writes, not from the database), and its hash equals
   the hash in the `authorization.granted` event. A row whose state says `granted` but whose assertion doesn't verify
   is refused, so a forged or edited row is not a merge instruction. **The signer takes `base_ref`, `scope`,
   `diff_digest`, `policy_version` and the merge method from the verified `clientDataJSON` challenge, never from the
   ledger row**; the row is only an index, so editing any of those fields in the row changes nothing the signer acts on.
2. Its state is `granted`, and the PR is open and not a draft, with auto-merge off.
3. The PR's base ref equals `base_ref` and is a protected branch.
4. The PR head equals `head_sha`.
5. `now < expires_at`, where `now` is the later of the Pi's clock and the `Date` header of the GitHub response just
   read (a clock that runs behind can't extend an authorization). If GitHub is down there is no `Date` header: the Pi's
   clock is used, and the gate fails closed anyway because nothing else in the list can be read.
6. `policy_version` equals the current computation (§5.2).
7. Every required check for this repo (§5.6 policy) is a check run on `head_sha` with the pinned `app_id`, from a
   workflow run whose event is `pull_request`, and its conclusion is exactly `success`. `skipped`, `neutral`, a missing
   run, or a status posted by another identity counts as missing. (GitHub treats a skipped job as passing for a
   required check; the gate does not.)
8. The diff's changed paths, read from GitHub, equal `diff_digest`; any protected path needs `scope` to name its class
   (§5.6). A diff GitHub truncates (more files than the API returns) fails this check: unverifiable is refused.
9. Freshness holds (§5.7), under the per-repo, per-base lock that this call has held since step 1.

**Claims are not an input to checks 1 to 9.** The first draft's tenth check (no take-over since the grant) is removed. With the tap
as the merge instruction (§5.2) and the executor as the only merger (§5.5), no session can merge, so a superseded
worker has nothing to do at this gate. A claim taken over since the page loaded shows a **warning** at the tap and is
never a refusal. Keeping claims out of the gate means the claims feature can be late, wrong or down without affecting
any merge.

10. **Ownership can only refuse (§3.10 O4):** no commit from the verified take-over head to `head_sha` is marked
    "pushed by a superseded session", unless `scope` carries `+ack:superseded_push`. Missing ownership data passes.

Any other outcome is a named refusal (`head_moved`, `expired`, `policy_changed`, `protected_path`, `not_fresh`, ...),
recorded as `authorization.refused_at_merge`.

**Testable:** each of the ten has a fixture that flips only that input and expects only that refusal (§9).

### 5.4 Expiry, revocation and the armed window

Correction 1, and the design review's second blocker. Default expiry is **two hours** (D5, decided).

Because the tap is the merge instruction (§5.2), the executor performs the merge when the gate passes, within
`expires_at` ("merge when ready"). Sessions never merge. What remains is stopping **anyone else** merging in the
meantime, and stopping any leftover permission being used after expiry or revocation.

**Three ways to hold the merge capability:**

| | Mechanism | What can linger |
|---|---|---|
| **A** | The first draft: Pi Hub posts a commit status `owner-authorized` = `success` at the tap; a sweep posts `failure` at expiry | a `success` on the SHA until the sweep runs. GitHub can't expire it. It is per SHA, so it covers every PR with that head. **Never a control**; in C2a it is a dry-run display that nothing requires |
| **B** | **Armed check run.** The required check `owner-authorized`, pinned to the **signer's** `app_id` (never the reporter's), is a **Checks API check run** that only the App can create (only a GitHub App can; no 140-character limit, so the summary carries the authorization id, PR and expiry). It is absent until the executor arms it with conclusion `success` inside the merge call, then sets `failure` | the armed run, if the executor dies between arming and disarming (see the table) |
| **C** | **The App is the only bypass actor; nothing is armed.** The ruleset on the protected branch requires a pull request (zero approvals), requires the pinned `owner-authorized` check that **nobody ever posts**, forbids force pushes and deletions, and lists **only Pi Hub's App** as a bypass actor. The owner's role and the session identity are not on the list. The executor merges as the bypass actor, at the exact SHA, after the gate | nothing: no status or check run is ever green, so there is no window to remove |

**Recommendation: C, with B as the fallback if spike S3 shows an App can't be a bypass actor on a user-owned
repository.** A is never a control. C removes the armed window entirely, because the capability to merge is held by
the App's identity and the gate in code, not by a bit on GitHub that can outlive the process. The price: in C the
executor's code is the whole control (the App can merge any PR without any check passing). That is why §5.6 protects
that code and C2 waits for D4. B's App can only merge what has a green check, but it can post that check itself, so
the executor's code is the control there too.

**Bypass actors may not be visible.** The rulesets API might not show `bypass_actors` without Administration. S5 tests
it. If it doesn't, a **daily canary** takes its place: a canary token holding exactly the session token's
permissions (kept on the Pi, not on the Mac) tries to merge a throwaway PR and to push directly to a scratch branch
covered by the same ruleset (the ruleset's target patterns include the canary branch pattern, and a test asserts
it). The canary token lives where the Pi Hub web service can't read it (the signer's or a third unix user's
directory). Both must be refused; a success raises a Needs-you item at once.

**The required name is never posted under C.** The two Apps never create a check run or status named
`owner-authorized` in a C build. A test spies on the GitHub client in every gate, executor and sweep path and fails if
that name appears (§9).

**Direct pushes.** Under both B and C, the ruleset **requires a pull request** with zero approvals, so a push of any
SHA, including a fast-forward of one that already has green checks, is refused. No bypass exists for the session
identity. (S4 tests exactly that push.)

**Failure windows**, with the polling and retry policy in the rows that need it:

| Situation | A: status | B: armed check run | C: bypass actor |
|---|---|---|---|
| Expiry passes, Pi Hub and GitHub healthy | up to 1 min until the sweep posts `failure`; a merge in that minute lands | nothing is armed after the grant; GitHub refuses a session's merge; the executor refuses `expired` | the executor refuses `expired`; GitHub refuses a session |
| Pi Hub down at expiry | the `success` stays: **any session can merge** until Pi Hub is back. Unbounded | usually nothing is armed, so nothing merges. **Exception: Pi Hub died between arming and disarming** (kill -9, power loss, reboot: the `finally` does not run). Then the `success` stays on `head_sha` for the whole outage, and any session can merge **that PR, and any other PR with the same head**, even after `expires_at` | nothing merges: no merge capability exists while Pi Hub is down |
| GitHub API down when a disarm or sweep would run | can't post `failure`; same window | can't disarm; same exception | nothing to disarm |
| Executor crash after arming | n/a | on start it lists every `owner-authorized` check run it created that is `success` with no in-flight operation and sets each `failure`. Until it starts, the exception above holds | n/a |
| A second PR with the same head SHA | passes: statuses are per SHA | passes **while armed** (seconds). The executor refuses to arm while another open PR has the same head; a PR opened in the window is the residual | no check ever passes; refused |
| Direct push of the same SHA to `main` | allowed if the commit already has the status and protection doesn't require a PR | refused: a pull request is required, no session bypass (S4) | refused, same |
| Owner revokes while GitHub is down | the row is `revoked` (Pi Hub is authoritative); the status stays `success` | the row is `revoked`; nothing is armed | the row is `revoked` |
| Owner revokes while Pi Hub is down | impossible from the page; close the PR or push a commit | impossible and unnecessary: nothing can merge without Pi Hub | the same |
| Pi's clock wrong | sweep early or late | check 5 uses the later clock | the same |
| **Mergeability lag after arming** | n/a | A35 §21.2 measured about 10 s for GitHub's mergeability to update after a status. The executor polls the PR's `mergeable_state` every 2 s for up to 30 s before it calls the merge API | no arming, so no lag; the poll is skipped |
| **Merge API errors** | n/a | `405` (not mergeable yet): retry after 2, 4 and 8 s, re-running checks 2, 4, 5 and 6 each time. `409` (head moved): no retry; the row is `invalidated` (`head_moved`). `5xx` or a timeout: up to 3 retries with the same idempotency key. After the last failure the executor disarms and leaves the row `granted`; it retries once a minute until `expires_at` and raises a Needs-you item | the same retry policy; no disarm step |
| A merge landed after `expires_at` | the daily sweep finds a merge whose `authorization.used` is later than `expires_at`, or no `authorization.used` at all, and raises Needs-you | the same sweep; expected never to fire |

**The residual window, stated honestly.**
- **C:** none from arming. What remains is the App key and the executor's code (§7.1, §5.6), and the owner's override
  (§6.4).
- **B:** one SHA, armed for seconds, becomes a standing permission if the process is killed in that window and stays
  down. After restart it is closed by the startup disarm; before it, any session can merge that head. It cannot be
  removed in B: a check run has no time limit and GitHub offers no way to make one expire. The daily sweep is the
  detection, not the prevention.
- **Can the window be removed entirely?** Only by C, which holds no GitHub-side permission at all.

**Revocation** is a row change in every design. In C and B it needs no call to GitHub, because nothing green exists to
undo. Revocation is honoured at use by check 2.

### 5.5 A trusted merge executor

Correction 2. An executor is a worker in Pi Hub that performs the merge with the App's identity after running the gate
in §5.3. **It is a second small process, not part of the Pi Hub web service**, shipped in the same release: the
signer (below). It is not a new product, store or dashboard; the wording "not a service" in the first draft is
withdrawn.

**The signer is its own unix user and process.** The App key is a master key for four repositories, so the Pi Hub
web service must not hold it. A user `pi-hub-merge` runs the signer; the key file is mode 0400, owned by that user,
unreadable by the Pi Hub service user. The signer listens on a local unix socket (group-writable by the Pi Hub
service only) and accepts exactly `{repo, pr, sha}`; any other field or shape is refused. For each request it
**itself** opens the ledger read-only, finds the one `granted` row for that repo, PR and SHA, re-verifies the
assertion (check 1), runs checks 2 to 9 against GitHub, and only then signs the merge call. A compromised Pi Hub web
service can therefore ask for a merge, and the signer merges only what has a verifying owner assertion and passes the
gate. The same split applies to a second App, the **reporter**, that posts display statuses and `release-verified`.

**What it does.** When the owner taps "Merge #N at <sha7>" (§5.2) the row is `granted`, and the executor runs
until it merges or the row ends:
1. Takes the **per-repo, per-base-branch lock** and the idempotency key `merge:<pr>:<head_sha>` (§3.8). The lock is
   held from the gate through the merge response and the post-merge verification, with a 120-second lease so a dead
   holder frees it. A second merge to the same base waits, up to 60 s, then runs its own gate against the new base.
2. Runs the gate (§5.3). A refusal that can clear without a head move (required checks still pending, mergeability
   not yet updated) leaves the row `granted` and is retried each minute until `expires_at`. A refusal that can't
   (`head_moved`, `policy_changed`, `settings_drift`, `expired`) ends the row. **`not_fresh` is one of those:** the
   tested base is fixed by the run, and `main` only moves forward, so it cannot clear without the PR's head moving
   (an update), which ends the row anyway. The row ends `invalidated` (`not_fresh`) and the owner taps again after the
   update (§5.7).
3. Design C: merges as the bypass actor. Design B: arms the check run, polls `mergeable_state` (§5.4), merges.
   **C and B are a build flag** (`EXECUTOR_DESIGN`), set at release time, never a runtime switch; changing it is a
   PR in class `authz`.
4. Merges with `PUT /repos/{repo}/pulls/{n}/merge`, `sha=<head_sha>` and the repository's merge method (squash for the
   repos whose release gates read `(#N)` subjects). GitHub refuses the call if the head moved, which closes the gap
   between steps 2 and 4 for the head. Retry policy: §5.4.
5. Verifies that the PR is merged at that head, records `authorization.used` with the merge commit and the verified
   inputs, marks the row `used`, and releases the lock. (B: disarms first, in a `finally`.)
6. On a GitHub error after the merge call, it re-reads the PR: merged means record it; not merged means retry as in
   §5.4.

**Who may trigger it.** Only the owner session, by a WebAuthn assertion with user verification (§2.2), through the tap.
A session's source key can **request** a merge (`POST /merge-requests`): that creates a Needs-you item naming the
session, PR and SHA, and nothing else. This keeps the owner's rule that a merge happens only on the owner's word for
that PR (§5.2).

**Comparison with status-gating alone (design A):**

| Property | Status-gating alone (A) | Executor (C, or B) |
|---|---|---|
| Expiry enforced | by a sweep; a stale `success` is usable while Pi Hub is down (§5.4) | at use; in C no GitHub-side permission exists to go stale |
| Binding to PR, base, policy | none: GitHub sees repo and SHA | checks 1-4, 6 at use |
| Protected paths, freshness | can't be checked by GitHub | checks 8 and 9 at use, under a lock |
| Who may trigger a merge | any token that can merge, once the status is `success` | only the owner's verified tap; sessions can only request |
| Session token | can merge natively while `success` lingers | can't merge: no check is green and it isn't a bypass actor |
| Availability | a merge still works when Pi Hub is down while the status lasts | no merge when Pi Hub is down; recovery is §6.4 |
| Credentials | App with Commit statuses: write | App with Pull requests: write and **Contents: write** (merging needs it), and Checks: write for B |
| Complexity | one status, one sweep | the gate function, a lock, error recovery, a route |
| Audit | `authorization.used` inferred from merge evidence | `authorization.used` written by the actor |

**Cost:** every merge in four repos depends on Pi Hub and its Pi being up. §6.4 gives the override and the way to fix
an executor bug while merges need the executor.

**Recommendation: build the executor (C, fallback B), in stages, and ship A as a display only.**
1. **C2a, shadow.** The executor runs the gate on every PR the owner taps and records the verdict; it does not merge.
   Protection doesn't yet require `owner-authorized`. The display posted here is a status named
   **`owner-merge-instruction`**, never the required name, posted by the reporter App: a **display and a dry run, not a
   control**: nothing requires it and a session can still merge natively.
2. **C2b, enforce on appliance-ui and print-lab.** The ruleset takes effect (design C, or B). Merges go through the
   executor; the owner's web override remains.
3. **C2c, pi-hub, then LocalAI.** LocalAI's `npm run ship` replaces its merge call with a merge request and waits for
   the owner's tap, then moves `release` as before. `release` is protected the same way, so a session can't push it.
   What C2c's gate is **without trusted CI** is §5.8.

**Merge queue.** GitHub's merge queue is the native version of the freshness step (§5.7). To the best of my knowledge
it isn't offered for repositories owned by a personal account; that is **unverified** (S7).

### 5.6 Protecting the enforcement from the sessions it governs

Correction 4. An agent must not change its own rules. The protected set, `enforcement.protected` in the policy source,
is matched against **a PR's changed paths**, read from GitHub (renames count under both names; deletes, mode changes
and symlinks count; case is compared as written):

| Class | Paths (all four repos unless named) |
|---|---|
| `workflows` | `.github/**` (workflows, local actions, CODEOWNERS, dependabot, funding) |
| `deploy` | pi-hub `deploy/**`; LocalAI `deploy/**`, `scripts/local-ci*.mjs`, `scripts/ship*`, `.githooks/**`; print-lab release scripts |
| `gates` | **computed**, below |
| `policy` | pi-hub `hub/missions/policy.json`, `deploy/validation/**` |
| `authz` | pi-hub `hub/missions/**` authorization, executor, claims and projection code, and their tests |

**The `gates` class is computed from what the workflows execute, not from a fixed list.** At each merge the executor
reads the base branch's workflow files and builds the set:
- every local action a workflow uses (`uses: ./...`) and every path a `run:` step names (scripts, test runners);
- the test configuration of each tool the workflows run: `conftest.py`, `pytest.ini`, `pyproject.toml`'s test tables,
  jest or vitest config, `tests/helpers/**`, `tests/fixtures/**`;
- **`package.json`'s `scripts` key** (compared old against new: a change to `scripts` is class `gates`; other keys
  are not);
- pi-hub `tests/gates.sh` and `tests/helpers/gates_plan.mjs`.

A `run:` step the executor can't resolve to files (`make x`, a shell function) widens the set to the directory it
runs in. This is a heuristic; its limits are stated under the residual risks. The C0 audit (below) writes the first
version of each repo's static floor.

**Four layers, in order of strength:**

1. **The executor refuses a protected diff without a scoped authorization** (check 8). The tap for such a PR names the
   classes, lists the changed protected files and their diff stat, uses a shorter default expiry (30 min), and is
   granted only by the owner's verified tap (§2.2). The row's `scope` and `diff_digest` bind it to exactly those
   files; one more file voids it. This is mechanical.
2. **Required-check workflows trigger only on `pull_request` and `push` to the protected branch.** The C0 audit lists
   every existing workflow's use of `pull_request_target`, `workflow_run`, `repository_dispatch`,
   `workflow_dispatch`, `if:` conditions on labels, actors or paths, and `paths-ignore`, and removes those from any
   workflow that produces a required check. `repository_dispatch` needs only Contents: write, which sessions hold; a
   skipped job counts as passing for GitHub (check 7 refuses it).
3. **A session credential without the Workflows permission** may stop pushes to `.github/workflows/**` (GitHub's
   documented behaviour). It is **not assumed** to cover `.github/actions/**`, reusable workflows, or the scripts and
   configs a workflow runs; spike S1 measures each. Layer 1 covers what S1 shows layer 3 doesn't.
4. **CODEOWNERS plus required owner review**, which works only if sessions have their own identity (§2.2, Q1).

**Where the policy comes from.** The executor reads `enforcement` from the **deployed** Pi Hub release, not from the PR
under test and not from `main`'s future state. A PR that changes the policy is in class `policy`, so it needs a scoped
authorization, and it takes effect only when merged and deployed. If `main`'s policy differs from the deployed one, a
Needs-you item says so ("policy drift") and `policy_version` tracks the deployed one.

**The enforcement code on the Pi.** The executor and gate run as code in the deployed release. Until D4, a session
holding the Pi key can edit that code in place, so **C2 does not start before D4's root-owned release path** (§6.2).

**Residual risks, stated:**
- A PR that weakens an ordinary test or adds a skip is not a protected path. The release evidence's skipped-module
  count (policy v3) and the test-count line in the evidence shown at the tap are the defence, and the owner reads
  them. That reading is not mechanical (§2.2).
- The `gates` computation is a heuristic: a script reached through an unresolvable `run:` can be missed, which the
  widening to a directory reduces and doesn't remove.
- Required checks and the policy are only as strong as the workflow that produces them.
- GitHub repository settings (rulesets, secrets, Actions permissions) are changed only with the owner's admin
  credential, which is a boundary only after X1 and X2 (§2.2).

### 5.7 Branch freshness, or an equivalent integration test

Correction 5, and the design review's third blocker. The risk: PR A and PR B each pass against yesterday's `main`, both
merge, and `main` is red because they interact. GitHub's `strict` ("require branches to be up to date") closes it by
forcing a re-run after every merge.

**`tested_base_sha`, defined.** It never comes from text the test controls (an annotation, a summary, a log line,
an output), and the workflow is never given `checks: write` or `statuses: write`; the CI jobs run with `contents: read`
only. The executor **computes** it from facts GitHub and its own ledger hold:
- the pinned workflow run for `head_sha`: its `head_sha`, `run_started_at` and `event` (`pull_request`);
- the run's `pull_requests[].base.sha`, the base tip GitHub recorded when it built the merge ref for that run;
- the merge commit that run tested, found by its parents (`head_sha` and that base);
- cross-check: that base tip equals the tip of `main` after the last merge the executor itself recorded before
  `run_started_at`. The executor is the only merger (C), so its ledger is the history of the base; an override merge
  leaves a gap that the sweep records, and a gap makes the value `null`.
If the two disagree or the run has no such data, `tested_base_sha` is `null`. For a repo with `evidence: pre_merge`,
`null` is refused (`no_tested_base`); for `post_merge` it is the case described below. Whether `pull_requests[].base.sha`
is always the first parent of the merge commit the run built is **spike S9**.

**Concurrency.** The per-repo, per-base-branch lock (§5.5) is held from the gate's first read through the merge
response. Two merges to `main` therefore never run their gates against the same base at the same moment: the second
reads a base that already includes the first. Without the lock, both would pass check 9 against the old tip.

**Options:**

| Option | Cost in these repos | Verdict |
|---|---|---|
| `strict` on | Every merge makes every other open PR out of date. Merges per 14 days: pi-hub 153, LocalAI 107, appliance-ui 47, print-lab 33. LocalAI's `local-ci` takes about 15 minutes and pi-hub's Pi gate about 400 s, both after the merge, so strict would serialize merges behind a re-run each | no for pi-hub and LocalAI; **yes for appliance-ui** (below) |
| GitHub merge queue | Tests the merge result; built for this | unverified for user-owned repos (S7) |
| **Executor freshness rule** | A gate check; no re-run unless the rule trips | **recommended** for print-lab, pi-hub, LocalAI |
| Post-merge verification only | `main` can be red for the length of a run | what pi-hub has today; kept as a backstop |

**The executor's rule (check 9).**
1. Base tip equals `tested_base_sha`: allowed.
2. Base moved, none of the PR's changed paths is touched by the commits between `tested_base_sha` and the base tip,
   and none is in a contract those commits touched (§3.1): allowed. The result is "integrated" once `main`'s
   post-merge check finishes.
3. Otherwise: refused `not_fresh`. The PR is updated by merging `main` into it (never a rebase), the checks re-run,
   and the owner taps again at the new head; the tap shows the diff since the previous one. The row ends at the head
   move (§5.5 step 2); `not_fresh` is not retried.

A path-disjoint rule is not a proof that two changes don't interact (a rename plus a new caller, a shared fixture).
It is an inexpensive approximation with backstops.

**Per repository:**

| Repo | Setting | Reason |
|---|---|---|
| appliance-ui | **GitHub `strict` on**, and check 9 requires base tip equals `tested_base_sha` | Every PR touches `dist/`, `tokens.json`, `package.json` and `CHANGELOG.md`, so a path-disjoint rule would trip on every pair and prove nothing. The kit is the source for four apps, so a bad merge spreads. Cost: 47 merges in 14 days is about 3.4 a day; with k PRs open, each merge costs k CI re-runs after an update-branch. The CI's median run time is **unmeasured**; C0 measures it, and the criterion for leaving strict is below. Rejected: an executor-run candidate build, which would execute a PR's code and rebuild committed `dist/` on the Pi |
| print-lab | path-disjoint rule; the owner may turn `strict` on | 33 merges in 14 days; no hot files known |
| pi-hub | path-disjoint rule | the Pi's release gate tests the merge result and rolls back (baseline §10) |
| LocalAI | path-disjoint rule | ship re-tests when `main` moved since the run (`shipNextStep`), as today |

**appliance-ui under strict: the queue rule.** Only one PR per repository is up to date at a time, so the owner taps
**only the PR that is up to date and green**, and the page shows an ordered **"next in line"** list: the PR that is
green and current is first and tappable; the others show "waiting: <N> ahead" with the tap disabled. After a merge
the next PR in line is updated (merge `main` into it, by the session, or "Update branch" on the page), its checks
re-run, and it becomes tappable. The order is by the time each PR first became green.

**Kit releases under strict.** A PR that raises `version` in `tokens.json` and `package.json` and adds a `CHANGELOG.md`
entry is a kit release. Only **one kit release may be in flight at a time**: a second one shows "waits for the release
in flight" and its tap is disabled. After an update, a session working on a waiting PR must regenerate `dist/`,
renumber its `version` and its changelog entry above whatever merged, and re-run `npm test`.

**Leaving strict (criterion, measured in C0).** C0 records the median and 90th-percentile CI duration and the number
of days in 14 on which two or more PRs waited. appliance-ui **leaves strict** for the path-disjoint rule, with the
regenerated files (`dist/**`, the `version` field of `tokens.json` and `package.json`, `CHANGELOG.md`,
`docs/contrast.md`) excluded from the overlap test and the push-to-`main` check as backstop, if the median CI
duration is over **10 minutes**, or if two or more PRs waited on at least **3 of the 14 days**. The owner confirms
the switch; it is a policy change (class `policy`).

Kit syncs into consumers touch the vendored folders (`hub/static/ui`, `app/public/ui`, `assets/ui`, `tools/ui`). Two
sync PRs overlap there, and the rule refuses the second: a second sync must be regenerated from the new kit, which is
correct.

**No pre-merge evidence (pi-hub until T1, LocalAI until T1).** There is no pinned check run to read, so
`tested_base_sha` is `null`. For a repo whose policy says `evidence: post_merge`, check 9 accepts `null`, the row
records `pre_merge_evidence: none`, and **the tap says so in words**: "No check ran on this commit before merging. The
Pi's release gate runs after the merge and rolls back a failing release; `main` may be red until then." Once T1 flips
the policy to `pre_merge`, a `null` base fails check 7 anyway.

**Backstops:**
- **pi-hub:** the Pi's release gate tests the exact merge result and rolls back on failure (baseline §10), and a red
  after a deploy raises a Needs-you item.
- **LocalAI:** ship re-tests when `main` moved since the run, as today; the executor rule adds a second net before the
  merge.
- **appliance-ui, print-lab:** their workflows run again on the push to `main`; a red raises a Needs-you item.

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
- **T0 (a spike, C0, S8):** run each repo's hardware-free suites on `ubuntu-latest` from a throwaway branch and record
  which tests need the Pi, the PC or a printer. It's **unverified** that pi-hub's suites run on a hosted runner; the
  Pi gate stays authoritative for Pi-bound ones (`deploy/validation/policy.json` already names them).
- **T1:** add `ci.yml` to pi-hub and LocalAI running the portable suites, with `permissions: contents: read`, no
  secrets, triggers limited as in §5.6 layer 2, and the repository's fork-PR approval setting on. `tested_base_sha`
  is computed by the executor (§5.7), not written by the workflow. The job names go into `enforcement.required_checks` pinned to 15368. **T1 reverses the owner's standing
  rule that GitHub Actions doesn't run for LocalAI** (and the local-CI-only gate it relies on). It is a rule change
  that needs the owner's yes (D13), separate from merging this PR.
- **T2:** the Pi's release posts an App-pinned `release-verified` check run on the merge commit. It's evidence and the
  executor reads it: while the last merge's `release-verified` is `failure`, the executor shows a warning on the next
  tap. It isn't a hard block (a fix for a red release has to be mergeable).
- **Mac-signed evidence** (R3) remains what it is: a speed gain for the Pi's tests, trusted because the Pi verifies a
  signature, not because the Mac is safe (§2.2).

**If T0 fails, or the owner says no to T1.** The gate for pi-hub and LocalAI in C2c is then **the owner's verified tap
plus the Pi-side (pi-hub) or PC-side (LocalAI) post-merge evidence**, with `evidence: post_merge` in policy (§5.7).
- *What it protects:* that no one but the owner decides a merge; that the merged commit is the one the owner saw; that
  expiry, revocation, base and policy bind; that workflow, deploy, gate, policy and authorization changes need a scoped
  tap; and that nothing reaches the Pi or the PC's `release` unless it is on `main`.
- *What it doesn't protect:* a bad but authorized change can reach `main` before anything tests it. pi-hub's release
  gate then catches it before it runs (and rolls back); LocalAI's candidate test on the PC catches it before `release`
  is deployed. Until then `main` may be red, and the tap says so (§5.7).
- Two PRs that interact can both merge on a disjoint-path pass and be found only after the merge.

## 6. Enforcement points and failure behaviour

### 6.1 Where policy is enforced

| Operation | Enforced by | Checks | Kind today | If it can't check |
|---|---|---|---|---|
| Merge to a protected branch | GitHub (the ruleset) and the executor (§5.5) | the gate (§5.3); the ruleset's required PR | boundary once X1, X2 (§2.2), D6 and C2b ship; before that, convenience | §6.3 |
| Merge tap | Pi Hub | the verified WebAuthn assertion; PR head equals the SHA shown | convenience until X4 passes | no button: fail closed |
| Pi release (`git push pi`), **authorization stage** | the Pi's pre-receive | the pushed commit is an ancestor of, or equal to, GitHub's `main` (§6.2); the ref is `main` | **convenience** until D4; a boundary after | §6.3 |
| Pi release, **coordination stage** (C3b) | the same hook, a separate module | claim (`-o claim=<id>`) | convenience | §6.3 |
| LocalAI ship | `scripts/local-ci.mjs`; the executor for the merge | the merge request and the owner's tap; the claim check (C3b) is coordination only | convenience for the claim; boundary for the merge | §6.3 |
| Claim take-over | Pi Hub | §3.5 | convenience (a mistake guard) | §6.3 |
| Policy change | executor, class `policy` | scoped authorization | boundary | §6.3 |

**What the Pi claim check is.** `-o claim=` is supplied by the pusher, and any Mac session can read the current fence.
So it stops a **stale or confused** worker, not a malicious one, and **no security gate depends on it**: it is a
separate module of the hook that can be disabled, late or wrong without changing what the authorization stage allows.
It stays on the enforcement path only because the owner decided D3 (refuse unclaimed or superseded pushes). Whether it
should stay a refusal or become a recorded warning is Q4.

The authorization stage is the one that is a boundary after D4. The subject regex in the hook today is a speed bump a
hand-written subject passes; it is replaced, not extended.

### 6.2 The Pi's hooks and deploy identity (D4, approved in direction)

Today the hooks in `/srv/pi-hub.git/hooks` are owned by the deploying user, who is in the `sudo` group, so a session
holding the Pi key can edit the hook or run the release script as root. The design:

- **Root-owned hooks.** `pre-receive` and `post-receive` are root-owned, mode 0755, in a directory only root can
  write. The repository's `config` is root-owned; hooks are located by an absolute `core.hooksPath` in the system
  gitconfig.
- **A deploy identity.** A user `pi-deploy` with no password, no sudo and no shell. Its authorized key (the Mac's push
  key) has `command="git-receive-pack /srv/pi-hub.git"` and `no-pty,no-port-forwarding,no-agent-forwarding`.
- **No sudo for the release.** `post-receive` writes the pushed SHA and push options into a spool directory that
  `pi-deploy` can write and root reads, and a `pi-hub-release.path` systemd unit starts the root release service. The
  service re-reads `refs/heads/main`, treats the spool as untrusted text, and **re-runs the authorization and
  emergency checks itself**. If a sudoers entry proves necessary it is one fixed script with no arguments. (The path
  unit is **unverified** on this Pi: spike S12.)
- **The authorization check is ancestry, not a tip comparison.** `git ls-remote` returns only the current tip, so it
  would refuse a rollback to an earlier `main` commit, which the release process needs. The hook instead asks GitHub's
  public compare endpoint (`compare/main...<sha>`, no credentials) and accepts a status of `identical` (the pushed
  commit is the tip) or `behind` (it is an ancestor of `main`). A commit GitHub doesn't know (404), one `ahead` or
  `diverged`, or an unreachable GitHub is **authorization unavailable or refused**: FC (§6.3). Results are cached for
  10 minutes per SHA; the unauthenticated rate limit (60 an hour per address) covers pushes at this repo's rate.
  (The status values and the rate are **spike S11**.)
- **Which refs the Pi accepts.** `refs/heads/main` through the check above. `refs/evidence/*` (release validation
  evidence, R3) is accepted as untrusted data, as today. Every other branch, every tag, and every deletion is refused.
- **Reading Pi Hub from the hook** (coordination stage, C3b). The hook calls `claims/check` on `127.0.0.1` with an
  enforcer key that `pi-deploy` can read and the Mac can't (the identity has no shell). If the service is down it
  tries a read-only open of the database file the group can read; whether SQLite opens it read-only beside the
  running writer is **unverified** (S12). It answers `unavailable` only when both fail.
- **The emergency file** (§6.4) is in a root-owned directory the hook can read and only root can create.
- **The owner's Pi admin route after D4.** The Mac's passphraseless session key is retired, so the owner needs a way
  in that a session can't use and that can't lock the owner out:
  1. A dedicated `owner-admin` account whose `authorized_keys` holds only a FIDO2 `ed25519-sk` key with
     `verify-required`, on a security key or a second device that is not logged in on the Mac; its sudo needs the same
     key.
  2. A second such key on a second authenticator, kept off-site.
  3. A console fallback: a monitor and keyboard on the Pi with the account's local password, and the documented SD
     card recovery.
  Order (a C3a acceptance test, X3): add and test the new route from the second device; test the console fallback;
  only then retire the session key. If the new route fails the test, the old key stays and the row stays
  convenience.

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
| **Merge** (the owner's tap, executed by Pi Hub) | **FC.** The executor is in Pi Hub, and no session can merge natively (§5.4, design C). CR: the owner's GitHub override (§6.4) | **FC** | **FC** if the Pi can't reach GitHub | **OK.** The owner taps from a phone; a session can only request |
| **Deploy pi-hub** (`git push pi main`) | The authorization stage (ancestry on GitHub) doesn't need Pi Hub. From C3b the claim stage asks locally; if unanswerable: **CR**, only with `-o recover=<reason>` | Authorization unavailable: **FC**. The hook can't prove the commit is an ancestor of `main`. CR is the owner's emergency file (§6.4) | Pi to internet cut: as GitHub down. Mac to Pi cut: no push is possible | no push is possible; the Pi keeps its release |
| **Ship LocalAI** (`npm run ship`) | **FC** for the merge (the executor is in Pi Hub); LocalAI keeps running its current `release` and its Assistant path is unchanged. Baseline change (§6.5). From C3b the claim stage is coordination only: **CR** with `--recover=<reason>` | **FC** (merge and `release` push) | **FC**. The PC keeps running its current `release` | no ship is possible; the PC keeps its release |
| **print-lab release** (merge to `main`, then the Mac updates) | merge **FC** (as Merge); the `release:print-lab` record is queued and retried, never blocking (baseline §10 kept) | merge **FC** | merge **FC** | **OK** for the merge; the Mac-side update waits |
| **Claim take-over** | **FC.** Claims live in Pi Hub. Work continues advisory | session: **FC**, it can't verify (§3.5). Owner: **CR** with a reason (`unverified: true`) | like Pi Hub down | **OK** (a dead session's claim goes `stale` and is taken over later) |
| **Authorization grant** (the tap) | **FC.** No page | **FC.** Pi Hub can't re-read the head | **FC** | **OK** from a phone |
| **Authorization revoke** | no page; in designs B and C nothing can merge without Pi Hub, and the row expires by the clock. When Pi Hub returns the sweep applies it | recorded in Pi Hub; nothing green exists to un-post in B or C (A also posts `failure` later) | like Pi Hub down | **OK** |
| **Authorization expiry** | enforced at use (§5.3 check 5); in design C no GitHub-side permission exists to go stale | enforced at use; the Pi's clock is used and everything else fails closed | enforced at use | **OK** |
| **Override** (GitHub rule turned off by the owner; Pi emergency file) | the GitHub override works; the Pi file works (root on the Pi, no Pi Hub) | the Pi file works; there is nothing to override on GitHub | GitHub override needs the internet; the Pi file needs a route to the Pi | the owner needs a shell on the Pi or a browser: **CR** from another device |
| **Policy change** (class `policy`, `authz`, `workflows`, `deploy`, `gates`) | **FC.** Needs a scoped authorization, then a deploy | **FC** | **FC** | **OK** (owner, phone) |
| **Protection or settings change** (owner, GitHub UI) | **OK.** It's GitHub-only. The next gate sees a new `policy_version` and refuses old authorizations: fail closed by construction | the owner can't change it | **FC** | **OK** |
| **Credential use** (App signs; deploy key; session token; owner admin credential) | the App can't sign (the key is on the Pi): **FC** | **FC** | **FC** | the owner's credential use is recorded by GitHub's own log; the sweep compares it with `authorization.used` and `override.used` |

**Reading the table with baseline §10.** Pi Hub's *service* being down no longer blocks a Pi release when its claims
and database can be read, and a release still isn't *blocked by Pi Hub* in the sense §10 means (the deploy keeps
working and keeps its record). What changes is in §6.5.

### 6.4 Emergency override and controlled recovery

There is one path per system, each recorded and each reconciled after:

- **`recover` (coordination unavailable).** `-o recover=<reason>` on a Pi push, `--recover=<reason>` on LocalAI ship
  (C3b). It is honoured **only** when the claim check returned `unavailable`; on any other answer it is ignored and
  the check's answer stands. It writes `recover.used` (queued locally and posted when Pi Hub is back, as release
  records are) and a Needs-you item that lists claims the operation would have violated. It never bypasses the
  authorization stage.
- **Pi, authorization unavailable or an answered refusal the owner overrides.** `-o allow-direct` is honoured only
  when a one-time file exists in the root-owned emergency directory, created by the owner with sudo (the `owner-admin`
  route, §6.2): a nonce, the SHA it names and a 10-minute expiry. The release records `override: emergency` with the
  nonce and consumes it (the root release service records the nonce; the hook refuses a reused one). Until D4, a
  session with the Pi key can create that file too, so before D4 the path is a convenience; the daily sweep is its
  audit.
- **GitHub: the executor is a single point of failure, so the override has a procedure.**
  1. *Open.* The owner, in the web UI with sudo mode (X1), disables the ruleset for **one named repository** (not
     the account), with a stated reason, and **sets a 60-minute timer on the phone**. **Opening it also pauses
     sessions on that repository:** the owner removes the repository from the fine-grained session token's repository
     list (or revokes or rotates the token) at open, and restores it at close. While it is off, no session can push or
     merge there. The window is **60 minutes** (a tunable) and is advisory, not enforced.
  2. *Detected.* Pi Hub reads the effective rules for each protected branch every minute (§5.2, S5). A ruleset that
     isn't in force raises a Needs-you item at once ("Protection off on <repo> since <time>") and records
     `override.used`. Pi Hub has no administration and **can't re-enable it**.
  3. *Re-armed.* The owner re-enables it in the web UI, restores the token, and Pi Hub records `override.ended` and
     recomputes `policy_version`; every authorization granted before the override is refused `policy_changed` and
     needs a new tap.
  4. *Escalation, and what doesn't depend on Pi Hub.* The override is **detective, not preventive**, and Pi Hub is the
     detector and is often the thing that is down. The reminder that doesn't depend on it is the owner's **phone
     timer** from step 1. Optionally (spike S13) a scheduled workflow in each repository, which GitHub runs without
     Pi Hub, reads the public effective rules and opens a plain issue "Protection off since <time>" that notifies the
     owner. **When Pi Hub is down and neither exists, the window is unbounded by the system.**
  5. *Audited.* GitHub's audit log records the settings change. The daily sweep lists every merge made in the window
     and flags any with no matching `authorization.used` and no reason on the override record.
  6. *Fixing an executor bug while merges need the executor.* The owner follows the same procedure to merge the fix PR
     for the executor (reading the diff, which is not mechanical, §2.2), re-enables the ruleset, then deploys: the
     Pi's authorization stage accepts the commit because it is on `main`. If Pi Hub itself is down, the fix is
     still deployable the same way, because the Pi's check needs GitHub, not Pi Hub. **Once the executor works again,
     the fix PR gets a retroactive scoped tap** (`scope: retro:authz`) recorded against the already-merged PR for the
     audit trail, and the override's Needs-you item stays open until it is recorded.
  Whether the ruleset can instead list the owner's role as a bypass actor without making the session token a bypass
  actor is spike S3 and Q2; until then the override is the full disable.
- **LocalAI.** `--unclaimed` is replaced by `--recover=<reason>`. It is recorded on the `release:localai` record.

A session may use `recover`; only the owner can use the emergency file or the GitHub override.

### 6.5 Baseline §10: what changes

A43 changes three things the baseline says, and adds three rows. They are listed so nothing changes by accident:

**Changed:**
1. **"A deploy ... is not blocked by Pi Hub."** True for the *service* being down and for the release record
   (unchanged: the deploy keeps working and retries its record). New: a Pi release needs GitHub to show the pushed
   commit is an ancestor of `main` (else the owner's emergency file), and, from C3b, a readable claim check (else
   `-o recover=<reason>`). A deploy is therefore **no longer unconditionally independent** of GitHub, and (after C3b)
   of Pi Hub's database. The reason: a deploy is the one operation that can replace the enforcement itself, and
   "unavailable" mustn't mean "approved". The owner's `CLAUDE.md` rule that deploys need no confirmation is
   unchanged, but a deploy is now **conditional on GitHub**; that is listed as a rule change at the top.
2. **"Pi Hub down" row, Keeps working.** Add: "Merges to the four repos' protected branches don't work while Pi Hub is
   down. The owner's GitHub override does."
3. **LocalAI's failure-independent path (D2 of the baseline).** LocalAI's Assistant keeps running without Pi Hub, as
   before. **Shipping a LocalAI change does not:** `npm run ship` merges through Pi Hub's executor, so it can't ship
   while Pi Hub is down. The alternatives are the owner's GitHub override, or a ship path that bypasses the executor,
   which would be a second merge route and is rejected. This is declared here as a change, not left implied.

**Added:**

| Failure | What fails | What still works |
|---|---|---|
| Pi Hub's database or service can't answer `claims/check` during a Pi release (from C3b) | the push is refused unless `-o recover=<reason>` is given | the running release; Pi Hub's other pages; the release record is queued |
| GitHub is unreachable from the Pi | a Pi release (ancestry can't be proved) and every merge | the running release. The owner's emergency file and GitHub override are the way through |
| `claims/check` answers `no_claim` or `stale_fence` (from C3b) | the push is refused with the holder named; `recover` is ignored | Pi Hub and the running release |

## 7. Credentials and public exposure

### 7.1 Credentials (D6, approved in direction)

Which credentials a session can reach, and what makes each a boundary, is §2.2. Here is what is granted.

- **Sessions** use a fine-grained token on the four repos with Contents: write, Pull requests: write and Commit
  statuses: write, and **without** Administration and **without** Workflows. They can still post `local-ci` and
  `gates`; they can't satisfy an App-pinned check, create a check run, or bypass the ruleset. The owner's existing
  admin OAuth token is **removed from the Mac** (X1).
- **The owner's admin credential** is used in the browser with GitHub sudo mode and a passkey or security key, and is
  never placed in a session's environment (X1, X2). It is the override (§6.4); GitHub's audit log records its use.
- **Repository settings the owner applies in C0:** a **ruleset** on each protected branch with: require a pull request
  (zero approvals), the pinned required checks, no bypass for the owner's role or the session identity (bypass only the
  App, §5.4 C), no force pushes, no deletions. **Auto-merge off** (a session could
  otherwise arm a merge that fires when a check later turns `success`). Default workflow permissions read-only; Actions
  can't create or approve PRs; secret scanning and push protection on (free on public repos); fork-PR workflows
  require approval. Rulesets are chosen over classic protection because their effective rules are **readable without
  administration** (`GET /repos/{r}/rules/branches/{b}`, S5), which §5.2 uses.
- **Two GitHub Apps, installed on the four repos only, neither with Administration** (the first draft hashed live
  protection settings, which needs Administration: read; granting it would put a read of every repository setting on
  a key in a Pi service, so `policy_version` instead hashes the `enforcement` block and the **public effective rules**
  for the base branch, and a **settings-drift check** compares those rules with `enforcement.expected_rules` every
  minute and on every gate, refusing `settings_drift`; if S5 shows the effective rules aren't enough, the fallback is
  to grant Administration: read, say so here, and revisit).
  - **`pi-hub-merge` (the signer, §5.5):** Pull requests: write and Contents: write (to merge, and to move `release`,
    next bullet). **Checks: write only in a design-B build.** It holds the bypass role. Its key is readable only by
    the signer's unix user.
  - **`pi-hub-report` (the reporter):** Commit statuses: write (the `owner-merge-instruction` display) and Checks:
    write (T2 `release-verified`), and, **from C1**, read-only **Pull requests: read, Contents: read and Metadata** for the ownership
    sweep, ingest verification, take-over reads and the tap re-read (§3.10 O6). **No write on Contents or Pull
    requests.** The Pi Hub service and the Pi's release service use it. It can't merge or push.
  - Neither App posts the name `owner-authorized` in a C build (§5.4).
  Rotation is the owner's action on GitHub plus a file replace on the Pi.
- **How `release` moves under design C (LocalAI).** Chosen: **the signer fast-forwards `release` as the bypass actor**,
  when the owner's tap row has `scope` `merge+release`, the commit is the signer's own merge result, and, once T1
  exists, the pinned push-to-`main` check is `success` on it (without T1 the PC's candidate test remains the
  deploy-side gate, §5.8). A ruleset on `release` allows updates by the App only and forbids force pushes and
  deletions. The alternative, a posted `release-approved` check that the session then pushes against, would add a
  second check namespace for sessions to try to forge, and a session would still do the push; the signer needs
  Contents: write to merge anyway, so this adds no permission. `npm run ship` sends the request and waits.
- **Open (Q1):** a separate identity for sessions (a machine user or a session App) rather than a fine-grained token
  of the owner's own account. It gives reviewer-required rules a second party (§5.6, §2.2) and makes "who did this" a
  field in GitHub's log. It costs one more account to keep.
- **Not covered by A43:** the other credentials on the Mac (the Windows key, Keychain items, the printer keys). A
  private note on them exists and is not reproduced here; the actions it recommends are separate from this
  amendment, apart from D4 and the two rows in §2.2.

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

**Claims** (the coordination track, §10):
- 100 concurrent claims on the same `objective:`, `pr:`, `branch:` or overlapping `path:` write: exactly 1 granted;
  the others get `409` naming the holder.
- Two claims in different repositories writing paths of the same `contract:` atom: exactly one granted.
- A holder in a 45-minute `tool.running` (with its 5-minute reports): stays `active`.
- A holder killed mid-tool: `quiet` at 10 min, `stale` at 30. Changing `stale_after` in the policy reclassifies it.
- Take-over: refused when the branch head moved since `seen_head`; refused for a session when GitHub is unreadable;
  allowed for the owner with `unverified: true`; fences all +1; the old holder's next report gets `409 superseded` and
  is stored with `superseded = 1`, without refreshing the lease.
- A superseded holder pushes to `pi` or ships (C3b): refused with `stale_fence`.
- Replay of the `ops` initiative: `differences(replay, live)` is empty, for claims, fences and authorizations.
- With the claims service stopped or wrong, **every merge and every security check in §5 and §6.2's authorization
  stage behaves exactly as with it running.**

**Event allow-list and forged rows (R1):**
- A table-driven test runs **every event type against every source key** (Mac, LocalAI, Pi hook, any other): accepted
  only where the allow-list of §4 says so; otherwise `403`, no `mission_events` row, no projection change. In particular
  `authorization.*`, `override.*`, `claim.taken_over` and `authorization.used` are refused from every source, and
  `initiative: ops` is refused from a source except for the four allowed types.
- A row edited to `granted` without a verifying assertion, or with an assertion for another PR, SHA or nonce, is refused
  at check 1; a row whose assertion hash differs from its `authorization.granted` event is refused; a credential not in
  the root-owned file is refused.
- `/missions`'s initiative list and the revision routes don't show or accept `ops`; a manifest can't create it.

**Contract v1.1 (R11):** `ALTER TABLE mission_events ADD COLUMN superseded` applies to a database that already holds v1
events without losing rows or changing `seq`; a v1 event log replays under v1.1 to identical projections
(`differences()` empty); a v1.1 event carrying `superseded` round-trips; a source can't set `superseded`; the new event
types and the `emitters` map validate against `mission-events-v1.1.json`.

**Ownership, conflicts, recovery, fencing and independence (§3.10):**
- *O1:* for a branch, a PR, a worktree and a target, `ownership` returns the owner execution and initiative with no
  message sent; a PR with no record returns `owner: unknown` with `basis: none`; after `session.ended` the owner of
  record and `claim state: ended` remain; the GitHub author is never returned as an owner; a worktree is keyed by repo
  and branch and no path is stored.
- *O2:* the `conflicts` dry run reports an open PR with an unknown owner and one with an ended owner, an overlapping
  path, a contract and a target; two open PRs on the same protected path (the #432 and #434 fixture on
  `tests/gates.sh`) raise one Needs-you item naming both and their owners of record; a PR with no claim still counts.
- *O3:* a held, expired, or permission-mismatched message is stored as `coordination.limited` and changes no claim
  state, lease or take-over eligibility; an unknown-owner PR idle past `stale_after` appears with the take-over action,
  and the take-over runs §3.5's checks.
- *O4:* after a take-over, a `branch.pushed` from the old execution is stored with `superseded = 1`, shown at the tap,
  and the merge is refused `superseded_push`; with `+ack:superseded_push` in the signed challenge it passes; with the
  event missing it passes.
- *Forgery (M-A):* an event with another execution's id, a SHA not on the branch, or a PR not in the repo creates no
  mark and no owner of record and is stored `verified = false`; a verified push by the current holder is the only way a
  mark can be set, and one by a superseded execution is marked. Idleness of an ownerless PR comes from the head
  commit's time and `updated_at`: a reported event changes neither. A reported owner of record **never blocks a claim
  grant or a take-over** (a test grants and takes over with a forged owner of record present).
- *Superseded push (M-B):* `superseded_push` ends the row `invalidated`; a new tap with `+ack:superseded_push` makes a
  new row that passes; the tap shows the event, its source and the SHA's verification result.
- *Reachability (M-C):* a test greps and traces the code: **no path reads `coordination.limited` except the display**
  (not §3.4, §3.5, the gate, nor the sweep's conflict logic). With S14 unpassed the reason shows "unknown".
- *GitHub reads (M-D):* the reporter's read calls use `If-None-Match`; an unchanged poll costs no primary-limit
  request; a PR's files are read only on a head change; with GitHub failing, the page and the `conflicts` route show
  "GitHub not readable" and `unavailable`, never "no conflicts"; a `429` backs off.
- *O5:* with the ownership projection emptied, corrupted or the claims service stopped, checks 1 to 9, the signer and
  the Pi authorization stage answer exactly as with it running (a differential test); no code path lets ownership data
  turn a refusal into an allow; no endpoint relays a message across permission modes.

**Signed challenge (third review, 1):** for each of `base_ref`, `scope`, `diff_digest`, `policy_version` and the merge
method, a test edits only that field in the ledger row, and separately requests an action that differs from the signed
value; the signer acts on the signed value or refuses, never on the row's.
**Merge-request cap (7):** the 6th open request from a source, a second for the same PR, and the 11th in a minute are
refused; a repeat for the same PR and SHA changes no count.

**Signer, design C and the canary (R2):**
- The key file is mode 0400 owned by `pi-hub-merge`; the Pi Hub service user can't read it. The socket refuses any
  request that isn't exactly `{repo, pr, sha}`, and a request for a SHA with no verifying `granted` row is refused.
- The required check is pinned to the signer's App id; **the reporter App can't satisfy it** (a test creates a check
  run and a status named `owner-authorized` with the reporter and expects the ruleset to still refuse).
- The two Apps never create a check run or status named `owner-authorized` in a C build (a spy on the client across the
  gate, executor and sweep paths). A B build is selected only by the build flag.
- The canary: with the session-equivalent token, a merge of a throwaway PR and a direct push to the canary branch are
  both refused; a faked success raises Needs-you.
- `release` moves only to the signer's own merge commit, for a row with `scope` `merge+release`; a session's push of
  `release` is refused.
- Override: removing the repo from the session token's list at open stops a session push to that repo; restoring it at
  close restores it; with Pi Hub down the Needs-you item doesn't appear and the test records "unbounded".

**Idempotency (Correction 6):**
- Same key and same body: the same grant, no new event, current state shown. Same key, different body: `422`, no
  event, counter +1.
- Same key in two scopes (two repos, or `merge` and `claim`): independent.
- A transient executor failure (GitHub 5xx, a lock timeout, a restart) stores no key; the retry is evaluated afresh.
- After retention, an old grant request for a moved head: refused by the head check.
- A late `checkpoint` from a superseded holder: appended with `superseded = 1`, projection unchanged.

**Authorizations (Corrections 1, 3):**
- For each of the ten checks in §5.3: a fixture that flips only that input and expects only that refusal. A required
  check run that concluded `skipped` or `neutral` is refused (check 7).
- Two PRs share a head SHA; only one has a row: the other is refused (check 1).
- Retarget after the tap: refused `base_changed`. Close and reopen: the old row is `invalidated`; a new tap is needed.
- `policy.json` or the effective rules change: open authorizations are refused `policy_changed` or `settings_drift`.
- Tap at SHA A, push SHA B: refused; a merge by a session token: refused by GitHub.
- **Power cut between arm and merge** (design B): kill the executor with SIGKILL after arming and before the merge,
  with the Pi Hub process then held down past `expires_at`. Expected for B: the armed check run stays until restart,
  a session merge of that head succeeds, the daily sweep reports it, and startup disarms. Expected for C: there is
  nothing armed and no merge succeeds. The test records which design is live and fails if C is configured and a merge
  succeeds.
- **Second PR with the same head SHA, and a direct push of the same SHA** while an authorization for the first PR
  exists (and, for B, while armed): the second PR's merge is refused; the push is refused.
- Pi Hub stopped for 3 hours, then restarted: no merge succeeded in between under B (barring the case above) or C.
- A `success` posted with a session token, or a check run created with it: doesn't satisfy protection.
- Auto-merge enabled on the PR: refused.
- Mergeability lag: with GitHub returning `405` twice then `200`, the executor merges once, after 2 s and 4 s waits.

**Executor and paths (Corrections 2, 4):**
- A merge through the executor passes the gate with the exact `sha`; a head that moved during the call is refused by
  GitHub and leaves the row `invalidated`.
- A session's source key can't trigger a merge (it creates a Needs-you item only); a cookie without a WebAuthn
  assertion can't either; a replayed assertion is refused.
- A PR touching each protected class without a scoped authorization: refused `protected_path`. One extra file after a
  scoped tap: refused (`diff_digest`). A diff over the API's file limit: refused as unverifiable.
- A change to `package.json`'s `scripts` is class `gates`; a change to its `version` is not.
- A session token's push of a change to `.github/workflows/**`, `.github/actions/**`, a reusable workflow, and a
  script a workflow runs (S1): each result is recorded, and any not refused by GitHub is covered by the executor.
- A new workflow file defining a job named `test` doesn't satisfy a pinned check.
- A PR changing `policy.json`: needs a scoped authorization and takes effect only after deploy; "policy drift" shows in
  between.

**Freshness (Correction 5):**
- Base moved, paths disjoint, no shared contract: allowed. Overlapping path: `not_fresh`. Same contract: `not_fresh`.
- **Two concurrent merges of PRs with overlapping paths:** exactly one merges; the second comes back `not_fresh`, not
  merged against the old base.
- `tested_base_sha` is computed by the executor (run `head_sha`, `run_started_at`, `pull_requests[].base.sha`, the
  merge commit, its own ledger); text in an annotation, summary or output is ignored; a disagreement or a ledger gap
  gives `null`; `null` is refused for `evidence: pre_merge` and accepted only for `post_merge`, with the sentence of §5.7
  on the tap. A workflow given `checks: write` fails the C0 audit.
- `not_fresh` ends the row `invalidated` and is not retried each minute.
- appliance-ui with `strict` on: a PR behind `main` is refused until updated; the queue shows exactly one tappable PR;
  a second kit release shows "waits for the release in flight"; the C0 measurements and the leave-strict criterion
  are recorded.
- After an allowed merge, a red `main` check raises a Needs-you item within the sweep interval.

**Failure behaviour (Correction 10):** a test per cell of the table in §6.3 whose answer is FC or CR, with the
dependency faked unavailable:
- Pi push, GitHub unreachable from the hook: refused; with a valid emergency file, it proceeds once and the nonce
  can't be reused.
- Pi push of a rollback commit (an ancestor of `main`): accepted. Of a commit not on GitHub, or ahead of or diverged
  from `main`: refused. Of a tag, a branch other than `main`, or a deletion: refused. Of `refs/evidence/*`: accepted as
  data.
- Pi Hub stopped: no merge succeeds by any path except the owner's GitHub override, and that shows in the sweep within
  a minute, with `override.ended` recorded when the rules return.
- Executor-fix drill: with the ruleset disabled by the owner for one repo, the fix PR merges, the ruleset is
  re-enabled, and every earlier authorization is refused `policy_changed`.
- (C3b) `claims/check` unreachable: a Pi push without `recover` is refused; with `recover` it proceeds, `recover.used`
  is queued, and a Needs-you item follows. On `stale_fence`, `recover` is ignored.

**Credentials (the design review's first blocker; C0, and C3a for the Pi)**, one test per row of §2.2; the row stays
labelled convenience until its test passes:
- **X1:** (with S10 passed, including its fallback, and the credential inventory of X5) from the Mac, with the session environment, `gh api` with the session token shows no admin permission; no
  admin token exists in the `gh` configuration; a session-driven browser (the owner's logged-in profile) trying to
  disable a ruleset is stopped at sudo mode and can't proceed without the passkey or key touch.
- **X2:** no password, one-time-code generator, or recovery code for GitHub is readable by a session (Keychain,
  password manager autofill, browser store); sudo mode can't be satisfied without presence.
- **X3:** from the Mac, `ssh owner-admin@pi` with every file a session can read fails; with the second device's key
  and a touch it succeeds; the console fallback works; the retired session key is refused. The order of §6.2 is
  followed.
- **X4:** a session-driven browser can submit the tap page but not complete it without the authenticator; the
  assertion's `userVerification` is `required`; an assertion for another PR, another SHA, a used nonce or after expiry
  is refused.
- **X5:** inventory first: list every GitHub credential a session can reach (SSH keys and the account's key list,
  keychain credential-helper entries, environment variables, `gh` accounts, deploy keys), and require each to be gone
  or limited to the session token's scope. Then the session token creates a PR and pushes a branch, and is refused
  administration, workflow pushes (S1) and the owner-only routes. **A push to `.github/workflows/**` is attempted over
  every transport that remains (HTTPS with the token, any SSH key still present, the credential helper, each deploy
  key) and each must be refused.** The override's removal of a repo from the token's list (§6.4) doesn't cover SSH or a
  deploy key, so the override step also lists those, and X5 includes an override drill that tries SSH.
- **X6, X7 (D4):** from the Mac there is no route to the App key file or a shell as `pi-deploy`; the deploy identity
  can push `main` and nothing else.

**Exposure (Correction 8):** the scan has run on each repo's full history including PR refs; every live secret is
rotated; the private findings record exists; the owner's per-repo visibility decision is recorded; no public artifact
carries a finding.

**Boundaries (Correction 7):** `/missions` and the docs list a mechanism as "enforced" only if it is in §2.2's
boundary list and its row is not "convenience".

**Between C0 and C2b** sessions can still merge any green PR natively on appliance-ui and print-lab, and any PR at all
on pi-hub and LocalAI. The first control that stops that is C2b. This is stated on `/missions` while it is true.

**Budget:** at most 12 Pi test seconds added.

## 10. Phases and decisions

**Two tracks.** The **security track** (C0, T0/T1, C3a, C2a-c) can ship and be evaluated by itself: nothing in it
reads a claim, a fence or a lease. The **coordination track** (C1, C3b) comes after, because claims prevent mistakes
and aren't an enforcement input (§2.2, §5.3). Claims stay in A43 because they share the ledger and the policy source,
and for no other reason.

| Phase | Scope | Depends on |
|---|---|---|
| **Security track** | | |
| C0 | Exposure review and visibility decision (§7.2). Owner settings, no code: remove the admin token from the Mac; the fine-grained session token; sudo mode with a passkey; rulesets with the pinned Actions checks and the required PR on appliance-ui and print-lab; auto-merge off, secret scanning, Actions permissions on all four. The workflow audit (§5.6 layer 2) and the appliance-ui CI timing (§5.7). The credential tests X1, X2, X4 (with the tap page's WebAuthn, built in C2a), X5. Spikes S1-S11 below | D6, D11, §7.2 |
| T0, T1 | T0 spike; then `ci.yml` on pi-hub and LocalAI with the portable suites, required checks pinned to app 15368. Reverses the standing LocalAI rule (D13) | C0 (workflows can't be pushed by sessions: S1), T0, the owner's yes |
| C3a | D4: root-owned hooks, `pi-deploy` identity, spool and path unit, the ancestry stage of the pre-receive, the emergency directory, the `owner-admin` route and the order of §6.2 (X3, X6, X7) | D4; spikes S11, S12 |
| C2a | The signer App, and the reporter App gains its **write** permissions (Commit statuses, Checks); authorization records; the gate and the executor in **shadow** (verdicts recorded, no merging); the tap with WebAuthn, defaulting to a phone or key that shows repo, PR and SHA (X4); the signer process and the two Apps; the sweep. The display status is named `owner-merge-instruction`; nothing requires it | C0, C3a, D11 |
| C2b | Executor enforced on appliance-ui and print-lab: design C (or B if S3 fails); protected-path classes live | C2a clean for two weeks, the owner's yes |
| C2c | pi-hub, then LocalAI: ruleset plus `release` protection; ship sends a merge request; T2 `release-verified`. If T1 isn't done, the gate is the tap plus post-merge evidence (§5.8) | C2b; T1 or its fallback |
| **Coordination track** | | |
| C1 | Claims and ownership discovery (§3.10): tables, routes, the `ownership` and `conflicts` reads, the `pr.opened` and `branch.pushed` reports, the protected-path conflict sweep, the **reporter App with read-only permissions only** (Pull requests, Contents, Metadata), the `ops` initiative, the policy source's `tunables` and `contracts`, the home-mcp `claims` tool, the CLI, the 5-minute `tool.running` report; advisory | A35 M1a installed and proven live; independent of the security track |
| C3b | Claim and fence checks at the Pi pre-receive (a separate module) and LocalAI ship; `recover`; checkpoints; the take-over UI | C1, C3a |

**Spikes (C0 unless noted).** Each is an experiment on a scratch repository, with the result recorded in this document:
- **S1** Which paths a fine-grained token without Workflows can push: `.github/workflows/**`, `.github/actions/**`,
  reusable workflows, scripts a workflow runs.
- **S2** A Checks API check run by the App satisfies a required check pinned to the App's `app_id`; a commit status or
  check run by the session token with the same name doesn't.
- **S3** The App as the only bypass actor of a ruleset on a user-owned repository; the owner's role and the session
  token are not bypass actors; the owner can still disable the ruleset in the UI; and whether the owner's role can be
  a bypass actor without making the session token one (Q2).
- **S4** "Require a pull request" refuses a direct fast-forward push of an already-green SHA, with no bypass for the
  session identity.
- **S5** Effective rules readable without Administration: `GET /repos/{r}/rules/branches/{b}`; and whether the
  rulesets API shows `bypass_actors` without it (if not, the daily canary of §5.4 applies).
- **S6** Mergeability lag and the merge API's `405`/`409` behaviour (A35 measured about 10 s).
- **S7** Merge queue availability on user-owned repositories.
- **S8** (T0) The hardware-free suites on a hosted runner.
- **S9** A workflow run's `pull_requests[].base.sha` equals the first parent of the merge commit the run built, and the
  executor's own ledger agrees (§5.7). Also a **`pull_request` workflow re-run** (re-run of the same run, or a new run
  on the same head after `main` moved): which base sha it records and whether the executor takes the newest completed
  run. **At C2b start the ledger is seeded with `main`'s tip**, so the first merges aren't a ledger gap. No workflow
  writes `tested_base_sha`.
- **S10** WebAuthn `userVerification=required` per tap, **with the phone loading the tap page in its own browser and
  asserting only after it renders repo, PR, SHA and scope (a bare cross-device prompt fails S10)**; GitHub sudo mode with a passkey or
  security key, **and whether sudo mode gates ruleset edits and App-key changes**. If it doesn't, admin actions move to
  a browser profile or device a session can't reach, and X1 stays "convenience" until that is tested.
- **S11** The compare endpoint's status values for ancestor, tip, ahead and diverged; the unauthenticated rate limit.
- **S14** (C1) What the cross-session message tool's result exposes to a PostToolUse hook, so held, expired and
  permission-mismatched messages can be classified (§3.10 O3).
- **S13** (optional) A scheduled workflow on a public repository that reads the effective rules and opens an issue
  when protection is off: its schedule limits (including GitHub disabling scheduled workflows after inactivity).
- **S12** (C3a) The `.path` unit starting the root release; a read-only SQLite open beside the writer, for the hook
  **and for the signer's ledger read** (§5.5): it must neither block the web service's writer nor read a half-written
  transaction.

**If both S2 and S3 fail** (an App can neither satisfy a pinned check nor be a bypass actor), neither design C nor B
can exist. The accurate outcome is then: rulesets with a required PR, the Actions-pinned checks, no force pushes and no
session administration, and **no mechanism that stops a session merging a green PR**, because the session token needs
Contents: write to push and that also merges. The owner's "merge" word stays a convenience (§2.2). If Q1 is "yes", a
required approval from the owner on a PR authored by the session identity becomes the enforceable merge instruction,
and the executor becomes the audit, freshness and path-protection layer, not the gate. If Q1 is "no", A43 delivers
protected, green-checked merges and the audit trail, and says plainly that it doesn't enforce the owner's approval.

**Decisions.** D1-D7 and D11 were answered by the owner on 2 Dec 2026. The "Recorded as" column says how the decision
shows up in this text.

| # | Question | Decided 2 Dec 2026 | Recorded as |
|---|---|---|---|
| D1 | Lease timings | **Approved initially.** Make them configurable and observable | §3.4 defaults; `tunables` in the policy source; counters on `/missions` (§4, §8). Values are the first draft's, none changed |
| D2 | Who takes over a stale claim | **Approved:** stale-claim takeover with verified current state, a recorded reason, fencing and auditable recovery | §3.5: Pi Hub recomputes, reads GitHub's heads, records them and the reason, bumps fences, tells the old holder once. Unverifiable means refused for a session |
| D3 | A Pi push with no claim or a stale fence | **Revised.** Distinguish unavailable coordination from unavailable authorization. Refuse ordinary unclaimed or superseded operations. Keep an explicit, audited emergency recovery path | §6.3 and §6.4: `no_claim` and `stale_fence` refuse; `unavailable` coordination needs an explicit `recover`; unavailable authorization fails closed; the emergency file and GitHub override are the audited paths. Replaces the first draft's "proceed and record". Implemented as a separate hook module in the coordination track (C3b), with no security gate depending on it (Q4) |
| D4 | Root-owned Pi hooks, restricted deployment credentials, a deploy identity without unnecessary sudo | **Approved as the design direction** | §6.2. Details (path unit, spool, localhost check, the owner's admin route) are proposals pending the C3a spikes |
| D5 | Authorization expiry | **Two hours by default.** Address expiry and revocation during Pi Hub or GitHub outages | §5.2 (`expires_at`, bounds 10 min to 8 h) and §5.4 (failure windows; design C leaves none). Replaces the first draft's 24 h |
| D6 | Session token without administration, and `enforce_admins` on (ruleset terms: no bypass for the owner's role or the session identity) | **Approved:** restricted session credentials and administrator enforcement as the architectural direction | §7.1, extended: no Workflows permission, auto-merge off, the admin token removed from the Mac, and the credential tests of §2.2 |
| D7 | `path:` granularity | **Approved initially:** the proposed granularity, **plus** explicit conflict scopes for shared contracts and cross-repository dependencies | §3.1: the `contract:` atom, the `contracts` map and cross-repo objectives |
| D11 (A35, reopened) | GitHub enforcement now, on all four public repos | **Approved in direction across all four repos, subject to staged validation and intentional repository visibility** | §5.1, §7.2 (visibility), §10 phases (staging). Enforcement for pi-hub and LocalAI waits for C2c, and T1 or its fallback |

**New, proposed and unanswered** (the owner answers by merging or by decision):

| # | Question | Recommended |
|---|---|---|
| D12 | A trusted merge executor in Pi Hub (App-held key, Contents: write), design C (App as the only bypass actor, nothing armed) with B (armed check run) as the fallback; staged C2a shadow, C2b, C2c | yes |
| D13 | Trusted CI for pi-hub and LocalAI on GitHub Actions (portable suites, pinned to app 15368), the Pi gate post-merge only, no self-hosted runner. **Reverses the standing rule that GitHub Actions doesn't run for LocalAI** | yes, after the T0 spike. If no, the C2c fallback of §5.8 |
| D14 | Protected paths need a scoped owner authorization (30-minute default); the `gates` class is computed from what workflows run | yes |
| D15 | Freshness: the executor's path-disjoint rule with a lock; GitHub `strict` for appliance-ui | yes |
| D16 | The Pi hook's coordination stage (the claim check, `recover`) as a separate module after the security track | yes. Replaces the first draft's D16, which put a claim on every deploy as a gate |
| D17 | The exposure review (§7.2) and a per-repo "stays public" decision before C0 | yes |
| D18 | The Pi's authorization stage uses the GitHub compare endpoint (ancestry), which makes a Pi deploy conditional on GitHub, and **changes `CLAUDE.md`'s "deploys do not need my confirmation" into "... unless GitHub can't confirm the commit is on `main`"** | yes |

**Open questions for the owner (real ones):**
- **Q1.** Should sessions authenticate as a separate identity (a machine user or a session App) instead of a
  fine-grained token on the owner's account? It makes reviewer-required rules possible and "who did this" visible, and
  costs an account. Without it, the "owner reads the diff" layer is not mechanical.
- **Q2.** Is "no merge while Pi Hub is down; the override is disabling the ruleset for one repo for up to 60 minutes in
  the GitHub UI" acceptable, including for LocalAI shipping (§6.5)? The alternative is the owner's role as a bypass
  actor, if spike S3 shows a session token isn't one.
- **Q3.** Is a Pi deploy needing GitHub reachable acceptable (D18)?
- **Q4.** D3 says refuse unclaimed or superseded Pi pushes, and the design review says claims shouldn't be on the
  enforcement path. This text keeps the refusal as decided, in a separate module after the security track. Keep it a
  refusal, or make it a recorded warning that never blocks?
- **Q5.** Do you accept the C0 credential changes that touch your own habits: no admin token on the Mac, sudo mode with a
  passkey for every settings change (and, if S10 says it doesn't cover ruleset and App-key edits, admin work from a
  separate macOS user or the phone), a second device for the Pi, and taps from a phone or key that shows the PR?

## 11. Responses to the required corrections, and the review fixes

### 11.1 The owner's ten required corrections (2 Dec 2026)

1. **Expiry and revocation when Pi Hub can't update GitHub: §5.4.** A status can't expire, and an armed check run can
   outlive a killed executor. §5.4 gives the failure-window table for three designs and recommends the App as the only
   bypass actor with nothing armed, with the expiry checked at use (§5.3 check 5, clock rule included).
2. **A trusted merge executor: §5.5.** Compared with status-gating alone on ten properties. Recommended and staged:
   shadow (C2a), appliance-ui and print-lab (C2b), pi-hub and LocalAI (C2c). Decision D12. The tap is the merge
   instruction, and sessions can only request it (§5.2).
3. **Reuse of a SHA's status across PRs, retargeting, reopening, policy changes: §5.2 and §5.3.** The authorization
   binds repo id, PR, base ref, head SHA and policy version, and the gate checks all of them at use; each of the five
   cases is a named row and a fixture in §9.
4. **Protecting workflows, gates, policy and authorization code: §5.6.** Five path classes; a session credential that
   can't push workflow files; the executor refusing a protected diff without a scoped owner authorization; policy read
   from the deployed release; CODEOWNERS described honestly (it needs a separate identity, Q1). Decision D14.
5. **Branch freshness: §5.7.** `strict` costed against each repo's merge rate and check time; the executor's
   path-disjoint and contract-aware rule recommended, with named backstops. Decision D15.
6. **Idempotency: §3.8.** Namespace per operation kind, repo and target; payload hash with `422` on conflict;
   14-day retention; late and duplicate events after supersession are appended with `superseded = 1` and change nothing.
7. **Boundaries versus convenience: §2.2.** Two lists, and §6.1's "Kind today" column labels each enforcement point.
8. **Public exposure and history: §7.2.** A full-history, all-refs scan; rotate before rewrite; a private findings
   channel; nothing in a public artifact; the other agent's scan referenced as a separate private artifact. Decision D17.
9. **Trusted exact-revision CI: §5.8.** Actions on the public repos (recommended, T0 to T1), a self-hosted runner
   (rejected on public repos), the Pi's gate posting through the App (post-merge only, T2). Decision D13.
10. **Fail-closed versus controlled recovery: §6.3.** A table of ten operations by four dependencies, with FC, CR and
    OK defined; §6.4 defines the recovery paths; §6.5 lists the three baseline §10 changes (a Pi deploy is no longer
    unconditionally independent of GitHub; merges stop while Pi Hub is down; LocalAI can't ship while Pi Hub is down)
    and the three added rows.

### 11.2 Review fixes from the first draft

- **Merges and fences (B1)** (superseded by §11.3). The first draft claimed fences stopped merges, but GitHub can't check a fence. A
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

### 11.3 Design-review fixes (independent review of `75b9933`: approve with fixes)

Blockers:
- **B1 Credentials a session can reach.** Each credential has a required presence or verification, a C0 test, and a
  "convenience" label until it passes: §2.2 (table, stated residual), tests X1-X7 in §9, the admin token removed from
  the Mac in §7.1, and the owner's Pi admin route after D4 (add, test, then retire) in §6.2.
- **B2 The armed-status window.** Redesigned around App-created check runs and an App-only bypass actor, so nothing is
  armed (design C), with armed check runs as the fallback; direct pushes refused; the 10 s poll and the merge-API retry
  policy in the table; the residual stated; the two tests; check-run pinning as spike S2: §5.4, §7.1, §9, §10.
- **B3 Freshness and concurrency.** `tested_base_sha` defined from the pinned check run's output; a per-repo,
  per-base lock held from the gate through the merge; the concurrent-merge test; what pi-hub shows at the tap before
  T1: §5.7, §5.5, §9.

Majors:
- **M1 Layer 1 over-claims.** The Workflows permission is demoted from a layer to a spike (S1); required-check
  workflows are limited to `pull_request` and `push`; the C0 workflow audit; `gates` computed from what workflows
  run, with `package.json` scripts compared: §5.6, §10.
- **M2 `policy_version` and Administration.** No Administration for the App; `policy_version` hashes the enforcement
  block and the public effective rules, with a settings-drift check; the fallback is stated: §5.2, §7.1, S5.
- **M3 Check-run versus status pinning** is spike S2: §5.4, §10.
- **M4 No fallback if T0 fails.** The tap plus post-merge evidence, with what it does and doesn't protect; T1 listed
  as a rule change needing the owner's yes: §5.8, the header, D13.
- **M5 Hot files in appliance-ui.** `strict` on, with the cost stated and the alternative named; consumer sync PRs
  explained: §5.7.
- **M6 Pi mechanics.** An ancestry check through the compare endpoint instead of the tip; other refs, tags and
  deletions refused; spikes S11 and S12; the `CLAUDE.md` deploy rule listed as a rule change: §6.2, §6.5, D18, the
  header.
- **M7 A35 store fit.** One system initiative, `ops`, owns claim and authorization events; fences replay by folding
  `claim.granted` bodies; a new `superseded` field instead of reusing `late`; the contract change declared: §4, §3.8.
- **M8 The tap versus "merge".** The tap is the merge instruction for that PR and SHA ("Merge #N at <sha>"); only the
  owner's verified tap triggers it; a source key can only request: §5.2, §5.5, §4.
- **M9 Executor as a single point of failure.** The override procedure, window, detection, re-arm and audit; the
  executor-fix drill; LocalAI shipping while Pi Hub is down declared as a baseline change: §6.4, §6.5, S3, Q2.

Minors:
- **Idempotency.** Transient failures store no key; the retention wording is fixed: §3.8.
- **C0 and C2a.** Between C0 and C2b sessions can still merge natively; C2a's status-only mode is a display that
  nothing requires: §9, §10, §5.5.
- **Header.** "A35 D2 mechanism and App scope" added to Amends, and the rule changes listed.
- **Identity.** With tokens on the owner's own account, reviewer-required rules can't help; the "owner reads the diff"
  layer isn't mechanical until Q1: §2.2, §5.6.
- **Check 5 without a `Date` header.** The Pi clock is used, and the gate fails closed anyway: §5.3.

Over-build:
- **Claims decoupled.** No fence or claim in any security gate: the gate's tenth check and the take-over
  invalidation are removed (§5.3, §3.5), a taken-over claim is a warning at the tap, the Pi hook's claim check is a
  separate module (§6.1), and the phases are split into a security track and a coordination track (§10). The one claim
  dependency that stays on an enforcement path is D3's refusal of unclaimed or superseded Pi pushes, kept because the
  owner decided it; it is Q4.

### 11.4 Re-review fixes (second independent review of `75b9933..3cb5a09`: approve with fixes)

- **R1 Forged authorization events.** A per-source event-type allow-list in the ingest contract; Pi Hub alone writes
  `authorization.*`, `override.*`, `claim.taken_over`, `claim.granted` and `authorization.used`; a test per type per
  source; the executor re-verifies the stored WebAuthn credential id and assertion hash, not the row's state; `ops` is
  a system initiative hidden from the initiative list and the revision machinery: §4, §5.3 check 1, §9.
- **R2a The App key as a master key.** A separate `pi-hub-merge` unix user and process, key readable only by it, a
  socket accepting only `{repo, pr, sha}`, the gate re-run inside it; a second reporter App; the "not a service"
  wording withdrawn: §5.5, §7.1, §2.1.
- **R2b Bypass actors may be invisible.** S5 tests it; the daily canary with a session-equivalent token is the
  fallback: §5.4, §10, §9.
- **R2c Display status and design flag.** The C2a display is `owner-merge-instruction`; a test that neither App posts
  `owner-authorized` under C; B versus C is a build flag, not a runtime switch: §5.5, §5.4, §9.
- **R2d `release` under C.** The signer moves it as the bypass actor, with the reasoning against a posted check; the
  App permission list is complete for both Apps: §7.1.
- **R2e The override is detective.** Opening it pauses sessions on that repo by removing it from the token; a phone
  timer is the reminder that doesn't need Pi Hub; the window is stated as unbounded when Pi Hub is down and there is
  no timer; an optional scheduled-workflow watchdog is spike S13: §6.4, §10.
- **R3 `tested_base_sha`.** Computed by the executor from the run's `head_sha`, `run_started_at`, base sha, merge
  commit and its own ledger, never from test-controlled text; workflows never get `checks: write`; `not_fresh` ends the
  row and isn't retried: §5.7, §5.5 step 2, §9, S9.
- **R4 Strict and the tap.** A queue rule with a "next in line" display; C0 measures CI time; a criterion for leaving
  strict (median over 10 minutes, or two or more PRs waiting on 3 of 14 days): §5.7.
- **R5 Sudo mode may not gate the edits.** The fallback is admin actions from a browser profile or device a session
  can't reach; X1 stays "convenience" until S10 passes with that property tested: §2.2, §9, §10.
- **R6 Taps.** A phone or key that shows repo, PR and SHA is the default from C2a: §2.2, §10.
- **R7 If S2 and S3 both fail.** Stated outcome, depending on Q1: §10 (before Decisions).
- **R8 Kit releases under strict.** Sessions regenerate and renumber on update; one kit release in flight at a time:
  §5.7.
- **R9 Executor-fix PR through the override.** A retroactive scoped tap for the audit trail, with the Needs-you item
  open until recorded: §6.4 step 6.
- **R10 Wording.** `enforce_admins` replaced by ruleset terms; the old §11.2 B1 line marked superseded: §2.2, §5.1,
  §7.1, §10 (D6), §11.2.
- **R11 Contract tests.** The `ALTER TABLE ... superseded` migration and the v1.1 round-trip test are in §9.

### 11.5 Third-review fixes (review of `d9ebe53`: approve with fixes; R1-R5 closed)

1. **Signed challenge too narrow.** `base_ref`, `scope`, `diff_digest`, `policy_version` and the merge method join the
   WebAuthn challenge; the signer reads them from the verified `clientDataJSON`, never the ledger row; a flip test per
   field: §2.2, §5.3 check 1, §9.
2. **Phone prompts show the relying party.** The default tap is the phone loading the tap page in its own browser and
   asserting after it renders; S10 passes only if that holds; the row stays convenience until then: §2.2, §10.
3. **Every GitHub credential a session can reach.** SSH keys, the keychain credential helper, environment tokens,
   `gh` accounts and deploy keys are inventoried and removed or limited, HTTPS with the fine-grained token only; a
   workflow push over each remaining transport is refused; the override's token removal doesn't cover SSH: §2.2, §9
   (X5).
4. **Required check pinned to the signer.** Never the reporter's App id; a test that the reporter can't satisfy it:
   §5.4, §9.
5. **S9 and the ledger.** A `pull_request` re-run case; the ledger is seeded with `main`'s tip at C2b start: §10.
6. **Canary.** The ruleset covers the canary branch pattern; the canary token is out of the web service's reach: §5.4.
7. **Merge-request flood.** Capped per source, per PR and per minute: §4, §9.
8. **S12.** The signer's read-only SQLite open is listed: §10.

### 11.6 Ownership, conflict and recovery requirements (the owner's request, on `67e14ee`)

- **Evidence.** #432's unknown owner, the shared account, the idle worktree, the held and expired messages, and
  #432 and #434 on `tests/gates.sh`, stated and marked as reported, not re-verified: §3.10.
- **1 Durable ownership discovery.** The claim atoms plus `pr.opened` and `branch.pushed` reports; a read without
  messaging; `owner: unknown` explicit; the owner of record survives the session; worktrees keyed by repo and branch:
  §3.10 O1, §4, §9.
- **2 Conflict detection.** A dry run before creating a branch or PR, including open PRs with unknown or ended owners;
  a standing protected-path and contract conflict sweep: §3.10 O2, §9.
- **3 Stale-session recovery.** Reachability states; a held or unanswered message is never consent or availability;
  take-over is §3.5's verified, reasoned, fenced path: §3.10 O3, §9.
- **4 Fencing of PR-branch pushes.** Refused at the executor (gate check 10) and flagged at the tap, with the reason
  and the owner's explicit acknowledgement: §3.10 O4, §5.3, §9.
- **5 Independent enforcement.** Ownership can only add a refusal; checks 1 to 9, rulesets, the signer and the Pi hooks
  don't depend on it; no cross-session permission boundary is weakened; a held message is a recorded limitation:
  §3.10 O5, §9.
- **Scope.** No new store, framework or dashboard; new events and routes are in §4 and phased into C1 in §10.

### 11.7 Review fixes for the ownership requirements (review of `9db89ad`: approve with fixes)

- **M-A Forgeable reports.** `pr.opened` and `branch.pushed` are verified against GitHub at ingest (this repo id; SHA
  is the head or an ancestor); idleness of ownerless PRs comes from GitHub; O4 is retitled a mistake guard; forge tests
  and "owner of record never blocks a grant or take-over": §3.10 O1, O4, O6, §9.
- **M-B `superseded_push`.** Ends the row `invalidated`, like `not_fresh`; the tap shows the event, source and SHA
  verification; a test: §3.10 O4, §9.
- **M-C `coordination.limited`.** Emitter named (a PostToolUse hook on the message tool's result), the behaviour is
  spike S14, reasons are display-only, and a test that nothing else reads it: §3.10 O3, §10, §9.
- **M-D GitHub read identity.** The reporter App gains read-only Pull requests, Contents and Metadata, used by the Pi
  Hub web service; ETag and a poll budget; a failed read shows "GitHub not readable": §3.10 O6, §7.1, §9.
- **Owner-of-record storage.** A projection table (`mission_owners`) in `project.KEYS`, not a new store: §3.2, §3.3.

### 11.8 Final-review fixes (review of `ab5bc03`)

- **Phasing.** The reporter App is created in C1 with read-only permissions (Pull requests, Contents, Metadata); C2a
  adds Commit statuses and Checks; unverified events never count in any phase: §10 (C1, C2a), §7.1, §3.10 O6.
- **The mark is forgeable by design.** Stated as a mistake guard costing one re-tap: §3.10 O6.
- **Ownerless-PR activity** uses push time (Events API or timeline), not commit date, and ignores comments: §3.10 O1.
