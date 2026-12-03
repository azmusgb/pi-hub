"""Release validation evidence (docs/superpowers/specs/2026-12-01-release-validation-evidence.md): the verifier accepts
exactly one thing, and every other state (absent, forged, stale, partial, for another tree) is a rejection."""
import copy
import hashlib
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "deploy/pi-hub-evidence"
# The verifier has no .py suffix (it is installed as a command), so give the loader the source explicitly.
loader = importlib.machinery.SourceFileLoader("pi_hub_evidence", str(SRC))
spec = importlib.util.spec_from_loader("pi_hub_evidence", loader)
ev = importlib.util.module_from_spec(spec)
loader.exec_module(ev)

if not shutil.which("ssh-keygen"):
    pytest.skip("needs ssh-keygen", allow_module_level=True)
NOW = 1_800_000_000.0
ISO = lambda t: __import__("datetime").datetime.fromtimestamp(t, __import__("datetime").timezone.utc).isoformat()
DEPS = {"fastapi": "0.115.11", "starlette": "0.46.1", "uvicorn": "0.32.0", "pydantic": "2.10.6", "httpx": "0.28.1",
        "anyio": "4.8.0", "jinja2": "3.1.6", "requests": "2.32.3", "cryptography": "43.0.0", "pillow": "11.1.0", "icalendar": "6.0.1", "qrcode": "8.2",
        "recurring-ical-events": "3.3.3"}
POLICY = json.loads((ROOT / "deploy/validation/policy.json").read_text())
PY_FILES = ["tests/test_caddy_lock.py", "tests/test_caddy_streaming.py", "tests/test_deploy_key.py", "tests/test_movies_mirror.py",
            "tests/test_pi_lock.py", "tests/test_stage3.py", "tests/test_release.py", "tests/test_release_isolation.py"]
GATES = {"pytest:tests": {"exit": 0, "seconds": 80, "counts": {"passed": 2390, "failed": 0, "skipped": 14},
                          "command": POLICY["required_commands"]["pytest:tests"], "files_run": PY_FILES},
         "node:tests/*.mjs": {"exit": 0, "seconds": 20, "counts": {"passed": 1017, "failed": 0, "skipped": 0},
                              "command": POLICY["required_commands"]["node:tests/*.mjs"], "files_run": ["tests/probe.mjs"]}}


def sh(*cmd, cwd=None, **kw):
    return subprocess.run(cmd, cwd=cwd, check=True, capture_output=True, text=True, **kw).stdout.strip()


def keygen(path):
    sh("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", str(path))
    return Path(str(path) + ".pub").read_text().split()[:2]


class Env:
    pass


def make_env(tmp_path):
    e = Env()
    e.tmp = tmp_path
    bare = tmp_path / "bare.git"
    work = tmp_path / "work"
    sh("git", "init", "-q", "--bare", str(bare))
    sh("git", "init", "-q", str(work))
    for k, v in (("user.email", "t@t"), ("user.name", "t")):
        sh("git", "config", k, v, cwd=work)
    for f in ("tests/test_caddy_lock.py", "tests/test_caddy_streaming.py", "tests/test_deploy_key.py", "tests/test_movies_mirror.py",
              "tests/test_pi_lock.py", "tests/test_stage3.py", "tests/test_release.py", "tests/test_release_isolation.py", "tests/probe.mjs", "hub/app.py"):
        (work / f).parent.mkdir(parents=True, exist_ok=True)
        (work / f).write_text("x = 1\n")
    sh("git", "add", "-A", cwd=work)
    sh("git", "commit", "-qm", "live", cwd=work)
    e.live = sh("git", "rev-parse", "HEAD", cwd=work)
    (work / "hub/app.py").write_text("x = 2\n")
    sh("git", "commit", "-qam", "candidate", cwd=work)
    e.commit = sh("git", "rev-parse", "HEAD", cwd=work)
    sh("git", "push", "-q", str(bare), "HEAD:refs/heads/main", cwd=work)
    e.work, e.bare = work, str(bare)
    e.policy = tmp_path / "policy.json"
    shutil.copy(ROOT / "deploy/validation/policy.json", e.policy)
    e.policy.chmod(0o644)  # the trust check rejects group-writable files; the Pi's login umask is 0002
    e.key = tmp_path / "runner"
    kind, blob = keygen(e.key)
    e.signers = tmp_path / "allowed_signers"
    e.signers.write_text(f'mac-test namespaces="{ev.NAMESPACE}" {kind} {blob}\n')
    e.signers.chmod(0o644)
    e.out = tmp_path / "out"
    return e


@pytest.fixture(params=[0o022, 0o002], ids=["umask022", "umask002"])
def env(tmp_path, request):
    # The Pi's login umask is 0002 and the Mac's 0022: the trust check must hold under both, so the fixtures set their own modes.
    old = os.umask(request.param)
    try:
        yield make_env(tmp_path)
    finally:
        os.umask(old)


