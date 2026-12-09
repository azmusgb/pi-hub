# Proposal A48: One repository for the platform

**Draft.** Approval and merge of this proposal are required before any import, repoint or archive. The amendment number is provisional.
Amends: the baseline's "separate repositories, each with its own deploy" shape (`2026-11-01-platform-product-architecture-design.md`, K7, section 10 failure boundaries). It does **not** change what any system does, where it deploys, or that a release is identified by a commit SHA.

## Why

The owner works across pi-hub, LocalAI, print-lab and appliance-ui every day and finds "jumping between repos" the hard part (9 Dec 2026). A change to a shared contract or the kit is several clones, several worktrees under `~/dev/.worktrees/<repo>/`, several PRs and several CI runs. The owner chose a full merge over a lighter workspace (a shared folder plus a status command), knowing the merge touches every deploy path.

## Goals

1. One GitHub repo (`azmusgb/home`, my call) holds the platform's code, with every commit of every imported repo kept.
2. One clone, one PR queue, one code search, one `wt new home <branch>`.
3. **Every deploy keeps the same trigger, the same checks and a commit SHA as its release identity**, and no target is ever force-pushed.
4. A cross-repo change (kit plus a consumer, a contract plus its callers) can be one PR.

## Non-goals

- No refactor, no dedup, no renames inside an app. Moving a file's folder is the only code change.
- Retiring the kit's copy-sync (`consumers.json`, `sync.mjs`, `kit-drift`) is a **follow-up** amendment. In this one the kit scripts are only repointed (see "Other things that point at the old repos").
- `bambuhelper-smart-display` (firmware, its own release candidates and `bambuhelper-post-receive`) stays its own repo. The kit still syncs into it.
- The ~50 unrelated repos (RulesCentral, FormWorks, Cruise and so on) are not touched.
- No change to the Pi's release runner or the PC's Safe Deploy logic, and no hosted-CI change beyond the per-app workflows below.

## Anti-goals (a failure even if the import "works")

- A deploy that goes live untested, or a release whose SHA the owner cannot trace to a monorepo commit.
- Any force push, and any old repo deleted or rewritten. Old repos are archived, never removed.
- The PC's `LocalAI Safe Deploy` task, or the Pi's release runner, left pointing at a repo that no longer moves.

## Layout (my call)

```
home/
  apps/pi-hub/        was azmusgb/pi-hub        (includes tools/home-mcp and netmon, as today)
  apps/LocalAI/       was azmusgb/LocalAI
  apps/print-lab/     was azmusgb/print-lab
  packages/ui/        was azmusgb/appliance-ui  (the kit)
  .github/workflows/  one file per app
  AGENTS.md           root rules; each app keeps its own AGENTS.md
```

**Four repos, not six.** `netmon` and `home-mcp` are not imported: both are archived, and their live copies already sit inside pi-hub (`pi-hub/netmon`, differing from the standalone; `pi-hub/tools/home-mcp`, which is the path the `home` MCP server runs from in `~/.claude.json`). The archived repos stay as history. A follow-up may import them if the owner wants the older history in one place.

## History

- Each repo is imported with `git filter-repo --to-subdirectory-filter apps/<name>` (`packages/ui` for the kit) into a scratch clone, then merged into `home` with `--allow-unrelated-histories`. All commits, authors and dates are kept. Every SHA changes, so a **SHA map** (old to new, per repo) is committed as `docs/migration/sha-map.tsv`.
- Commit subjects ending `(#123)` are rewritten to `(pi-hub#123)`, `(LocalAI#123)` and so on, so GitHub does not link them to the wrong PR in the new repo. Old PRs stay readable on the archived repos. This changes only the imported history; deploys do not push it (below), so the Pi's `(#N)` check is not affected.
- Tags and `release`/`main` branches are imported under an `<app>/` prefix. Other branches are not imported: open ones are listed in the freeze checklist and re-created from the new `main`.

## How each deploy keeps working (the core decision)

