# Release validation evidence: portable tests off the Pi

Date: 2026-12-01 · Status: proposed; the verifier ships in shadow mode only. Enforcement needs the owner's "enable" after the
review in the last section. Type: deploy mechanism (R3). Reuses `tests/gates.sh`, `tests/helpers/gates_plan.mjs`, the release
runner `deploy/pi-hub-release` and the Pi's root-owned `/usr/local/lib/pi-hub/`. No new service, queue or server.

## Why

Measured 1 Dec 2026 on the last 12 live releases: python tests 348-457 s (3 workers) and JavaScript tests 90-115 s, on a tree
of 11 MB / 749 files. The same suite takes about 100 s on the Mac with one process. Unpacking, switching and checks are not the
cost. The Pi is simply 4-5 times slower, and it runs the camera at the same time.

## What does not change

The Pi still unpacks, runs the Pi-bound tests and the self-check, switches atomically, checks health, and rolls back. The full
Pi run stays as the default and as the fallback, and `git push -o full-validation pi main` forces it (the push option is read by
the Pi's `post-receive` hook, which `install.sh` writes, and handed to the runner as a second argument). Enforcement never lowers what is required; it moves where the portable half runs.

## Trust model

Anything in the pushed tree, and anything pushed to `refs/evidence/*`, is untrusted data. What is trusted lives outside the
candidate and is root-owned on the Pi:

| Trusted item | Where | Who can change it |
|---|---|---|
| Verifier and release runner | `/usr/local/lib/pi-hub/pi-hub-release-incoming` and `pi-hub-evidence` | Installed by the previous live release or `install.sh` |
| Runner public keys | `/etc/pi-hub/validation/allowed_signers` (OpenSSH format, one principal per runner) | root, by hand, on the Pi |
| Policy: repo, required suites, Pi-bound tests, runtime versions, maximum age | `/etc/pi-hub/validation/policy.json` | root, installed from the repo copy by `install.sh` |

The running hook judges the candidate, so a candidate cannot change the rules that judge it. Evidence is a detached
`ssh-keygen -Y sign` signature (namespace `pi-hub-validation`) over the exact bytes of the manifest. The private key never
leaves the runner and is never in a repository, an environment variable or a log. Git is only the transport: a ref proves
nothing, the signature does.

## The manifest (schema 1)

Written next to, never inside, the tree it describes: `refs/evidence/<commit>` holds one commit with `evidence.json` and
`evidence.json.sig`.

- `repo`, `commit`, `tree`, `clean` (true only when validated from `git archive <commit>` in an empty directory).
- `policy` (id, version, sha256 of the policy file used), `runner` (id, platform, python, node, pytest, xdist versions).
- `deps`: versions of the runtime packages the policy names (fastapi, starlette, uvicorn, pydantic, httpx, anyio, jinja2,
  requests, cryptography, pillow) as installed in the runner's test environment.
- `gates`: per required suite, `suite` id, `exit`, `seconds`, `counts` (passed, failed, skipped), and the skipped test files.
- `started`, `finished` (UTC), `outcome`.

## Verification (all must hold; any other result is "rejected" with the reasons listed)

1. The signature verifies against `allowed_signers`, and the signer's principal equals `runner.id`.
2. `repo` equals the policy's repo; `commit` equals the pushed commit; `tree` equals `git rev-parse <commit>^{tree}` computed
   on the Pi (the manifest's claim is never used); `clean` is true.
3. `policy.id`, `policy.version` and `policy.sha256` equal the installed policy's.
4. Every suite the policy requires is present, `exit` is 0 and `failed` is 0. An unknown extra suite is ignored; a missing or
   failed one rejects. A recorded failure is never read as permission to skip that test.
5. `deps` equals the Pi's installed versions for each named package. A newer pydantic on the runner than on the Pi rejects.
6. `finished` is not in the future and is within `max_age_s` of now; `finished` is not before `started`.
7. Every Pi-bound test file the policy names still exists in the candidate.
8. The candidate's diff from the live release touches none of: `deploy/pi-hub-release`, `deploy/pi-hub-evidence`,
   `deploy/validation/`, `deploy/install.sh`, `deploy/*.service`, `deploy/*.timer`, `deploy/caddy/`, `hub/auth.py`,
   `hub/gate.py`, `tests/gates.sh`, `tests/helpers/gates_plan.mjs`. Those changes always run the full Pi validation. Unknown
   paths default to full validation.

## What the Pi still runs when evidence is accepted (Stage 1)

The Pi-bound tests: `tests/test_caddy_lock.py`, `tests/test_caddy_streaming.py`, `tests/test_deploy_key.py`,
`tests/test_movies_mirror.py`, `tests/test_pi_lock.py`, `tests/test_stage3.py`, `tests/test_release.py`, `tests/test_release_recovery.py`, `tests/test_release_shadow.py` (they need Caddy with
the DuckDNS module, GNU rsync 3, or Linux behaviour; 14 of them skip off the Pi). Then the existing steps: install, atomic
switch, restart, health, `pi-hub-selfcheck.py --gate` (including the camera-override check). Nothing is skipped without
equivalent target evidence. The Mac and Windows run x86 or arm64 and Python 3.12; the Pi is aarch64 and Python 3.13, so a
runner's pass is not ARM proof. It is portable-logic proof, which the version check (5) and the Pi-bound set backstop.

## Shadow mode (this PR)

After the full Pi validation passes, the runner calls the verifier and prints and records `evidence: accepted` or
`evidence: rejected (reasons)`. The release outcome never depends on it. A run of representative releases compares the
verdicts; every discrepancy is investigated before enforcement.

`pi-hub-evidence qualify --log evidence-shadow.jsonl --manifests manifests/` is read-only diagnostic tooling: it says which observations
are internally complete, its results are provisional, and it enables nothing. Manifest completeness is not trusted provenance. It keeps
four things apart: the **raw verdict** as recorded; whether the **trust manifest is complete** (named for the commit, present on disk,
six lines of full SHA-256 hashes, its policy and signers hashes agreeing with the recorded `trust`); whether the **observation is
complete** (40-hex `sha` and `evidence_commit`, an integer `ts` between 2020 and 2100, a recognised verdict); and
**provisional_candidate**, true only when all three hold with the verdict `accepted`. Anything missing, unreadable or unparseable is
not a candidate. One manifest file NAME backs one observation (the first line the name is for; a byte-copy under another tag is not
caught, which is the unbound-hash limit below). A commit is provisional only if every recorded attempt is a candidate, and it counts
once however many attempts it has; a commit with both a candidate and a non-candidate attempt is listed in `disagreeing_commits`, a
discrepancy to investigate. Lines with no valid `sha` are counted in `unattributed_observations`, so a corrupted `sha` cannot hide a
flip-flop. The output carries a `note` saying so.

### Binding (schema 2)

Each new `evidence-shadow.jsonl` line keeps its existing fields and adds one nested `binding` object (`schema: 2`), written by the runner
only when the trust manifest was captured identically before and after verification and saved: `candidate_sha`, `candidate_tree`,
`evidence_commit`, `evidence_sha256`, `evidence_sig_sha256`, `verifier_sha256`, `runner_sha256`, `policy_version`, `policy_sha256`,
`signers_sha256`, `manifest_sha256` (the manifest file as saved), `attempt_id` (the manifest name without `.sha256`: the full commit
plus a unique suffix) and `full_validation`, which is the literal `passed` because `shadow_evidence` is reached only after the full Pi
validation passed. A manifest that could not be saved leaves no binding, so the line stays visible and does not qualify.

`qualify` adds, for a schema-2 line: the manifest is checked by position and content (line 1 hash equals `verifier_sha256`, basename
`pi-hub-evidence`; line 2 the runner, `pi-hub-release` or its hook copy `pi-hub-release-incoming`; line 3 the policy, `policy.json`, and its
first 16 hex equal the recorded trust; line 4 the signers, `allowed_signers`; line 5 `evidence.json`; line 6 `evidence.json.sig`);
`manifest_sha256` equals the SHA-256 of the file on disk; `candidate_sha` equals the line's `sha` and `evidence_commit` the line's;
`attempt_id` equals the manifest name stem; `full_validation` is exactly `passed`. Lines without a binding (the two real Pi records),
older schemas, partial or inconsistent bindings stay in the output with a reason and never qualify.

`qualify --gitdir G` (the Pi's bare repo) also re-derives the SHA-256 of `evidence.json` and `evidence.json.sig` from the
`evidence_commit` object and the candidate's tree sha, and compares them with the binding; a mismatch or an object that cannot be read
does not qualify. Without `--gitdir` the line is only provisional: it reports `independently_verified: false` and `readiness` counts those apart. Only `--gitdir` raises confidence, and nothing here enables enforcement.

### Trust snapshot before enforcement

`/etc/pi-hub/validation/policy.json`, `/etc/pi-hub/validation/allowed_signers` and `/usr/local/lib/pi-hub/pi-hub-evidence` are
writable by root and are re-read at every release; a root change between two releases is invisible to the later one. The runner already
keeps one manifest copy per attempt (full SHA-256 of all six inputs), and the binding now ties each log line to it. `qualify` adds the
read-only check: every qualifying observation in the log it is given (cut the log to a requalification window to scope it) is grouped by
its (verifier, policy, signers) tuple, and `readiness` reports `trust_inputs_changed` (the number of times the tuple differs from the
previous qualifying observation, in time order) and lists each distinct tuple with its first and last time. Per the owner's rule, a
material change to the verifier, trust policy or signer configuration requires an explicit requalification decision; `qualify` surfaces the
change and never decides it. Nothing is stored beyond what the runner already writes, and there is no new service or store.

### Adopted minimum readiness conditions (owner; minimum review conditions, not authorization to enable enforcement)

Before an enforcement-readiness assessment is even prepared: 20 distinct qualifying release revisions; at least 14 calendar days of
representative shadow observations; zero unresolved discrepancies between accepted off-Pi evidence and the full Pi validation; complete
and trustworthy evidence bindings; representative eligible change types; a successful forced-full-validation fallback; verified rollback
and interrupted-release recovery; independent security and release QA. Repeated attempts at the same revision do not count as extra
releases; releases are not manufactured to reach the count; expected protected-path rejections are excluded from the qualifying counts and
are not defects; a material change to the verifier, trust policy or signers requires an explicit requalification decision. When the
criteria are met, an enforcement-readiness assessment is presented for separate owner approval.

`qualify` prints a `readiness` object beside `summary`: the measurable facts (`distinct_provisional_revisions`, `span_days` between the first
and last qualifying `ts`, `trust_inputs_changed`, `independently_verified_observations`, `provisional_observations`), the minimums, the
distinct trust tuples, and `meets_minimums`, true only when revisions >= 20, span >= 14 days, no trust change, no disagreeing commit, and
every qualifying observation independently verified. The unmeasured conditions (change-type coverage, fallback, rollback and recovery,
discrepancy review, independent QA) need human evidence; `meets_minimums` is never a reason to enable anything and `qualify` emits no
enforcement switch.

## Rollback

Enforcement is one switch, `enforce` in `/etc/pi-hub/validation/policy.json`, default false. Setting it false, or deleting the
policy file, restores today's full run on the next push, with no service restart. `-o full-validation` does it for one push.
Removing the verifier call is a revert of the runner, which a release reinstalls atomically as it does today.

## Runner benchmark (1 Dec 2026, one run each, commit 4c1a9d5 plus this branch; not repeated, so no ranges yet)

Same source, the Pi's package versions (`deploy/validation/pi-runtime.txt`), four test workers, nothing else running.

| Runner | Python | JS tests | Python tests | Result |
|---|---|---|---|---|
| Pi (release 4c1a9d5, camera running, load 12 on 4 cores) | 3.13.5 | 105 s | 357 s | all pass |
| Mac arm64 native, `gates.sh --release` | 3.13 | 22 s | 43 s | 1018 and 2423 pass |
| Windows native (i7-12700F) | 3.12 (the only one installed) | 20 s | 237 s | JS: 4 fail; Python: 129 failed, 53 errors |
| Windows WSL2 Ubuntu (x86_64, 20 threads) | 3.13 | not run | 44 s | 2428 pass, 7 fail |

- Windows native cannot run the suite: the tests assume POSIX (bash scripts, paths, signals). It is not a candidate runner.
- WSL2 matches the Mac's speed. Its 7 failures are all tests that start `node`, which WSL lacks: the Ubuntu distro has no `libatomic1`, and installing it needs `sudo apt`. Until the owner decides to install it, WSL2 is not a complete runner.
- The Mac is the Stage 1 runner. Windows is a second runner only after that apt package and a user-level `uv` and Node under `~/validation`; waking Windows adds latency and is deferred until the Mac path works.
- None of these is ARM Linux with the Pi's kernel and libc: the verifier's version check and the Pi-bound tests remain the backstop.
- Leftovers, kept for repeat runs: `C:\validation` on Windows and `~/validation` in the Ubuntu distro (a `uv` binary, Node 26.13.1 with its checksum verified, a Python 3.13 environment). Nothing under `C:\LocalAI` was touched.

## Signing trust boundary (reviewed 2 Dec 2026)

What runs where on the Mac, and what each part can and cannot do.

| Part | Trust | Notes |
|---|---|---|
| Launcher (`gates.sh`, `gates_plan.mjs`) | Trusted copy in the trust directory | `--release-setup <rev>` copies them from a reviewed revision. `bash tests/gates.sh --release` run from any checkout re-executes the trust copy and refuses if none exists, so the commit being validated never supplies the code that signs. |
| Signer, policy, package versions, key | Trust directory (mode 700) | Never read from the candidate. The tests are denied the directory and `~/.ssh`. |
| The commit's tests | Untrusted | Run from `git archive` in `$work/cand` (source, HOME, TMPDIR, JUnit all inside it); logs, the gates record and the evidence are written outside it. |

Sandbox (`candidate_run`, macOS `sandbox-exec`): an allow-default profile with denies, because system files must stay readable for tests to run.

- **Files:** writes only under the work directory, `/dev/null`-style devices and `tmp.*` names in the per-user temp directory (the runner's own tests call `mktemp` with TMPDIR unset). Under `/Users` reads only the work directory, the validation venv, the interpreter it came from (including its symlink chain) and node; stat-only on their parent directories. The trust directory and `~/.ssh` are denied by real path, so a symlink or a changed `HOME`, `PI_HUB_EVIDENCE_KEY` or `PI_HUB_VALIDATION_HOME` reaches nothing. The environment is `env -i` with a throwaway HOME and TMPDIR.
- **Network:** outbound and bind only to localhost; unix sockets only inside the work directory (no ssh-agent, no launchd). The wildcard `(deny network*)` did not block outbound connections on this macOS, so each operation is named.
- **Processes:** the command gets its own session; anything still running after it ends is killed and fails the run (exit 98). A process that moves itself to another process group escapes this check.
- Tests for each of these are in `tests/test_release_isolation.py` (they run outside the sandbox; inside it they skip).

What this does not do. A commit's tests can still forge their own logs, JUnit report, exit status and collection (a conftest can skip or mark anything). The evidence therefore proves that the commit's own test command exited 0 in a matching environment, and protects against environment mistakes, transit tampering and credential theft. It is not protection against a malicious candidate, who has the same trust level as a commit that the Pi runs today. The sandbox is a denylist over macOS defaults, not a VM: kernel or `sandbox-exec` bugs, readable system files, and the Keychain through `securityd` are outside it. `sandbox-exec` is deprecated by Apple and may change.

## Where the release tests moved (policy v4, 3 Dec 2026)

`tests/test_release.py` (887 lines) was split so no test file is oversized. Every test keeps its name and parametrization (67 ids before
and after, identical once the file prefix is removed); the fake Pi they share is `tests/helpers_release.py`. The moved tests exercise the Pi's
release script, so all three modules are Pi-bound, and policy v4 names the two new ones beside `tests/test_release.py`. Nothing else in the
policy changed: `enforce` stays false, and the required commands, `min_passed` and `skip_ok_files` are as in v3. `suite_files`
(`tests/test_*.py`) already required every module to run.

| Old | New | Tests |
|---|---|---|
| `tests/test_release.py::test_a_second_release_while_one_runs_is_refused_and_changes_nothing`, `..._an_interrupted_release_leaves_the_running_one_and_no_litter`, `..._a_stale_test_folder_from_a_killed_release_is_swept_at_the_next_one`, `..._staged_files_that_changed_after_unpacking_stop_the_release`, `..._staged_files_are_reported_as_matching_on_a_good_release`, `..._without_the_verifier_the_staged_check_says_it_was_skipped`, `..._a_stop_while_the_new_app_starts_rolls_back_to_the_running_release`, `..._a_second_stop_during_recovery_does_not_cut_the_recovery_short` | `tests/test_release_recovery.py` | 8 |
| the `shadow_evidence`, trust-manifest and attempt-manifest tests (`test_shadow_evidence_*`, `test_a_failed_release_never_reaches_the_evidence_step`, `test_the_shadow_log_records_the_trust_files_it_judged_with`, `test_the_release_keeps_full_hashes_of_the_trust_files_it_judged_with`, `test_a_manifest_that_cannot_be_written_...`, `test_changed_trust_inputs_are_not_attributed_to_the_verdict`, `test_failed_manifest_publication_removes_partial_file`, `test_retried_release_keeps_both_attempt_manifests`, `test_missing_signature_does_not_create_a_manifest_...`, `test_the_timing_line_is_also_kept_on_the_pi`) | `tests/test_release_shadow.py` | 13 |
| everything else (deployment lifecycle, gate, reports, timing) | `tests/test_release.py` | 46 |

The installed policy (v3 on the Pi and in the Mac trust directory) governs a candidate until v4 is installed through a full-validation release.

### The shell the release tests run under (added with the binding change)
`deploy/pi-hub-release` is `set -euo pipefail` and runs on the Pi's bash 5. There a bare `local x` is unset, so expanding it on a path that never assigned it aborts the release; macOS's bash 3.2 treats it as empty, and a defect of exactly that kind (the shadow step's `folder`) passed every test written on the Mac. So the release tests (`tests/helpers_release.py`, `release_bash()`) run the script under bash 5 or newer and refuse an older one (set `PI_HUB_TEST_BASH` for a bash off the usual paths); `tests/gates.sh --release` checks for one before it validates anything and passes it to the sandboxed tests (`PI_HUB_VALIDATION_BASH` names one). `test_no_shadow_evidence_failure_can_stop_a_release_that_passed_its_full_validation` runs nine shadow-step failure and outcome cases under it; the declaration check beside it is supplementary. Neither the shadow step nor this check changes the release outcome or enables enforcement.

### Validation compatibility: user identity and privilege-dependent behaviour (3 Dec 2026)
The Pi's release runs its tests as **root**; the Mac's runner and hosted CI run them as an ordinary user. The environment that already has to match (Python and package versions, umask 0002, `LANG=en_GB.UTF-8`, bash 5) therefore also includes the effective user, because filesystem permissions bind an ordinary user and not root. The first release of the shadow-binding change failed on the Pi for exactly this: a test made a signature unreadable with `chmod 0`, which root reads anyway, so the case passed on the Mac and failed on the Pi (fc883b5, 3 Dec 2026, fixed in #448 by removing the file instead). Rules for a test that depends on a permission: do not rely on a mode bit to deny access (root ignores it) — remove, replace or make the thing absent instead; if the behaviour genuinely differs by user (as `tests/test_release_evidence.py` does with `os.getuid()`), branch on it and cover both branches; mode bits a test asserts on files the code under test creates are fine, they do not depend on the user. This is a compatibility note, not a new check: the verifier does not yet record the effective user in the evidence environment, and doing so would be a change to the verifier and so a requalification decision for the owner.