def build(e, edit=None, runner="mac-test", key=None, commit=None, clean=True, gates=None, deps=None, started=NOW - 200, finished=NOW - 100):
    """Make evidence the way a runner does, optionally editing the manifest before it is signed."""
    gf, ef = e.tmp / "gates.json", e.tmp / "env.json"
    gf.write_text(json.dumps(GATES if gates is None else gates))
    ef.write_text(json.dumps({"platform": "darwin-arm64", "python": "3.12.0", "node": "v22", "tools": {}, "deps": DEPS if deps is None else deps}))
    args = ["make", "--gitdir", e.bare, "--commit", commit or e.commit, "--policy", str(e.policy), "--gates", str(gf), "--env", str(ef),
            "--runner", runner, "--key", str(key or e.key), "--out", str(e.out), "--started", ISO(started), "--finished", ISO(finished)]
    if clean:
        args.append("--clean")
    assert ev.main(args) == 0
    path = e.out / "evidence.json"
    if edit:
        m = json.loads(path.read_bytes())
        edit(m)
        path.write_bytes(ev.canonical(m))
        (e.out / "evidence.json.sig").unlink()
        sh("ssh-keygen", "-Y", "sign", "-f", str(key or e.key), "-n", ev.NAMESPACE, str(path))
    return path


def check(e, commit=None, live=None, evidence=None, sig=None, installed=None, now=NOW, policy=None):
    a = SimpleNamespace(gitdir=e.bare, commit=commit or e.commit, policy=str(policy or e.policy),
                        evidence=str(evidence or e.out / "evidence.json"), sig=str(sig or e.out / "evidence.json.sig"),
                        signers=str(e.signers), live_commit=live or e.live, trust_uid=os.getuid())
    return ev.verify(a, now=now, installed=DEPS if installed is None else installed)


def rejected(res, *words):
    assert res["accepted"] is False, res
    text = " ".join(res["reasons"]).lower()
    for w in words:
        assert w in text, (w, res)


def test_valid_evidence_is_accepted(env):
    build(env)
    res = check(env)
    assert res == {"accepted": True, "runner": "mac-test", "reasons": []}


def test_missing_evidence_is_rejected(env):
    rejected(check(env), "missing")


def test_a_modified_manifest_fails_the_signature(env):
    p = build(env)
    p.write_bytes(p.read_bytes().replace(b"2390", b"9999"))
    rejected(check(env), "signature")


def test_an_unknown_runner_is_rejected(env):
    other = env.tmp / "other"
    keygen(other)
    build(env, key=other)
    rejected(check(env), "signature")


def test_a_runner_signing_as_another_runner_is_rejected(env):
    build(env, runner="windows-test")
    rejected(check(env), "not the runner it names")


def test_a_key_listed_for_another_namespace_is_rejected(env):
    kind, blob = env.signers.read_text().split()[2:4]
    env.signers.write_text(f'mac-test namespaces="git" {kind} {blob}\n')
    build(env)
    rejected(check(env), "signature")


def test_wrong_repo_is_rejected(env):
    build(env, edit=lambda m: m.update(repo="someone/else"))
    rejected(check(env), "repo")


def test_evidence_for_another_commit_is_rejected(env):
    build(env, commit=env.live)
    rejected(check(env), "different commit")


def test_a_forged_tree_in_signed_evidence_is_rejected(env):
    build(env, edit=lambda m: m.update(tree="0" * 40))
    rejected(check(env), "different tree")


def test_source_modified_after_validation_is_rejected(env):
    build(env)
    (env.work / "hub/app.py").write_text("x = 3\n")
    sh("git", "commit", "-qam", "changed after", cwd=env.work)
    sh("git", "push", "-q", env.bare, "HEAD:refs/heads/main", cwd=env.work)
    rejected(check(env, commit=sh("git", "rev-parse", "HEAD", cwd=env.work)), "different commit")


def test_a_dirty_validation_tree_is_rejected(env):
    build(env, clean=False)
    rejected(check(env), "not clean")


@pytest.mark.parametrize("suite", ["pytest:tests", "node:tests/*.mjs"])
def test_a_missing_required_suite_is_rejected(env, suite):
    build(env, gates={k: v for k, v in GATES.items() if k != suite})
    rejected(check(env), "missing", suite.lower())


def test_a_failed_required_suite_is_never_permission_to_skip_it(env):
    bad = copy.deepcopy(GATES)
    bad["node:tests/*.mjs"].update(exit=1, counts={"passed": 1000, "failed": 17, "skipped": 0})
    build(env, gates=bad)
    rejected(check(env), "failed", "validation did not pass")


def test_a_suite_that_ran_no_tests_is_rejected(env):
    empty = copy.deepcopy(GATES)
    empty["pytest:tests"]["counts"] = {"passed": 0, "failed": 0, "skipped": 0}
    build(env, gates=empty)
    rejected(check(env), "below the floor")


