"""Deploy branches: parented on what the target holds, one commit per app change, trailer kept, never forced."""
import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "monorepo"))
import deploy_branch as db  # noqa: E402
from gitenv import git_env  # noqa: E402

ENV = git_env({"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"})
PREFIX = "apps/pi-hub"
BRANCH = "deploy/pi-hub"


def git(cwd, *args, env=None):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True,
                          env={**ENV, **(env or {})}).stdout.strip()


def commit(repo, files, message, n):
    for path, text in files.items():
        f = repo / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    git(repo, "add", "-A")
    who = {"GIT_AUTHOR_NAME": f"Author {n}", "GIT_AUTHOR_EMAIL": f"a{n}@ex.test",
           "GIT_AUTHOR_DATE": f"2026-11-0{n}T10:00:00+02:00", "GIT_COMMITTER_DATE": f"2026-12-0{n}T10:00:00+00:00"}
    git(repo, "commit", "-q", "-m", message, env=who)
    return git(repo, "rev-parse", "HEAD")


@pytest.fixture
def mono(tmp_path):
    """A monorepo whose first commit is the import, and an `old` tip standing for what the Pi holds today."""
    repo = tmp_path / "home"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    c = {}
    c["import"] = commit(repo, {"apps/pi-hub/app.py": "v0", "apps/LocalAI/x.js": "v0"}, "import", 1)
    # The target's tip: an unrelated history (import rewrote SHAs) whose tree equals apps/pi-hub at the import.
    root = git(repo, "commit-tree", f"{c['import']}:{PREFIX}", "-m", "old history (#40)")
    c["old"] = git(repo, "commit-tree", f"{c['import']}:{PREFIX}", "-p", root, "-m", "old tip (#41)")
    c["hub1"] = commit(repo, {"apps/pi-hub/app.py": "v1"}, "hub: first (#50)", 2)
    c["ai"] = commit(repo, {"apps/LocalAI/x.js": "v1"}, "ai only (#51)", 3)
    c["hub2"] = commit(repo, {"apps/pi-hub/b.py": "b"},
                       "hub: second (#52)\n\nWhy it changed.\n\nCo-Authored-By: X <x@ex.test>", 4)
    return repo, c


def first_run(repo, c, upto="main"):
    return db.append(repo, PREFIX, BRANCH, c["old"], upto, since=c["import"])


def parents(repo, sha):
    return git(repo, "log", "-1", "--format=%P", sha).split()


def test_first_run_parents_on_base(mono):
    repo, c = mono
    made = first_run(repo, c)
    assert len(made) == 2
    assert parents(repo, made[0]) == [c["old"]]
    assert parents(repo, made[1]) == [made[0]]
    assert git(repo, "rev-parse", f"refs/heads/{BRANCH}") == made[-1]
    assert git(repo, "merge-base", "--is-ancestor", c["old"], BRANCH) == ""


def test_tree_is_prefix_contents(mono):
    repo, c = mono
    made = first_run(repo, c)
    assert git(repo, "rev-parse", f"{made[-1]}^{{tree}}") == git(repo, "rev-parse", f"main:{PREFIX}")
    assert git(repo, "rev-parse", f"{made[0]}^{{tree}}") == git(repo, "rev-parse", f"{c['hub1']}:{PREFIX}")
    assert sorted(git(repo, "ls-tree", "--name-only", made[-1]).split()) == ["app.py", "b.py"]


def test_skips_commits_touching_only_other_apps(mono):
    repo, c = mono
    made = first_run(repo, c)
    covered = [db.monorepo_commit(git(repo, "log", "-1", "--format=%B", s)) for s in made]
    assert covered == [c["hub1"], c["hub2"]]
    # made[0]'s tree is apps/pi-hub at hub1, so since=hub1 is right for it; the ai-only commit after it replays nothing.
    assert db.append(repo, PREFIX, "deploy/other", made[0], c["ai"], since=c["hub1"]) == []