**Problem.** Importing rewrites every SHA, so the monorepo's history is never a descendant of the tip the Pi or the PC already holds. Pushing a split of it would be a non-fast-forward, which needs a force push.

**Decision: each deploy target gets a stored, append-only deploy branch.** For each target the monorepo keeps a branch (`deploy/pi-hub`, `deploy/localai`) whose tree is exactly the old repo's layout (the contents of `apps/<name>/` at the root) and whose history is **old repo tip, then one commit per monorepo commit that changed that app**, each carrying the commit's subject and a trailer `Monorepo-Commit: <sha>`. The first deploy commit's parent is the tip the target holds today, so every push is a fast-forward. The branch is stored and only ever appended to by the deploy script; it is never recomputed (no dependence on `git subtree split` being reproducible across machines or git versions).

| Target | Today | After |
|--------|-------|-------|
| Pi Hub | `git push pi main` from pi-hub's `main`. `pi-hub-pre-receive` only pattern-matches the tip subject (`(#N)` or "Merge pull request #N"); it does not call GitHub | A deploy script appends the new commits to `deploy/pi-hub` and runs `git push pi deploy/pi-hub:main`. The subject is the PR's squash subject (`… (#N)`), so the pre-receive hook, `pi-hub-release` and the Pi's bare repo are **unchanged** |
| LocalAI | `npm run ship -- <PR>` merges and moves `release` on `azmusgb/LocalAI`; the PC's Safe Deploy pulls it into `C:\LocalAI\repo` | `ship` merges the PR in `home`, appends to `deploy/localai`. The PC checkout gets a second remote (`home`) and follows `deploy/localai` (a fast-forward from its current `release`); owner-confirmed, one time. `local-ci.mjs` learns the app prefix; its checks are unchanged |
| print-lab | A Mac agent (`com.printlab.pull`) runs `lab pull` from the checkout `~/dev/print-lab`; its commit is the release (A3) | No branch needed: the agent's checkout path becomes `~/dev/home/apps/print-lab` and its release record reports the monorepo commit and dirty state of that folder |
| Kit consumers | `sync.mjs` copies the kit into each app's `ui/` folder | Same copies, same checksums; scripts repointed |
| Firmware | Own repo | Unchanged |

**Release identity and display.** The Pi and the PC run **deploy-branch SHAs**, which do not exist as monorepo commits. The `Monorepo-Commit:` trailer is the link. The release runner / report writes the trailer's SHA into the `release:<target>` record next to the running SHA (a small change to `pi-hub-release` and LocalAI's `Send-LocalAI-ReleaseReport.ps1`; the builder checks how each record is built). Versions and the Shipped join (`shipped.commit`) key on the monorepo SHA, so links work on GitHub; existing rows keep their old SHAs and resolve through the SHA map. The deploy preflight compares the intended monorepo commit with the live release's trailer; `home-mcp`'s `deploy_state` and `releases` learn the same.

## Other things that point at the old repos

- **Kit scripts are repointed, not unchanged.** `appliance-ui/scripts/drift.mjs` reads each consumer's `main` from GitHub with `gh api repos/<repo>/contents/...`; `consumers.json` has `repo` fields; `AGENTS.md` files link `DESIGN.md` at the appliance-ui GitHub URL; kit versions (2.31.x) are tagged in that repo. After the move the scripts read the consumer folders from the working tree, `consumers.json` carries paths, and kit tags become `ui/v<version>` in `home`.
- **Local paths:** `HOME_MCP_PIHUB_REPO` and `HOME_MCP_LOCALAI_REPO` defaults, the `com.printlab.pull` launchd job, `wt`, `~/.claude.json`'s `home` MCP path, the skills (`cross-repo-check`, `engineer`, `fix`, `pi-hub-deploy`), `AGENTS.md`, `CLAUDE.md`, `docs/` links, `~/.claude/fix-log.tsv`, memory notes.

## CI and the merge gate