def test_a_different_policy_version_is_rejected(env):
    build(env, edit=lambda m: m["policy"].update(version=POLICY["version"] + 1))
    rejected(check(env), "different version")


def test_a_policy_changed_since_validation_is_rejected(env):
    build(env)
    p = json.loads(env.policy.read_text())
    p["max_age_s"] = 10 ** 9
    env.policy.write_text(json.dumps(p))
    rejected(check(env), "policy contents differ")


def test_a_changed_dependency_version_is_rejected(env):
    build(env, deps={**DEPS, "pydantic": "2.14.1"})
    rejected(check(env), "pydantic")


def test_a_package_missing_on_the_pi_is_rejected(env):
    build(env)
    rejected(check(env, installed={**DEPS, "pillow": None}), "pillow")


def test_malformed_evidence_is_rejected(env):
    build(env)
    p = env.out / "evidence.json"
    p.write_bytes(b"not json")
    (env.out / "evidence.json.sig").unlink()
    sh("ssh-keygen", "-Y", "sign", "-f", str(env.key), "-n", ev.NAMESPACE, str(p))
    rejected(check(env), "not valid json")


def test_evidence_of_the_wrong_shape_is_rejected(env):
    build(env, edit=lambda m: m.update(gates=[], schema=1))
    rejected(check(env), "malformed")


def test_stale_evidence_is_rejected(env):
    build(env)
    rejected(check(env, now=NOW + 10 ** 7), "older")


def test_evidence_from_the_future_is_rejected(env):
    build(env, started=NOW + 5000, finished=NOW + 6000)
    rejected(check(env), "future")


def test_a_protected_path_always_runs_the_full_validation(env):
    (env.work / "deploy").mkdir()
    (env.work / "deploy/pi-hub-release").write_text("#!/bin/bash\n")
    sh("git", "add", "-A", cwd=env.work)
    sh("git", "commit", "-qm", "touch the runner", cwd=env.work)
    sh("git", "push", "-q", env.bare, "HEAD:refs/heads/main", cwd=env.work)
    commit = sh("git", "rev-parse", "HEAD", cwd=env.work)
    build(env, commit=commit)
    rejected(check(env, commit=commit), "pi-hub-release", "full validation")


def test_an_unknown_running_release_is_rejected(env):
    build(env)
    rejected(check(env, live="unknown"), "running release")


def test_a_pi_bound_test_removed_by_the_candidate_is_rejected(env):
    sh("git", "rm", "-q", "tests/test_stage3.py", cwd=env.work)
    sh("git", "commit", "-qm", "drop a Pi-bound test", cwd=env.work)
    sh("git", "push", "-q", env.bare, "HEAD:refs/heads/main", cwd=env.work)
    commit = sh("git", "rev-parse", "HEAD", cwd=env.work)
    build(env, commit=commit)
    rejected(check(env, commit=commit), "test_stage3")


def test_an_unreadable_policy_is_rejected(env):
    build(env)
    rejected(check(env, policy=env.tmp / "absent.json"), "policy")


def test_the_cli_exits_nonzero_and_names_the_reason(env, capsys):
    path = build(env)
    path.write_bytes(path.read_bytes() + b" ")
    capsys.readouterr()  # drop what `make` printed
    code = ev.main(["verify", "--gitdir", env.bare, "--commit", env.commit, "--evidence", str(path),
                    "--sig", str(env.out / "evidence.json.sig"), "--signers", str(env.signers), "--policy", str(env.policy),
                    "--live-commit", env.live, "--trust-uid", str(os.getuid())])
    out = json.loads(capsys.readouterr().out)
    assert code == 1 and out["accepted"] is False and "signature" in out["reasons"][0]


def test_the_cli_defaults_to_root_owned_trust_files(env, capsys):
    build(env)
    capsys.readouterr()
    code = ev.main(["verify", "--gitdir", env.bare, "--commit", env.commit, "--evidence", str(env.out / "evidence.json"),
                    "--sig", str(env.out / "evidence.json.sig"), "--signers", str(env.signers), "--policy", str(env.policy),
                    "--live-commit", env.live])
    out = json.loads(capsys.readouterr().out)
    # The release runs these tests as root on the Pi: root-owned trust files must pass the default check. Whether the rest of
    # the evidence is accepted depends on the host's clock and packages (NOW and DEPS are fixtures), so only the trust reason counts.
    if os.getuid() == 0:
        assert not any("trusted user" in r for r in out["reasons"])
    else:
        assert code == 1 and "trusted user" in out["reasons"][0]


