"""Monorepo import: history kept, trees under their prefix, only a trailing (#N) rewritten."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "monorepo"))
import deploy_branch as db  # noqa: E402
import import_repos as imp  # noqa: E402
from gitenv import git_env  # noqa: E402

# The tools' own git environment (no caller GIT_*, no user or system git config) and a fixed identity.
ENV = git_env({"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"})

pytestmark = pytest.mark.skipif(shutil.which("git-filter-repo") is None, reason="needs git-filter-repo (migration tooling)")


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True, env=ENV).stdout


def make_repo(path: Path, subjects, name="f"):
    path.mkdir()
    git(path, "init", "-q", "-b", "main")
    for i, s in enumerate(subjects):
        (path / f"{name}{i}.txt").write_text(str(i))
        git(path, "add", "-A")
        d = f"2024-03-0{i + 1}T10:00:00+02:00"
        who = {"GIT_AUTHOR_NAME": f"Author {i}", "GIT_AUTHOR_EMAIL": f"a{i}@ex.test", "GIT_AUTHOR_DATE": d,
               "GIT_COMMITTER_NAME": f"Committer {i}", "GIT_COMMITTER_EMAIL": f"c{i}@ex.test", "GIT_COMMITTER_DATE": f"2024-04-0{i + 1}T11:00:00-05:00"}
        subprocess.run(["git", "commit", "-q", "-m", s], cwd=path, check=True, capture_output=True, env={**ENV, **who})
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


def people(repo, *revs, merges=False):
    flag = [] if merges else ["--no-merges"]
    return git(repo, "log", *flag, "--format=%an|%ae|%aI|%cn|%ce|%cI", *revs).splitlines()


def test_authors_and_dates_survive(sources, tmp_path):
    dest = tmp_path / "dest"
    imp.import_repos(sources, dest, True)
    assert sorted(people(dest)) == sorted(people(sources["pi-hub"]) + people(sources["LocalAI"]))
    assert any(r.startswith("Author 2|a2@ex.test|2024-03-03T10:00:00+02:00|Committer 2|c2@ex.test|2024-04-03T11:00:00-05:00") for r in people(dest))


def test_branches_tags_and_sha_map(tmp_path):
    src = make_repo(tmp_path / "a", ["one", "two"])
    git(src, "tag", "v1")
    git(src, "tag", "-a", "v2", "-m", "annotated")
    git(src, "checkout", "-q", "-b", "release")
    (src / "r.txt").write_text("r")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "on release")
    git(src, "checkout", "-q", "-b", "wip", "main")
    (src / "w.txt").write_text("w")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "on wip")
    git(src, "checkout", "-q", "main")
    dest = tmp_path / "dest"
    res = imp.import_repos({"pi-hub": src}, dest, True)
    heads = git(dest, "for-each-ref", "--format=%(refname)", "refs/heads").split()
    assert sorted(heads) == ["refs/heads/main", "refs/heads/pi-hub/release"]
    assert sorted(git(dest, "tag").split()) == ["pi-hub/v1", "pi-hub/v2"]
    assert "on wip" not in git(dest, "log", "--all", "--format=%s")
    assert "on release" in git(dest, "log", "--all", "--format=%s")
    assert len(res["pi-hub"]) == 3  # one, two, on release; not wip
    for old, new in res["pi-hub"]:
        assert git(dest, "cat-file", "-t", new).strip() == "commit"
        assert git(src, "cat-file", "-t", old).strip() == "commit"


def test_empty_source_and_nonempty_dest_refused(tmp_path):
    empty = tmp_path / "empty"
    empty.mkdir()
    git(empty, "init", "-q")
    with pytest.raises(imp.ImportSourceError):
        imp.import_repos({"pi-hub": empty}, tmp_path / "d1", True)
    full = tmp_path / "full"
    full.mkdir()
    (full / "x").write_text("x")
    src = make_repo(tmp_path / "a", ["one"])
    with pytest.raises(imp.ImportSourceError):
        imp.import_repos({"pi-hub": src}, full, True)


def test_main_reports_errors_without_traceback(tmp_path, capsys):
    args = ["--dest", str(tmp_path / "d"), "--sha-map", str(tmp_path / "m")]
    for app in imp.PREFIX:
        args += [f"--{app}", str(tmp_path / "missing")]
    assert imp.main(args) == 1
    assert "import failed" in capsys.readouterr().err


def test_a_rewrite_without_a_commit_map_raises_ImportSourceError(sources, tmp_path, monkeypatch):
    real = imp._git
    monkeypatch.setattr(imp, "_git", lambda cwd, *a, **k: "" if a[:1] == ("filter-repo",) else real(cwd, *a, **k))
    with pytest.raises(imp.ImportSourceError, match="commit-map"):
        imp.import_repos(sources, tmp_path / "dest", True)


def refs_and_head(repo):
    return git(repo, "for-each-ref", "--format=%(refname) %(objectname)"), git(repo, "rev-parse", "HEAD"), git(repo, "status", "--porcelain")


def test_callers_git_env_cannot_redirect_import_or_append(sources, tmp_path, monkeypatch):
    # GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE in the caller's environment must not point any tool at another repo.
    victim = make_repo(tmp_path / "victim", ["mine"])
    before = refs_and_head(victim)
    monkeypatch.setenv("GIT_DIR", str(victim / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(victim))
    monkeypatch.setenv("GIT_INDEX_FILE", str(victim / ".git" / "index"))
    dest = tmp_path / "dest"
    res = imp.import_repos(sources, dest, True)
    tip = git(sources["pi-hub"], "rev-parse", "HEAD").strip()
    git(dest, "fetch", "-q", "--no-tags", str(sources["pi-hub"]), "main:refs/target/pi-hub")
    (dest / "apps/pi-hub/new.txt").write_text("n")
    git(dest, "add", "-A")
    git(dest, "commit", "-q", "-m", "hub change (#9)")
    made = db.append(dest, "apps/pi-hub", "deploy/pi-hub", tip, "HEAD", since=dict(res["pi-hub"])[tip])
    assert refs_and_head(victim) == before
    assert len(made) == 1 and git(dest, "rev-parse", "refs/heads/deploy/pi-hub").strip() == made[0]
    assert "apps/pi-hub/f0.txt" in git(dest, "ls-files").split()


def test_a_later_apps_import_merge_is_not_replayed(sources, tmp_path):
    # pi-hub is imported first, LocalAI second: `import LocalAI` changes apps/LocalAI on the first-parent chain, but its
    # app tree is the one the target already holds, so it is no deploy commit.
    dest = tmp_path / "dest"
    res = imp.import_repos(sources, dest, True)
    tip = git(sources["LocalAI"], "rev-parse", "HEAD").strip()
    git(dest, "fetch", "-q", "--no-tags", str(sources["LocalAI"]), "main:refs/target/LocalAI")
    since = dict(res["LocalAI"])[tip]
    args = (dest, "apps/LocalAI", "deploy/LocalAI", tip, "HEAD")
    assert db.append(*args, since=since) == []
    assert git(dest, "for-each-ref", "refs/heads/deploy/LocalAI") == ""
    (dest / "apps/LocalAI/new.txt").write_text("n")
    git(dest, "add", "-A")
    git(dest, "commit", "-q", "-m", "ai change (#9)")
    head = git(dest, "rev-parse", "HEAD").strip()
    made = db.append(*args, since=since)
    assert len(made) == 1
    assert db.monorepo_commit(git(dest, "log", "-1", "--format=%B", made[0])) == head
    assert git(dest, "log", "-1", "--format=%P", made[0]).split() == [tip]
    assert db.append(*args, since=since) == []


def test_sha_map_creates_its_missing_folder_only_after_a_successful_import(tmp_path):
    args = [a for app in imp.PREFIX for a in (f"--{app}", str(make_repo(tmp_path / f"s-{app}", ["one", "two"])))]
    nested = tmp_path / "out" / "deeper" / "map.tsv"
    assert imp.main(["--dest", str(tmp_path / "d"), "--sha-map", str(nested), *args]) == 0
    assert nested.is_file()
    bad = tmp_path / "x" / "y" / "map.tsv"
    missing = [a for app in imp.PREFIX for a in (f"--{app}", str(tmp_path / "missing"))]
    assert imp.main(["--dest", str(tmp_path / "d2"), "--sha-map", str(bad), *missing]) == 1
    assert not (tmp_path / "x").exists()
