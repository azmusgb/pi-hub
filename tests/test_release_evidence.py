"""Release validation evidence (docs/superpowers/specs/2026-12-01-release-validation-evidence.md): the verifier accepts
exactly one thing, and every other state (absent, forged, stale, partial, for another tree) is a rejection."""
import copy
import importlib.machinery
import importlib.util
import json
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
GATES = {"pytest:tests": {"exit": 0, "seconds": 80, "counts": {"passed": 2390, "failed": 0, "skipped": 14}, "skipped_files": []},
         "node:tests/*.mjs": {"exit": 0, "seconds": 20, "counts": {"passed": 1017, "failed": 0, "skipped": 0}, "skipped_files": []}}


def sh(*cmd, cwd=None, **kw):
    return subprocess.run(cmd, cwd=cwd, check=True, capture_output=True, text=True, **kw).stdout.strip()


def keygen(path):
    sh("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", str(path))
    return Path(str(path) + ".pub").read_text().split()[:2]


class Env:
    pass


@pytest.fixture
def env(tmp_path):
    e = Env()
    e.tmp = tmp_path
    bare = tmp_path / "bare.git"
    work = tmp_path / "work"
    sh("git", "init", "-q", "--bare", str(bare))
    sh("git", "init", "-q", str(work))
    for k, v in (("user.email", "t@t"), ("user.name", "t")):
        sh("git", "config", k, v, cwd=work)
    for f in ("tests/test_caddy_lock.py", "tests/test_caddy_streaming.py", "tests/test_deploy_key.py", "tests/test_movies_mirror.py",
              "tests/test_pi_lock.py", "tests/test_stage3.py", "tests/test_release.py", "hub/app.py"):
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
    e.key = tmp_path / "runner"
    kind, blob = keygen(e.key)
    e.signers = tmp_path / "allowed_signers"
    e.signers.write_text(f'mac-test namespaces="{ev.NAMESPACE}" {kind} {blob}\n')
    e.out = tmp_path / "out"
    return e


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
                        signers=str(e.signers), live_commit=live or e.live)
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
    rejected(check(env), "ran no tests")


def test_a_different_policy_version_is_rejected(env):
    build(env, edit=lambda m: m["policy"].update(version=2))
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
                    "--live-commit", env.live])
    out = json.loads(capsys.readouterr().out)
    assert code == 1 and out["accepted"] is False and "signature" in out["reasons"][0]


def test_counts_come_from_the_logs_and_a_run_with_no_summary_counts_zero(tmp_path, capsys):
    (tmp_path / "py.log").write_text("....\n2 failed, 2388 passed, 14 skipped, 780 warnings in 80.19s (0:01:20)\n\n-- Docs: https://docs.pytest.org\n  warnings.warn(\n")
    (tmp_path / "node.log").write_text("ℹ tests 1017\nℹ pass 1017\nℹ fail 0\nℹ skipped 0\n")
    args = ["gates", "--node-log", str(tmp_path / "node.log"), "--node-exit", "0", "--node-secs", "20",
            "--pytest-log", str(tmp_path / "py.log"), "--pytest-exit", "1", "--pytest-secs", "80"]
    assert ev.main(args) == 0
    g = json.loads(capsys.readouterr().out)
    assert g["pytest:tests"]["counts"] == {"passed": 2388, "failed": 2, "skipped": 14}
    assert g["node:tests/*.mjs"]["counts"] == {"passed": 1017, "failed": 0, "skipped": 0}
    args[args.index(str(tmp_path / "py.log"))] = str(tmp_path / "absent.log")
    ev.main(args)
    assert json.loads(capsys.readouterr().out)["pytest:tests"]["counts"] == {"passed": 0, "failed": 0, "skipped": 0}