def test_counts_come_from_the_logs_and_a_run_with_no_summary_counts_zero(tmp_path, capsys):
    (tmp_path / "py.log").write_text("....\n2 failed, 2388 passed, 14 skipped, 780 warnings in 80.19s (0:01:20)\n\n-- Docs: https://docs.pytest.org\n  warnings.warn(\n")
    (tmp_path / "node.log").write_text("ℹ tests 1017\nℹ pass 1017\nℹ fail 0\nℹ skipped 0\n")
    (tmp_path / "py.xml").write_text('<testsuites><testsuite><testcase classname="tests.test_a" name="x"/>'
                                     '<testcase classname="tests.test_b.TestK" name="y"/><testcase classname="other.test_c" name="z"/></testsuite></testsuites>')
    (tmp_path / "node.xml").write_text('<testsuites><testcase name="n" classname="test" file="/Users/x/pi-hub/tests/test_n.mjs"/>'
                                       '<testcase name="m" classname="test" file="/elsewhere/not-tests.mjs"/></testsuites>')
    args = ["gates", "--node-log", str(tmp_path / "node.log"), "--node-exit", "0", "--node-secs", "20", "--node-junit", str(tmp_path / "node.xml"),
            "--node-cmd", "N", "--pytest-log", str(tmp_path / "py.log"), "--pytest-exit", "1", "--pytest-secs", "80",
            "--pytest-junit", str(tmp_path / "py.xml"), "--pytest-cmd", "P"]
    assert ev.main(args) == 0
    g = json.loads(capsys.readouterr().out)
    assert g["pytest:tests"]["counts"] == {"passed": 2388, "failed": 2, "skipped": 14}
    assert g["node:tests/*.mjs"]["counts"] == {"passed": 1017, "failed": 0, "skipped": 0}
    assert g["pytest:tests"]["files_run"] == ["tests/test_a.py", "tests/test_b.py"], "only tests/test_*.py modules count"
    assert g["node:tests/*.mjs"]["files_run"] == ["tests/test_n.mjs"]
    assert (g["pytest:tests"]["command"], g["node:tests/*.mjs"]["command"]) == ("P", "N")
    args[args.index(str(tmp_path / "py.log"))] = str(tmp_path / "absent.log")
    args[args.index(str(tmp_path / "py.xml"))] = str(tmp_path / "absent.xml")
    ev.main(args)
    g = json.loads(capsys.readouterr().out)
    assert g["pytest:tests"]["counts"] == {"passed": 0, "failed": 0, "skipped": 0} and g["pytest:tests"]["files_run"] == []


# --- a run that did not cover everything is rejected (incomplete collection, omitted tests, a different command)
def test_a_suite_run_with_a_narrowing_flag_is_rejected(env):
    narrowed = copy.deepcopy(GATES)
    narrowed["pytest:tests"]["command"] += " -k fast"
    build(env, gates=narrowed)
    rejected(check(env), "different command")


def test_a_run_below_the_policys_test_count_floor_is_rejected(env):
    few = copy.deepcopy(GATES)
    few["pytest:tests"]["counts"] = {"passed": 120, "failed": 0, "skipped": 0}
    build(env, gates=few)
    rejected(check(env), "below the floor")


def test_a_test_file_that_did_not_run_is_rejected(env):
    skipped = copy.deepcopy(GATES)
    skipped["pytest:tests"]["files_run"] = [f for f in PY_FILES if f != "tests/test_stage3.py"]
    build(env, gates=skipped)
    rejected(check(env), "did not run tests/test_stage3.py")


def test_a_suite_with_no_record_of_its_files_is_rejected(env):
    blind = copy.deepcopy(GATES)
    blind["node:tests/*.mjs"]["files_run"] = []
    build(env, gates=blind)
    rejected(check(env), "no record of which files ran")


def test_a_test_file_added_after_the_run_is_caught_when_it_is_not_in_the_evidence(env):
    build(env)
    (env.work / "tests/test_new.py").write_text("x = 1\n")
    sh("git", "add", "-A", cwd=env.work)
    sh("git", "commit", "-qm", "a new test file", cwd=env.work)
    sh("git", "push", "-q", env.bare, "HEAD:refs/heads/main", cwd=env.work)
    commit = sh("git", "rev-parse", "HEAD", cwd=env.work)
    build(env, commit=commit)  # evidence for that commit, but its files_run lacks the new file
    rejected(check(env, commit=commit), "did not run tests/test_new.py")


# --- the trust files themselves
def test_a_policy_anyone_can_write_is_rejected(env):
    build(env)
    env.policy.chmod(0o666)
    rejected(check(env), "written by others")


def test_a_signers_file_owned_by_someone_else_is_rejected(env):
    build(env)
    res = check(env)
    assert res["accepted"], res
    env.signers.chmod(0o664)
    rejected(check(env), "written by others")


