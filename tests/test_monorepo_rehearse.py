"""Deploy rehearsal: a deploy branch built from an import fast-forwards onto what a Pi-like bare repo holds, and the
real deploy/pi-hub-pre-receive hook judges the push. Everything is local; no network, no `pi` remote."""
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools" / "monorepo"))
import rehearse  # noqa: E402
from gitenv import git_env  # noqa: E402

ENV = git_env({"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"})
pytestmark = pytest.mark.skipif(shutil.which("git-filter-repo") is None, reason="needs git-filter-repo (migration tooling)")


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True, env=ENV).stdout.strip()


@pytest.fixture
def pi_hub(tmp_path):
    """A small pi-hub repo with the real pre-receive hook and a main tip that came through PR #7."""
    repo = tmp_path / "pi-hub"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    (repo / "deploy").mkdir()
    shutil.copy(ROOT / "deploy/pi-hub-pre-receive", repo / "deploy/pi-hub-pre-receive")
    (repo / "app.py").write_text("v0\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "first (#5)")
    (repo / "app.py").write_text("v1\n")
    git(repo, "commit", "-q", "-am", "second (#6)")
    (repo / "README.md").write_text("hub\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "readme (#7)")
    return repo


def test_rehearsal_accepts_fast_forward_push(pi_hub, tmp_path):
    before = git(pi_hub, "rev-parse", "HEAD")
    result = rehearse.rehearse(pi_hub, tmp_path / "work")
    assert result.pre_receive_accepted, result.detail
    assert result.fast_forward, result.detail
    assert result.trailer_ok, result.detail
    bare = tmp_path / "work" / "pi.git"
    assert git(bare, "log", "-1", "--format=%s", "main") == "rehearsal change (#9999)"
    assert git(bare, "rev-parse", "main~1") == before
    assert git(pi_hub, "rev-parse", "HEAD") == before  # the source clone is never touched
    assert git(pi_hub, "status", "--porcelain") == ""


def test_rehearsal_rejects_subject_without_pr_number(pi_hub, tmp_path):
    seeded = git(pi_hub, "rev-parse", "HEAD")
    result = rehearse.rehearse(pi_hub, tmp_path / "work", subject="no pr number")
    assert not result.pre_receive_accepted and not result.fast_forward
    assert "must be a merged pull request" in result.detail
    assert git(tmp_path / "work" / "pi.git", "rev-parse", "main") == seeded


def test_cli_exit_code_follows_the_result(pi_hub, tmp_path, capsys):
    assert rehearse.main([str(pi_hub), str(tmp_path / "work")]) == 0
    assert '"pre_receive_accepted": true' in capsys.readouterr().out
