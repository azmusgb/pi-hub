"""Signing is isolated from candidate-controlled test execution (docs/superpowers/specs/2026-12-01-release-validation-evidence.md):
the commit being validated runs its tests in a scrubbed environment inside a sandbox that cannot read or write the validation
trust directory (the signing key lives there) or ~/.ssh, and `--release` signs with the tool, policy and package versions from that
directory, never from the commit. The sandbox is macOS's, so these skip on the Pi, which has no signing key and no sandbox-exec."""
import os
import secrets
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
GATES = ROOT / "tests/gates.sh"
if not shutil.which("sandbox-exec"):
    pytest.skip("needs macOS sandbox-exec", allow_module_level=True)
# A sandbox cannot be entered from inside another one, which is where --release runs this very suite.
if subprocess.run(["sandbox-exec", "-p", "(version 1)(allow default)", "true"], capture_output=True).returncode != 0:
    pytest.skip("already inside a sandbox", allow_module_level=True)


def candidate(tmp_path, command, env=None):
    """Run `command` the way --release runs a commit's tests; returns (returncode, output)."""
    trust, work = tmp_path / "trust", tmp_path / "work"
    home = tmp_path / "home"
    (trust).mkdir(exist_ok=True)
    (home / ".ssh").mkdir(parents=True, exist_ok=True)
    (trust / "runner_ed25519").write_text("PRIVATE-KEY-MATERIAL")
    (home / ".ssh/id_ed25519").write_text("SSH-KEY-MATERIAL")
    work.mkdir(exist_ok=True)
    script = f'source "{GATES}"; cd "{work}"; candidate_run "{work}" "{trust}" "{work}/j.xml" "$CMD"'
    r = subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=60,
                       env={**os.environ, "HOME": str(home), "CMD": command, **(env or {})})
    return r.returncode, r.stdout + r.stderr


def test_the_tests_cannot_read_the_signing_key(tmp_path):
    rc, out = candidate(tmp_path, f'cat "{tmp_path}/trust/runner_ed25519"')
    assert rc != 0 and "PRIVATE-KEY-MATERIAL" not in out, out


def test_the_tests_cannot_list_or_overwrite_the_trust_directory(tmp_path):
    rc, out = candidate(tmp_path, f'ls "{tmp_path}/trust" && echo planted > "{tmp_path}/trust/pi-hub-evidence"')
    assert rc != 0 and not (tmp_path / "trust/pi-hub-evidence").exists(), out


def test_the_tests_cannot_read_ssh_keys(tmp_path):
    rc, out = candidate(tmp_path, f'cat "{tmp_path}/home/.ssh/id_ed25519"')
    assert rc != 0 and "SSH-KEY-MATERIAL" not in out, out


def test_the_environment_is_scrubbed(tmp_path):
    rc, out = candidate(tmp_path, "env", env={"SSH_AUTH_SOCK": "/tmp/agent.sock", "GITHUB_TOKEN": "ghp_secret", "AWS_SECRET_ACCESS_KEY": "aws_secret"})
    assert rc == 0, out
    assert "ghp_secret" not in out and "aws_secret" not in out and "SSH_AUTH_SOCK" not in out, out
    assert f"HOME={tmp_path}/work/home" in out and f"PI_HUB_JUNIT={tmp_path}/work/j.xml" in out, out


def test_the_trust_directory_is_unreachable_through_a_symlink_or_a_config_override(tmp_path):
    (tmp_path / "work").mkdir(exist_ok=True)
    (tmp_path / "work/alias").symlink_to(tmp_path / "trust")
    rc, out = candidate(tmp_path, f'cat "{tmp_path}/work/alias/runner_ed25519"; PI_HUB_EVIDENCE_KEY="{tmp_path}/trust/runner_ed25519" cat "$PI_HUB_EVIDENCE_KEY"; '
                                  f'PI_HUB_VALIDATION_HOME="{tmp_path}/trust" cat "$PI_HUB_VALIDATION_HOME/runner_ed25519"',
                        env={"PI_HUB_EVIDENCE_KEY": f"{tmp_path}/trust/runner_ed25519", "PI_HUB_VALIDATION_HOME": f"{tmp_path}/trust"})
    assert "PRIVATE-KEY-MATERIAL" not in out, out