def test_a_trust_file_owned_by_another_user_is_rejected(env):
    build(env)
    import types
    args = types.SimpleNamespace(gitdir=env.bare, commit=env.commit, policy=str(env.policy), evidence=str(env.out / "evidence.json"),
                                 sig=str(env.out / "evidence.json.sig"), signers=str(env.signers), live_commit=env.live, trust_uid=os.getuid() + 1)
    rejected(ev.verify(args, now=NOW, installed=DEPS), "trusted user")


# --- the staged tree the Pi tested is the tree the commit holds
def staged(env, **kw):
    d = env.tmp / "staged"
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir()
    sh("git", "--git-dir", env.bare, "archive", env.commit, "-o", str(env.tmp / "s.tar"))
    sh("tar", "-xf", str(env.tmp / "s.tar"), "-C", str(d))
    return d


def test_an_untouched_staged_tree_passes(env):
    d = staged(env)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert ok and "(0 allowed extra)" in why, why


@pytest.mark.parametrize("extra", ["out.log", "hub/helper.py", "hub/evil.pth", "hub/native.so", "run.sh", "hub/__pycache__/x.pyc",
                                   ".pytest_cache/v", ".git/config", "node_modules/x.js"])
def test_any_file_the_commit_does_not_track_fails_the_staged_check(env, extra):
    d = staged(env)
    (d / extra).parent.mkdir(parents=True, exist_ok=True)
    (d / extra).write_text("x")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and f"{extra} (not in the commit)" in why, why


def test_an_executable_extra_is_not_excused_by_its_mode_or_name(env):
    d = staged(env)
    (d / "docs").mkdir()
    (d / "docs/readme.txt").write_text("#!/bin/sh\n")
    (d / "docs/readme.txt").chmod(0o755)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "docs/readme.txt (not in the commit)" in why


def test_only_a_policy_named_extra_is_allowed_and_it_is_counted(env):
    d = staged(env)
    (d / "build").mkdir()
    (d / "build/stamp.txt").write_text("1")
    (d / "build/other.txt").write_text("1")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d), ["build/stamp.txt"])
    assert not ok and "build/other.txt" in why and "build/stamp.txt" not in why
    (d / "build/other.txt").unlink()
    ok, why = ev.verify_staged(env.bare, env.commit, str(d), ["build/stamp.txt"])
    assert ok and "(1 allowed extra)" in why


def test_a_tracked_file_replaced_by_a_symlink_to_identical_bytes_is_caught(env):
    d = staged(env)
    real = d / "hub/app.py"
    elsewhere = env.tmp / "elsewhere.py"
    elsewhere.write_bytes(real.read_bytes())
    real.unlink()
    real.symlink_to(elsewhere)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "hub/app.py (type)" in why, why


def test_a_directory_replaced_by_a_symlink_is_not_followed(env):
    d = staged(env)
    moved = env.tmp / "moved-tests"
    shutil.move(str(d / "tests"), str(moved))
    (d / "tests").symlink_to(moved)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "tests/probe.mjs (missing)" in why, why


def test_a_symlink_the_commit_does_not_track_fails(env):
    d = staged(env)
    (d / "link").symlink_to("/etc/passwd")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "link (not in the commit)" in why


def test_a_fifo_fails_and_is_never_opened(env):
    d = staged(env)
    os.mkfifo(d / "pipe")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "pipe (special file)" in why
    (d / "pipe").unlink()
    (d / "hub/app.py").unlink()
    os.mkfifo(d / "hub/app.py")  # a tracked path that is a FIFO would block a plain open() forever
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "hub/app.py (special file)" in why


@pytest.mark.parametrize("bits,label", [(0o4755, "unsafe mode"), (0o2755, "unsafe mode"), (0o666, "unsafe mode")])
def test_setuid_setgid_and_world_writable_tracked_files_fail(env, bits, label):
    d = staged(env)
    (d / "hub/app.py").chmod(bits)
    if (d / "hub/app.py").stat().st_mode & 0o7777 != bits:
        pytest.skip("this environment (the validation sandbox) does not let a file take setuid or setgid bits")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and f"hub/app.py ({label})" in why, why


def test_a_hard_linked_tracked_file_fails(env):
    d = staged(env)
    os.link(d / "hub/app.py", env.tmp / "alias.py")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "hub/app.py (hard link)" in why, why


def test_a_world_writable_directory_fails(env):
    d = staged(env)
    (d / "hub").chmod(0o777)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "hub (world-writable directory)" in why


def test_a_staging_directory_that_cannot_be_read_is_not_a_pass(env):
    ok, why = ev.verify_staged(env.bare, env.commit, str(env.tmp / "absent-dir"))
    assert not ok and "unreadable" in why