def test_trailer_and_subject_preserved(mono):
    repo, c = mono
    made = first_run(repo, c)
    assert git(repo, "log", "-1", "--format=%s", made[0]) == "hub: first (#50)"
    assert git(repo, "log", "-1", "--format=%B", made[0]) == f"hub: first (#50)\n\nMonorepo-Commit: {c['hub1']}"
    assert git(repo, "log", "-1", "--format=%B", made[1]) == (
        f"hub: second (#52)\n\nWhy it changed.\n\nCo-Authored-By: X <x@ex.test>\n\nMonorepo-Commit: {c['hub2']}")
    # Author kept; committer is the author, so a replay is deterministic.
    fmt = "%an|%ae|%ad|%cn|%ce|%cd"
    got = git(repo, "log", "-1", "--date=raw", f"--format={fmt}", made[0])
    want = git(repo, "log", "-1", "--date=raw", "--format=%an|%ae|%ad", c["hub1"])
    assert got == f"{want}|{want}"


def test_replay_is_deterministic(mono):
    repo, c = mono
    made = first_run(repo, c)
    git(repo, "update-ref", "-d", f"refs/heads/{BRANCH}", made[-1])
    assert first_run(repo, c) == made


def test_rerun_is_noop(mono):
    repo, c = mono
    made = first_run(repo, c)
    assert db.append(repo, PREFIX, BRANCH, c["old"], "main") == []
    assert db.append(repo, PREFIX, BRANCH, made[-1], "main", since="ignored") == []
    assert git(repo, "rev-parse", f"refs/heads/{BRANCH}") == made[-1]


def test_extending_appends_only_newer_commits(mono):
    repo, c = mono
    made = first_run(repo, c, upto=c["hub1"])
    assert len(made) == 1
    c["hub3"] = commit(repo, {"apps/pi-hub/app.py": "v3"}, "hub: third (#53)", 5)
    more = db.append(repo, PREFIX, BRANCH, made[-1], "main")
    assert [db.monorepo_commit(git(repo, "log", "-1", "--format=%B", s)) for s in more] == [c["hub2"], c["hub3"]]
    assert parents(repo, more[0]) == made
    # base may be any commit already in the branch, e.g. the old tip the target still holds.
    c["hub4"] = commit(repo, {"apps/pi-hub/app.py": "v4"}, "hub: fourth (#54)", 6)
    assert len(db.append(repo, PREFIX, BRANCH, c["old"], "main")) == 1


def test_merge_on_first_parent_chain_replays_once(mono):
    repo, c = mono
    git(repo, "checkout", "-q", "-b", "side", c["hub1"])
    commit(repo, {"apps/pi-hub/side.py": "s1"}, "side one", 5)
    commit(repo, {"apps/pi-hub/side.py": "s2"}, "side two", 6)
    git(repo, "checkout", "-q", "main")
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge pull request #55 from side", "side")
    merge = git(repo, "rev-parse", "HEAD")
    made = first_run(repo, c)
    covered = [db.monorepo_commit(git(repo, "log", "-1", "--format=%B", s)) for s in made]
    assert covered == [c["hub1"], c["hub2"], merge]
    assert all(len(parents(repo, s)) == 1 for s in made)
    assert git(repo, "rev-parse", f"{made[-1]}^{{tree}}") == git(repo, "rev-parse", f"main:{PREFIX}")


def test_non_ancestor_base_raises_NotFastForward(mono):
    repo, c = mono
    first_run(repo, c)
    stranger = git(repo, "commit-tree", f"{c['import']}:{PREFIX}", "-m", "someone else's tip")
    before = git(repo, "rev-parse", f"refs/heads/{BRANCH}")
    with pytest.raises(db.NotFastForward):
        db.append(repo, PREFIX, BRANCH, stranger, "main")
    assert git(repo, "rev-parse", f"refs/heads/{BRANCH}") == before


def test_upto_behind_covered_raises_NotFastForward(mono):
    repo, c = mono
    first_run(repo, c)
    git(repo, "checkout", "-q", "-b", "elsewhere", c["import"])
    other = commit(repo, {"apps/pi-hub/app.py": "fork"}, "fork", 7)
    with pytest.raises(db.NotFastForward):
        db.append(repo, PREFIX, BRANCH, c["old"], other)


def test_tip_without_trailer_raises_NotFastForward(mono):
    repo, c = mono
    hand = git(repo, "commit-tree", f"{c['hub1']}:{PREFIX}", "-p", c["old"], "-m", "hand-made, no trailer")
    git(repo, "update-ref", f"refs/heads/{BRANCH}", hand)
    with pytest.raises(db.NotFastForward, match="no Monorepo-Commit trailer"):
        db.append(repo, PREFIX, BRANCH, c["old"], "main")