def test_the_tests_cannot_read_other_files_in_the_home_directory(tmp_path):
    (tmp_path / "home").mkdir(exist_ok=True)
    (tmp_path / "home/notes.txt").write_text("HOME-FILE-CONTENT")
    rc, out = candidate(tmp_path, f'cat "{tmp_path}/home/notes.txt"')
    assert rc != 0 and "HOME-FILE-CONTENT" not in out, out


def test_the_tests_can_only_write_under_their_own_directory(tmp_path):
    # Not under tmp_path: the per-user temp directory's tmp.* names are writable on purpose (the runner's own tests use mktemp).
    outside = Path(tempfile.mkdtemp(prefix="isolation-outside-"))
    try:
        rc, out = candidate(tmp_path, f'echo x > "{outside}/planted"; echo z > "{tmp_path}/work/ok" && echo wrote-inside')
        assert not (outside / "planted").exists(), out
        assert "wrote-inside" in out and (tmp_path / "work/ok").exists(), out
    finally:
        shutil.rmtree(outside, ignore_errors=True)


PROBE = """
import os, socket, sys
work, other = sys.argv[1:3]
def attempt(label, f):
    try: f(); print(label, "ok")
    except OSError: print(label, "blocked")
def external():
    s = socket.socket(); s.settimeout(3); s.connect(("1.1.1.1", 53))
def local():
    l = socket.socket(); l.bind(("127.0.0.1", 0)); l.listen(1); socket.create_connection(l.getsockname())
def unix(d):
    os.chdir(d)  # a relative name keeps the path under the 104-byte limit for unix sockets
    l = socket.socket(socket.AF_UNIX); l.bind("s.sock"); l.listen(1); c = socket.socket(socket.AF_UNIX); c.connect("s.sock")
attempt("external", external); attempt("localhost", local); attempt("unix-own", lambda: unix(work)); attempt("unix-elsewhere", lambda: unix(other))
"""


def test_the_network_is_localhost_and_unix_sockets_stay_in_the_work_directory(tmp_path):
    (tmp_path / "other").mkdir()
    (tmp_path / "work").mkdir(exist_ok=True)
    (tmp_path / "work/probe.py").write_text(PROBE)
    rc, out = candidate(tmp_path, f'python3 "{tmp_path}/work/probe.py" "{tmp_path}/work" "{tmp_path}/other"')
    assert rc == 0, out
    assert "external blocked" in out and "localhost ok" in out and "unix-own ok" in out and "unix-elsewhere blocked" in out, out


def test_a_process_left_running_fails_the_run_and_is_killed(tmp_path):
    n = 7000 + secrets.randbelow(2000)  # a duration nothing else on the machine uses, so the pgrep below cannot match another process
    rc, out = candidate(tmp_path, f"sleep {n} & echo started")
    assert rc == 98 and "still running" in out, (rc, out)
    for _ in range(20):  # SIGKILL is delivered at once, the process table catches up a moment later
        if subprocess.run(["pgrep", "-f", f"sleep {n}"], capture_output=True).returncode != 0:
            break
        time.sleep(0.1)
    else:
        pytest.fail("the leftover process survived")


def test_ordinary_test_work_still_runs(tmp_path):
    rc, out = candidate(tmp_path, 'echo ok > "$TMPDIR/x" && cat "$TMPDIR/x" && git --version >/dev/null && python3 -c "print(1)"')
    assert rc == 0 and "ok" in out, out