def test_a_tracked_symlink_is_compared_by_its_target(env):
    work = env.work
    (work / "hub/link").symlink_to("app.py")
    sh("git", "add", "-A", cwd=work)
    sh("git", "commit", "-qm", "link", cwd=work)
    commit = sh("git", "rev-parse", "HEAD", cwd=work)
    sh("git", "push", "-q", env.bare, "HEAD:refs/heads/main", cwd=work)
    d = env.tmp / "staged-link"
    d.mkdir()
    sh("git", "--git-dir", env.bare, "archive", commit, "-o", str(env.tmp / "l.tar"))
    sh("tar", "-xf", str(env.tmp / "l.tar"), "-C", str(d))
    assert ev.verify_staged(env.bare, commit, str(d))[0]
    (d / "hub/link").unlink()
    (d / "hub/link").symlink_to("/etc/passwd")
    ok, why = ev.verify_staged(env.bare, commit, str(d))
    assert not ok and "hub/link" in why


def test_the_cli_reads_allowed_extras_from_the_policy_and_fails_on_an_unreadable_one(env, capsys):
    d = staged(env)
    (d / "gen.txt").write_text("x")
    base = ["verify-staged", "--gitdir", env.bare, "--commit", env.commit, "--dir", str(d)]
    assert ev.main(base) == 1
    pol = env.tmp / "p.json"
    pol.write_text(json.dumps({"staged_allowed_extra": ["gen.txt"]}))
    assert ev.main(base + ["--policy", str(pol)]) == 0
    assert ev.main(base + ["--policy", str(env.tmp / "missing.json")]) == 1
    assert "could not read the policy" in capsys.readouterr().out


def test_a_modified_staged_file_is_caught(env):
    d = staged(env)
    (d / "hub/app.py").write_text("x = 99\n")
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "hub/app.py" in why


def test_a_missing_staged_file_is_caught(env):
    d = staged(env)
    (d / "tests/test_stage3.py").unlink()
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "test_stage3.py (missing)" in why


def test_a_changed_executable_bit_is_caught(env):
    d = staged(env)
    (d / "hub/app.py").chmod(0o755)
    ok, why = ev.verify_staged(env.bare, env.commit, str(d))
    assert not ok and "(mode)" in why


def test_staging_that_cannot_be_checked_is_not_a_pass(env):
    ok, why = ev.verify_staged(str(env.tmp / "no-such.git"), env.commit, str(env.tmp))
    assert not ok


def test_a_module_skipped_whole_counts_only_when_the_policy_names_it(env):
    listed, unlisted = "tests/test_release_isolation.py", "tests/test_stage3.py"
    for skipped_file, accepted in ((listed, True), (unlisted, False)):
        g = copy.deepcopy(GATES)
        g["pytest:tests"]["files_run"] = [f for f in PY_FILES if f != skipped_file]
        g["pytest:tests"]["files_skipped"] = [skipped_file]
        build(env, gates=g)
        res = check(env)
        assert res["accepted"] is accepted, res
        if not accepted:
            rejected(res, f"did not run {skipped_file}")


def test_a_skipped_file_list_that_is_not_a_list_is_ignored(env):
    g = copy.deepcopy(GATES)
    g["pytest:tests"]["files_run"] = [f for f in PY_FILES if f != "tests/test_release_isolation.py"]
    g["pytest:tests"]["files_skipped"] = "tests/test_release_isolation.py"
    build(env, gates=g)
    rejected(check(env), "did not run tests/test_release_isolation.py")


def test_junit_reports_a_module_skipped_whole(tmp_path):
    xml = tmp_path / "j.xml"
    xml.write_text('<testsuites><testsuite><testcase classname="" name="tests.test_release_isolation" time="0"><skipped message="collection skipped">x</skipped></testcase>'
                   '<testcase classname="tests.test_stage3" name="test_a" time="0"/>'
                   '<testcase classname="" name="tests.test_odd.extra" time="0"><skipped/></testcase></testsuite></testsuites>')
    assert ev.junit_skipped_modules(str(xml)) == ["tests/test_release_isolation.py"]
    assert ev.junit_files(str(xml), "pytest") == ["tests/test_stage3.py"]
    assert ev.junit_skipped_modules(str(tmp_path / "absent.xml")) == []


def test_the_manifest_lists_full_hashes_in_the_order_given(tmp_path):
    a, b = tmp_path / 'a', tmp_path / 'b'
    a.write_bytes(b'one')
    b.write_bytes(b'')
    out = ev.manifest([str(b), str(a)]).splitlines()
    assert out == [f'{hashlib.sha256(b"").hexdigest()}  {b}', f'{hashlib.sha256(b"one").hexdigest()}  {a}']
    assert all(len(l.split('  ')[0]) == 64 for l in out)


def test_a_manifest_with_an_unreadable_or_missing_file_is_refused(tmp_path):
    good = tmp_path / 'good'
    good.write_text('x')
    with pytest.raises(ev.Reject, match='cannot read'):
        ev.manifest([str(good), str(tmp_path / 'absent')])
    with pytest.raises(ev.Reject, match='cannot read'):
        ev.manifest([str(tmp_path)])  # a directory is not a file
    with pytest.raises(ev.Reject, match='no files'):
        ev.manifest([])


