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

Known limit: manifest lines 1, 2, 5 and 6 (verifier, runner, evidence.json, evidence.json.sig) are not bound to the verified evidence,
because the log records no evidence hash. Only lines 3 and 4 (policy, signers) are cross-checked, through `trust`. Closing this needs
`deploy/pi-hub-release` to record an evidence hash; it is a follow-up, not part of this change.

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
