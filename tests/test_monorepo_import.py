"""Monorepo import: history kept, trees under their prefix, only a trailing (#N) rewritten."""
import os
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "monorepo"))
import import_repos as imp  # noqa: E402

ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"}


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True, env=ENV).stdout


def make_repo(path: Path, subjects, name="f"):
    path.mkdir()
    git(path, "init", "-q", "-b", "main")
    for i, s in enumerate(subjects):
        (path / f"{name}{i}.txt").write_text(str(i))
        git(path, "add", "-A")
        git(path, "commit", "-q", "-m", s)
    return path


def subjects(repo):
    return git(repo, "log", "--no-merges", "--format=%s").splitlines()


@pytest.fixture
def sources(tmp_path):
    return {
        "pi-hub": make_repo(tmp_path / "a", ["one (#1)", "two", "three"]),
        "LocalAI": make_repo(tmp_path / "b", ["x (#5)", "y"]),
    }


def test_commit_counts_preserved(sources, tmp_path):
    dest = tmp_path / "dest"
    res = imp.import_repos(sources, dest, True)
    for app, src in sources.items():
        assert len(res[app]) == int(git(src, "rev-list", "--count", "HEAD"))
    assert len(subjects(dest)) == 5


def test_trees_land_under_prefix(sources, tmp_path):
    dest = tmp_path / "dest"
    imp.import_repos(sources, dest, True)
    files = git(dest, "ls-files").splitlines()
    assert "apps/pi-hub/f0.txt" in files and "apps/LocalAI/f1.txt" in files
    assert all(f.startswith(("apps/pi-hub/", "apps/LocalAI/")) for f in files)
    # sources untouched
    assert (sources["pi-hub"] / "f0.txt").exists() and not (sources["pi-hub"] / "apps").exists()


def test_subject_rewrite_only_trailing_pr(tmp_path):
    src = make_repo(tmp_path / "a", ["x (#12)", "fix (#12) and (#13)", "body\n\nsee (#9)"])
    on = imp.import_repos({"pi-hub": src}, tmp_path / "on", True)
    assert set(subjects(tmp_path / "on")) == {"x (pi-hub#12)", "fix (#12) and (pi-hub#13)", "body"}
    assert "see (#9)" in git(tmp_path / "on", "log", "-1", "--format=%B")
    imp.import_repos({"pi-hub": src}, tmp_path / "off", False)
    assert set(subjects(tmp_path / "off")) == {"x (#12)", "fix (#12) and (#13)", "body"}
    sha_map = tmp_path / "map.tsv"
    imp.write_sha_map(on, sha_map)
    rows = [line.split("\t") for line in sha_map.read_text().splitlines()]
    assert len(rows) == 3 and all(r[0] == "pi-hub" and len(r) == 3 for r in rows)


def test_unreadable_source_raises_ImportSourceError(tmp_path):
    with pytest.raises(imp.ImportSourceError):
        imp.import_repos({"pi-hub": tmp_path / "missing"}, tmp_path / "d1", True)
    plain = tmp_path / "plain"
    plain.mkdir()
    with pytest.raises(imp.ImportSourceError):
        imp.import_repos({"pi-hub": plain}, tmp_path / "d2", True)