def test_unknown_base_raises_UnknownBase(mono):
    repo, c = mono
    with pytest.raises(db.UnknownBase):
        db.append(repo, PREFIX, BRANCH, "1" * 40, "main", since=c["import"])
    with pytest.raises(db.UnknownBase):
        db.append(repo, PREFIX, BRANCH, "no-such-ref", "main", since=c["import"])
    assert git(repo, "for-each-ref", f"refs/heads/{BRANCH}") == ""


def test_missing_since_raises_MissingSince(mono):
    repo, c = mono
    with pytest.raises(db.MissingSince):
        db.append(repo, PREFIX, BRANCH, c["old"], "main")
    assert git(repo, "for-each-ref", f"refs/heads/{BRANCH}") == ""


@pytest.mark.parametrize("message,want", [
    ("subject", None),
    ("", None),
    ("subject\n\nMonorepo-Commit: " + "a" * 40, "a" * 40),
    ("subject\n\nMonorepo-Commit: " + "a" * 40 + "\n\nlater paragraph", None),
    ("subject\n\nMonorepo-Commit: " + "A" * 40, None),
    ("subject\n\nMonorepo-Commit: " + "a" * 39, None),
    ("subject\n\nMonorepo-Commit: " + "a" * 40 + " extra", None),
    ("subject\n\nMonorepo-Commit: " + "a" * 40 + "\nMonorepo-Commit: " + "b" * 40 + "\n", "b" * 40),
    ("subject\n\nCo-Authored-By: X <x@ex.test>\nMonorepo-Commit: " + "c" * 40, "c" * 40),
    ("Monorepo-Commit: " + "d" * 40, "d" * 40),
])
def test_monorepo_commit_parser(message, want):
    assert db.monorepo_commit(message) == want


@pytest.mark.parametrize("wrong", ["hub1", "hub2", "old"])
def test_since_whose_tree_is_not_bases_raises_SinceMismatch(mono, wrong):
    # since must be the monorepo commit whose app tree the base already holds, or the first replay would hide a change.
    repo, c = mono
    with pytest.raises(db.SinceMismatch):
        db.append(repo, PREFIX, BRANCH, c["old"], "main", since=c[wrong])
    assert git(repo, "for-each-ref", f"refs/heads/{BRANCH}") == ""
    assert len(first_run(repo, c)) == 2


def test_a_merge_bringing_in_the_tree_base_holds_is_not_replayed(mono):
    # The shape of a later app's import: a merge on the first-parent chain changes apps/new against its first parent, but
    # its apps/new tree is the one base already holds. A replay never makes a commit whose tree equals its parent's.
    repo, c = mono
    git(repo, "checkout", "-q", "--orphan", "incoming")
    git(repo, "rm", "-rq", "--cached", ".")
    git(repo, "clean", "-fdq")
    since = commit(repo, {"apps/new/n.txt": "n0"}, "new app history (#3)", 5)
    git(repo, "checkout", "-q", "-f", "main")
    git(repo, "merge", "-q", "--allow-unrelated-histories", "--no-ff", "-m", "import new", "incoming")
    base = git(repo, "commit-tree", f"{since}:apps/new", "-m", "what the new app's target holds (#2)")
    args = (repo, "apps/new", "deploy/new", base, "main")
    assert db.append(*args, since=since) == []
    later = commit(repo, {"apps/new/n.txt": "n1"}, "new app change (#60)", 6)
    made = db.append(*args, since=since)
    assert [db.monorepo_commit(git(repo, "log", "-1", "--format=%B", s)) for s in made] == [later]
    assert parents(repo, made[0]) == [base]


def test_callers_git_env_cannot_redirect_append(mono, tmp_path, monkeypatch):
    # GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE in the caller's environment must not point append at another repo.
    repo, c = mono
    victim = tmp_path / "victim"
    victim.mkdir()
    git(victim, "init", "-q", "-b", "main")
    commit(victim, {"v.txt": "v"}, "mine", 7)
    snapshot = lambda: (git(victim, "for-each-ref", "--format=%(refname) %(objectname)"),  # noqa: E731
                        git(victim, "rev-parse", "HEAD"), git(victim, "status", "--porcelain"))
    before = snapshot()
    monkeypatch.setenv("GIT_DIR", str(victim / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(victim))
    monkeypatch.setenv("GIT_INDEX_FILE", str(victim / ".git" / "index"))
    made = first_run(repo, c)
    assert len(made) == 2 and git(repo, "rev-parse", f"refs/heads/{BRANCH}") == made[-1]
    assert snapshot() == before