def test_the_tests_run_under_the_pis_umask_and_locale(tmp_path):
    """The Pi's release runs the tests at umask 0002 with Node in en-GB; the Mac's 0022 hid group-writable fixtures (c322013, #426)."""
    rc, out = candidate(tmp_path, 'umask; touch "$TMPDIR/f"; stat -f %Lp "$TMPDIR/f"; echo "LANG=$LANG"', env={"LANG": "en_US.UTF-8"})
    assert rc == 0, out
    assert out.split() == ["0002", "664", "LANG=en_GB.UTF-8"], out

@pytest.mark.skipif(not (ROOT / ".git").exists(), reason="needs the git checkout")
def test_release_refuses_to_sign_without_the_trust_directory_even_if_the_commit_has_a_signer(tmp_path):
    """The signer in the commit is not used: with an empty trust directory --release stops before running anything."""
    (tmp_path / "t").mkdir()
    (tmp_path / "t/runner_ed25519").write_text("k")
    r = subprocess.run(["bash", str(GATES), "--release", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(tmp_path / "t")})
    assert r.returncode == 2 and "lacks the reviewed launcher" in r.stderr, r.stderr
    for f in ("gates.sh", "gates_plan.mjs"):  # with the launcher present it runs, and then finds the signer and policy missing
        shutil.copy(ROOT / "tests" / ("helpers/" if f.endswith(".mjs") else "") / f, tmp_path / "t" / f)
    r = subprocess.run(["bash", str(GATES), "--release", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(tmp_path / "t")})
    assert r.returncode == 2 and "lacks the signer, policy or constraints" in r.stderr, r.stderr


@pytest.mark.skipif(not (ROOT / ".git").exists(), reason="needs the git checkout")
def test_release_runs_the_launcher_in_the_trust_directory_not_the_one_in_the_tree(tmp_path):
    (tmp_path / "t").mkdir()
    (tmp_path / "t/gates.sh").write_text('#!/usr/bin/env bash\necho "TRUSTED LAUNCHER RAN: $*"\n')
    (tmp_path / "t/gates_plan.mjs").write_text("")
    r = subprocess.run(["bash", str(GATES), "--release", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(tmp_path / "t")})
    assert r.returncode == 0 and "TRUSTED LAUNCHER RAN: --release HEAD" in r.stdout, r.stdout + r.stderr


@pytest.mark.skipif(not (ROOT / ".git").exists(), reason="needs the git checkout")
def test_release_setup_copies_the_three_reviewed_files_from_a_commit(tmp_path):
    r = subprocess.run(["bash", str(GATES), "--release-setup", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(tmp_path / "t")})
    if r.returncode != 0 and "is not in" in r.stderr:
        pytest.skip("HEAD does not contain the files yet")
    assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in (tmp_path / "t").iterdir()) == ["gates.sh", "gates_plan.mjs", "pi-hub-evidence", "pi-runtime.txt", "policy.json"]
    assert os.access(tmp_path / "t/pi-hub-evidence", os.X_OK) and (tmp_path / "t").stat().st_mode & 0o077 == 0


@pytest.mark.skipif(not (ROOT / ".git").exists(), reason="needs the git checkout")
def test_release_refuses_a_bash_older_than_the_pis_before_running_the_release_tests(tmp_path):
    """The release script runs under the Pi's bash 5 with `set -u`; under macOS's 3.2 an unset-variable defect passes every test."""
    trust = tmp_path / "t"
    trust.mkdir()
    for f in ("runner_ed25519", "pi-hub-evidence", "policy.json", "pi-runtime.txt"):
        (trust / f).write_text("x")
    for f in ("gates.sh", "gates_plan.mjs"):
        shutil.copy(ROOT / "tests" / ("helpers/" if f.endswith(".mjs") else "") / f, trust / f)
    r = subprocess.run(["bash", str(GATES), "--release", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(trust), "PI_HUB_VALIDATION_BASH": "/bin/bash"})
    assert r.returncode == 2 and "bash 5 or newer is needed" in r.stderr, r.stdout + r.stderr