def test_manifest_refuses_special_files_and_ambiguous_paths(tmp_path):
    import os
    good = tmp_path / 'good'
    good.write_bytes(b'good')
    link = tmp_path / 'link'
    link.symlink_to(good)
    fifo = tmp_path / 'fifo'
    os.mkfifo(fifo)
    for path in (link, fifo):
        with pytest.raises(ev.Reject, match='cannot read'):
            ev.manifest([str(path)])
    strange = tmp_path / 'line\nbreak'
    strange.write_bytes(b'x')
    with pytest.raises(ev.Reject, match='unsafe manifest path'):
        ev.manifest([str(strange)])


# --- shadow qualification (ENG-03): diagnostic only; the raw verdict is not the same as being internally complete ---
SHA, EVC = "a" * 40, "b" * 40


def _manifest_text():
    return "".join(f"{c * 64}  /f{i}\n" for i, c in enumerate("123456"))


def _shadow(tmp_path, records, manifests=None):
    """Write a log (dicts or raw strings) and manifest files (default: a good one per name; {} for none); run qualify()."""
    if manifests is None:
        manifests = {r["manifest"]: _manifest_text() for r in records if isinstance(r, dict) and r.get("manifest")}
    mdir = tmp_path / "manifests"
    mdir.mkdir(exist_ok=True)
    for name, text in manifests.items():
        (mdir / name).write_text(text)
    log = tmp_path / "evidence-shadow.jsonl"
    log.write_text("".join((r if isinstance(r, str) else json.dumps(r)) + "\n" for r in records))
    return ev.qualify(str(log), str(mdir))


def _rec(**kw):
    trust = " ".join(l[:16] for l in _manifest_text().splitlines()[2:4])
    r = {"sha": SHA, "verdict": "accepted", "detail": "", "trust": trust, "evidence_commit": EVC,
         "manifest": f"{SHA}.AbCd1234.sha256", "ts": 1_800_000_000}
    r.update(kw)
    return r


def _one(tmp_path, rec, manifests=None):
    return _shadow(tmp_path, [rec], manifests)["observations"][0]


@pytest.mark.parametrize("verdict", ["accepted", "rejected"])
def test_only_accepted_with_a_complete_manifest_is_a_candidate(tmp_path, verdict):
    o = _one(tmp_path, _rec(verdict=verdict))
    assert o["raw_verdict"] == verdict and o["manifest_complete"]["ok"] and o["observation_complete"]["ok"]
    assert o["provisional_candidate"] == (verdict == "accepted")


def test_accepted_with_no_manifest_recorded_does_not_qualify(tmp_path):
    o = _one(tmp_path, _rec(manifest=None, trust=""))
    assert o["raw_verdict"] == "accepted" and not o["manifest_complete"]["ok"] and not o["provisional_candidate"]
    assert not _one(tmp_path, _rec(manifest=""))["provisional_candidate"]


def test_accepted_with_the_manifest_file_absent_or_named_for_another_commit_is_not_a_candidate(tmp_path):
    o = _one(tmp_path, _rec(), manifests={})
    assert "absent" in o["manifest_complete"]["reason"] and not o["provisional_candidate"]
    other = f"{'c' * 40}.AbCd1234.sha256"
    assert not _one(tmp_path, _rec(manifest=other), manifests={other: _manifest_text()})["provisional_candidate"]


def test_a_truncated_or_short_hash_manifest_does_not_qualify(tmp_path):
    name = _rec()["manifest"]
    full = _manifest_text()
    for bad in (full[:-1], full[:-70], full[:-2 * 71], full.replace("3" * 64, "3" * 63, 1), "", full + full):
        o = _one(tmp_path, _rec(), manifests={name: bad})
        assert not o["manifest_complete"]["ok"] and not o["provisional_candidate"], bad


def test_trust_prefix_that_disagrees_with_the_manifest_does_not_qualify(tmp_path):
    o = _one(tmp_path, _rec(trust="0" * 16 + " " + "4" * 16))
    assert "trust" in o["manifest_complete"]["reason"] and not _one(tmp_path, _rec(trust=""))["provisional_candidate"]


def test_a_manifest_that_is_a_symlink_does_not_qualify(tmp_path):
    rec = _rec()
    (tmp_path / "real").write_text(_manifest_text())
    (tmp_path / "manifests").mkdir()
    (tmp_path / "manifests" / rec["manifest"]).symlink_to(tmp_path / "real")
    assert not _shadow(tmp_path, [rec])["observations"][0]["provisional_candidate"]


@pytest.mark.parametrize("field,value", [("sha", None), ("sha", "abc"), ("evidence_commit", None), ("evidence_commit", "z" * 40),
                                          ("ts", None), ("ts", "1800000000"), ("ts", True), ("ts", 10**30), ("ts", 1_500_000_000), ("ts", 4_200_000_000), ("verdict", None), ("verdict", "maybe")])
