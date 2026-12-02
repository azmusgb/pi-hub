"""Signing is isolated from candidate-controlled test execution (docs/superpowers/specs/2026-12-01-release-validation-evidence.md):
the commit being validated runs its tests in a scrubbed environment inside a sandbox that cannot read or write the validation
trust directory (the signing key lives there) or ~/.ssh, and `--release` signs with the tool, policy and package versions from that
directory, never from the commit. The sandbox is macOS's, so these skip on the Pi, which has no signing key and no sandbox-exec."""
import os
import shutil
import subprocess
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
    assert r.returncode == 2 and "lacks the signer, policy or constraints" in r.stderr, r.stderr


@pytest.mark.skipif(not (ROOT / ".git").exists(), reason="needs the git checkout")
def test_release_setup_copies_the_three_reviewed_files_from_a_commit(tmp_path):
    r = subprocess.run(["bash", str(GATES), "--release-setup", "HEAD"], capture_output=True, text=True, cwd=ROOT, timeout=60,
                       env={**os.environ, "PI_HUB_VALIDATION_HOME": str(tmp_path / "t")})
    if r.returncode != 0 and "is not in" in r.stderr:
        pytest.skip("HEAD does not contain the files yet")
    assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in (tmp_path / "t").iterdir()) == ["pi-hub-evidence", "pi-runtime.txt", "policy.json"]
    assert os.access(tmp_path / "t/pi-hub-evidence", os.X_OK) and (tmp_path / "t").stat().st_mode & 0o077 == 0