One workflow per app plus the kit. Every job **always runs** and starts with a path check: if the PR touches nothing under its paths, it reports success without running the suite. A PR therefore never has a skipped or missing check, and the rule "merge only if every check is SUCCESS" holds unchanged. Branch protection requires all of them. (My call; GitHub's own `paths:` filters would leave checks missing and block merges.)

## Cutover (each step that touches the Pi or the PC needs the owner's confirmation)

1. **Dry run.** Import everything into a scratch repo. Check: per-app commit counts equal the originals; `git diff --stat` of each app's tree against the old repo's `main` is empty; every app's own test command passes from its new folder.
2. **Rehearse the deploy path against throwaways.** Build `deploy/pi-hub` and push it to a scratch bare repo carrying the Pi's hooks (pre-receive accepts it, a fast-forward from the old tip); run `ship --dry-run` for LocalAI. No live target moves.
3. **Freeze.** List open PRs and worktrees in every imported repo (`wt list`). Each is merged, closed or re-created. `ListAgents`: every session working in those repos is told and stands down. The owner picks the window.
4. **Import for real**, push `home`, recreate branch protection and the secrets and deploy keys each old repo had (listed in step 1's report).
5. **Re-point** everything under "Other things that point at the old repos".
6. **First live deploys**, one at a time, each live-checked: Pi Hub (preflight, push, `current` equals the deploy SHA, its record names the monorepo commit, health 200), then LocalAI (`ship`, PC fast-forwards, `/healthz` `releaseCommit` matches), then print-lab (`lab pull` reports the new folder).
7. **Archive** the old repos read-only with a README pointer, only after step 6 is green.

**Rollback.** Before step 6 nothing live has moved, so deleting `home` undoes everything. After step 6 the old repos are still intact and the Pi's `main` only moved forward, so a rollback is the existing one: `pi-hub-release`'s own rollback for the Pi, and re-pointing the PC checkout at the old `release`. Neither needs a force push.

## What is left to the builder

- Exact `filter-repo` arguments and merge order; the deploy script's replay of commits (one per touching commit, or squashed per deploy).
- The shape of the per-app workflows and the root `AGENTS.md` wording.
- Whether `wt` needs a code change or a config entry for the new layout.
- How each release record gets the `Monorepo-Commit` value (runner reads the trailer, or the deploy sends it).
- The `docs/` text that describes repo boundaries (`platform-roadmap.md`, `operations.md`).

## Decisions for the owner

Answered "proceed as recommended" on 9 Dec 2026 (the picks below are the ones proposed in this spec):

1. **Repo name:** `azmusgb/home`. Decided.
2. **Subject rewrite** `(#N)` to `(<repo>#N)` in imported history: yes. Decided. Deploys never push imported commits, so the Pi's `(#N)` check is not affected.
3. **Freeze window:** a day on which no platform session is mid-change. **Open**: the owner picks the day when Phase 3 is about to start.
4. **netmon and home-mcp** stay out (their live copies already sit inside pi-hub). Decided.

Still open, not part of the four above:

5. **Signed evidence after cutover.** The Pi's release evidence is bound to the commit SHA pushed, which becomes the deploy-branch SHA. Either evidence is produced for each deploy-branch SHA, or the validation policy binds the monorepo commit plus the subtree tree; `policy.repo` also needs a name. Shadow mode today (enforce false), so nothing breaks before this is decided; decide before enforcement.

## Approaches considered

- **Workspace only** (one folder, a multi-root editor window, a `home status` command): cheapest and reversible, deploys untouched. Rejected by the owner: the aim is one repo.
- **Hybrid** (workspace, then merge only the tightly coupled pieces): fewer repos at lower risk. Not chosen.
- **Full merge, deploy through `git subtree split`**: simpler to describe, but the split is a new lineage, so the first push to the Pi or PC is a non-fast-forward and would need a force push. Rejected.
- **Full merge, deploy through stored append-only deploy branches** (this proposal): one repo, deploy runners essentially unchanged, fast-forwards only. The cost is a deploy script that maintains the branches and the SHA translation in release records.