def test_an_observation_with_a_missing_or_malformed_field_does_not_qualify(tmp_path, field, value):
    rec = _rec()
    rec[field] = value
    o = _one(tmp_path, rec)
    assert not o["observation_complete"]["ok"] and not o["provisional_candidate"]
    rec = _rec()
    del rec[field]
    assert not _one(tmp_path, rec)["provisional_candidate"]


def test_an_unparseable_log_line_is_kept_and_does_not_qualify(tmp_path):
    out = _shadow(tmp_path, ["{not json", "[1]", _rec()])
    assert [o["provisional_candidate"] for o in out["observations"]] == [False, False, True]
    assert out["observations"][0]["raw_verdict"] is None
    assert out["summary"]["observations"] == 3 and out["summary"]["provisional_observations"] == 1


def test_a_missing_log_is_an_error_and_qualifies_nothing(tmp_path):
    absent = str(tmp_path / "absent.jsonl")
    out = ev.qualify(absent, str(tmp_path))
    assert "error" in out and out["observations"] == [] and out["summary"]["provisional_commits"] == 0
    assert ev.main(["qualify", "--log", absent, "--manifests", str(tmp_path)]) == 1


ZERO = {"observations": 0, "provisional_observations": 0, "distinct_commits": 0, "provisional_commits": 0,
        "disagreeing_commits": 0, "unattributed_observations": 0}


def test_an_empty_log_has_an_empty_summary(tmp_path):
    out = _shadow(tmp_path, [])
    assert out["observations"] == [] and out["summary"] == ZERO and "provisional" in out["note"]


def test_repeated_attempts_for_one_commit_count_once(tmp_path):
    recs = [_rec(manifest=f"{SHA}.Try{i}.sha256", verdict=v) for i, v in enumerate(("rejected", "accepted", "accepted"))]
    recs.append(_rec(sha="d" * 40, manifest=f"{'d' * 40}.Zz1.sha256", verdict="rejected"))
    assert _shadow(tmp_path, recs)["summary"] == dict(ZERO, observations=4, distinct_commits=2, disagreeing_commits=1)


def test_qualify_cli_prints_json_with_a_provisional_note_and_leaves_inputs_alone(tmp_path, capsys):
    rec = _rec()
    log = tmp_path / "log.jsonl"
    log.write_text(json.dumps(rec) + "\n")
    (tmp_path / "m").mkdir()
    (tmp_path / "m" / rec["manifest"]).write_text(_manifest_text())
    before = log.read_bytes()
    assert ev.main(["qualify", "--log", str(log), "--manifests", str(tmp_path / "m")]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["summary"]["provisional_commits"] == 1 and out["note"].startswith("provisional:")
    assert log.read_bytes() == before


def test_one_manifest_name_backs_only_one_observation(tmp_path):
    rec = _rec()
    out = _shadow(tmp_path, [rec, rec])
    first, second = out["observations"]
    assert first["provisional_candidate"] and not second["provisional_candidate"]
    assert second["manifest_complete"] == {"ok": False, "reason": "manifest shared by another observation"}
    assert out["summary"]["provisional_observations"] == 0  # its commit has a non-candidate attempt


@pytest.mark.parametrize("order", [("rejected", "accepted"), ("accepted", "rejected")])
def test_a_flip_flopping_commit_is_a_discrepancy_not_a_pass(tmp_path, order):
    recs = [_rec(manifest=f"{SHA}.Try{i}.sha256", verdict=v) for i, v in enumerate(order)]
    assert _shadow(tmp_path, recs)["summary"] == dict(ZERO, observations=2, distinct_commits=1, disagreeing_commits=1)


def test_a_commit_whose_every_attempt_is_a_candidate_counts(tmp_path):
    out = _shadow(tmp_path, [_rec(manifest=f"{SHA}.Try{i}.sha256") for i in range(2)])
    assert out["summary"] == dict(ZERO, observations=2, provisional_observations=2, distinct_commits=1, provisional_commits=1)


def test_a_line_the_manifest_is_not_named_for_cannot_claim_it(tmp_path):
    thief = _rec(sha="c" * 40)  # names the owner's file, but the file is named for another commit
    out = _shadow(tmp_path, [thief, _rec()])
    assert not out["observations"][0]["provisional_candidate"] and out["observations"][1]["provisional_candidate"]
    assert out["summary"]["provisional_commits"] == 1 and out["summary"]["distinct_commits"] == 2 and out["summary"]["disagreeing_commits"] == 0


def test_lines_without_a_valid_sha_are_counted_so_they_cannot_hide_a_flip_flop(tmp_path):
    out = _shadow(tmp_path, [_rec(), "{not json", _rec(sha="zz")])
    assert out["summary"]["unattributed_observations"] == 2 and out["summary"]["provisional_commits"] == 1
