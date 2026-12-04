# Plan: A43 C1, advisory claims and ownership ledger (the smallest slice)

Date: 2026-12-04 · Implements part of A43 §3 and §3.10 (phase C1) · Mode: **advisory**. It records and reports; it
never allows, refuses or blocks any operation by any other system, and no gate reads it (A43 O5).

## What this slice is

Advisory claims are coordination records, **not an enforced security boundary** (A43 §2.2: claims and fences are
mistake guards). Any wording that shows them must say "advisory" and must not say a claim protects, locks or
authorizes anything. Every API answer carries `mode: advisory` and `enforced: false`.

Rows and events in A35's existing ledger (SQLite, `mission_events` plus projection tables, one new initiative `ops`).
No new store, service, framework, page, Caddy route or key. Pi Hub itself writes `claim.granted`, `claim.released`,
`claim.taken_over` and `checkpoint.saved` (source `pi-hub`, initiative `ops`); the event route still refuses them from
any source (the contract is unchanged). `project.apply` folds them, so `python -m hub.missions rebuild ops --check`
holds like every other initiative.

| Need | Where |
|---|---|
| Active session identity | the claim's `execution` (A35 session id); `sessions` in the state read; `session.attached` false is "no hook" |
| Task, repo, branch, PR, protected-resource ownership | atoms `objective:`, `task:`, `pr:`, `branch:`, `path:`, `pathread:`, `target:`, `contract:` (§3.1) |
| Lease renewal and expiry | derived on read from the holder's A35 reports and the claim's own grant/checkpoint time (§3.4 defaults) |
| Conflict detection | a second claimant is **recorded** with `conflicts` listed, a higher fence and `contested` on the owner read; never a 409 |
| Stale-owner recovery | `POST /claims/{id}/takeover` with a required reason; fence +1; old holder told `superseded` |
| Release | `POST /claims/{id}/release` |
| Execution-state read | `GET /api/missions/claims`, `/claims/conflicts`, `/ownership` (owner session or the `claude` source key) |
| Durable checkpoints | `POST /claims/{id}/checkpoint` (step, head SHA, branch, next action; no prompts, paths or contents) |

Every mutation takes an `idempotency_key` (the event id is derived from it); the same key with another payload is
422. Every transition may carry `if_version`.

## Failed and unknown reads

A read that cannot be done is a 503 that says what is unknown (`owner: unknown`, `claims: unknown`,
`conflicts: unknown`), never an empty list and never "free". No record is `owner: unknown`. GitHub is not read in
this slice, so the answers say `sources.github: not_read` and `complete: false`.

## Not in this slice (and why)

- Reporter App and GitHub reads (PR heads, open PRs with no claim, the protected-path sweep, take-over head
  verification, `pr.opened` and `branch.pushed` verification): a GitHub App key is a credential (A43 §7.1, C0). A
  take-over is therefore recorded `unverified: true`.
- Claim and fence checks at the Pi pre-receive and LocalAI ship, `recover`, emergency paths (C3b, C3a): hooks and Pi
  configuration are privileged.
- The policy source (`policy.json` tunables and the `contracts` map), the `superseded` event column and contract
  v1.1, the home-mcp `claims` and `owner` tools and the Mac CLI, the 5-minute `tool.running` re-send, the `/missions`
  claims view and counters, the 14-day key retention, the rate limit on claim writes, decisions-aware waiting (24 h).
- Spike S14 (what a cross-session message tool exposes to a hook): reachability for held messages stays `unknown`.

## Real failures this addresses

Undelivered peer messages (ownership is read from the ledger, never by messaging); unknown branch ownership
(`owner: unknown` is explicit); overlapping worktrees (a worktree is keyed by repo and branch; overlapping paths are
reported); concurrent release activity (`target:` atoms and fences); unclear resource ownership; stale sessions
(derived lease, `reachability`); unfinished work (checkpoint handed over on take-over).

## Acceptance

`tests/test_missions_claims.py`: ownership discovery needs no session attachment, permission mode or message; each
read has a failed-source test; a conflicting claimant is recorded and reported; rebuild of `ops` equals live.
