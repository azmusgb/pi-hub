"""scripts/install-pinned.sh, run against a throwaway clone of this repo with HOME_MCP_INSTALL_ROOT in a temp directory:
an install from a merged commit, a no-op reinstall, rollback, refusal of unmerged code, a failing suite that leaves
current alone, the lock, and retention. The clone's origin/main is set by each test, so nothing here reads or moves
the real origin/main, and nothing touches ~/.local/share/home-mcp or ~/.claude.json."""
import os
import shutil
import subprocess
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "install-pinned.sh"
# Two merged commits that both hold tools/home-mcp.
OLD, NEW = "0627815", "f372bfa"
FAST = "tests/test_mission_labels.py"  # a real pytest run, a second long, for the installs that aren't about the suite

# The installer runs this suite inside each release; these tests would install again from inside that run.
needs_install = pytest.mark.skipif(bool(os.environ.get("HOME_MCP_PINNED_INSTALLING")) or shutil.which("uv") is None,
                                   reason="running inside install-pinned, or no uv")


def git(repo: Path, *args: str, env: dict | None = None) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True,
                          env=env).stdout.strip()


@pytest.fixture
def repo(tmp_path) -> Path:
    """A clone of this repo (objects shared, no checkout) whose origin/main is NEW."""
    top = git(ROOT, "rev-parse", "--show-toplevel")
    for c in (OLD, NEW):
        if subprocess.run(["git", "-C", top, "cat-file", "-e", f"{c}^{{commit}}"]).returncode:
            pytest.skip(f"{c} is not in this clone")
    clone = tmp_path / "repo"
    subprocess.run(["git", "clone", "-q", "--shared", "--no-checkout", top, str(clone)], check=True)
    git(clone, "update-ref", "refs/remotes/origin/main", git(clone, "rev-parse", NEW))
    return clone


def commit_on(repo: Path, parent: str, path: str, extra: str) -> str:
    """A commit on `parent` with `extra` appended to `path` (a new file when `parent` has none), made with plumbing so
    no checkout is needed."""
    env = {**os.environ, "GIT_INDEX_FILE": str(repo / ".git" / "scratch-index"), "GIT_AUTHOR_NAME": "t",
           "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
    git(repo, "read-tree", parent, env=env)
    has = subprocess.run(["git", "-C", str(repo), "cat-file", "-e", f"{parent}:{path}"]).returncode == 0
    body = (git(repo, "show", f"{parent}:{path}") + "\n" if has else "") + extra + "\n"
    blob = subprocess.run(["git", "-C", str(repo), "hash-object", "-w", "--stdin"], input=body, capture_output=True,
                          text=True, check=True).stdout.strip()
    git(repo, "update-index", "--add", "--cacheinfo", f"100644,{blob},{path}", env=env)
    tree = git(repo, "write-tree", env=env)
    return git(repo, "commit-tree", tree, "-p", parent, "-m", f"throwaway: {path}", env=env)


def run(root: Path, repo: Path, *args: str, fast: bool = True, wait: bool = True, tests: str = FAST):
    env = {**os.environ, "HOME_MCP_INSTALL_ROOT": str(root)}
    env.pop("HOME_MCP_INSTALL_TEST_ARGS", None)
    if fast:
        env["HOME_MCP_INSTALL_TEST_ARGS"] = tests
    cmd = ["bash", str(SCRIPT), "--repo", str(repo), *args]
    if not wait:
        return subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    return subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=600)


def full(repo: Path, rev: str) -> str:
    return git(repo, "rev-parse", rev)


def link(root: Path, name: str) -> str | None:
    p = root / name
    return os.readlink(p) if p.is_symlink() else None


def release(root: Path, sha: str) -> dict:
    lines = (root / "releases" / sha / "RELEASE").read_text().splitlines()
    return dict(line.split("=", 1) for line in lines)


def loaded_from(root: Path) -> Path:
    """Where `python -m home_mcp`, started through the stable current path, takes its code from."""
    out = subprocess.run([str(root / "current" / ".venv" / "bin" / "python"), "-I", "-c",
                          "import home_mcp.server, os; print(os.path.realpath(home_mcp.__file__))"],
                         capture_output=True, text=True, check=True).stdout.strip()
    return Path(out)


def leftovers(root: Path) -> list[str]:
    return sorted(p.name for p in (root / "releases").iterdir() if p.name.endswith(".tmp")) + \
        sorted(p.name for p in root.iterdir() if p.name.startswith("."))


@needs_install
def test_install_reinstall_and_rollback(tmp_path, repo):
    root = tmp_path / "root"
    old, new = full(repo, OLD), full(repo, NEW)

    first = run(root, repo, fast=False)  # default commit: origin/main, with the whole suite
    assert first.returncode == 0, first.stderr
    assert link(root, "current") == f"releases/{new}" and link(root, "previous") is None
    info = release(root, new)
    assert info["sha"] == new and info["merged"] == "yes" and info["installed_at"].endswith("Z")
    assert " passed" in info["tests"] and "failed" not in info["tests"] and info["python"].startswith("3.12")
    assert loaded_from(root).is_relative_to((root / "releases" / new).resolve())
    command = f"claude mcp add -s user home -- '{root}/current/.venv/bin/python' -m home_mcp"
    assert command in first.stdout
    assert not leftovers(root)

    stamp = (root / "releases" / new / "RELEASE").stat().st_mtime_ns
    again = run(root, repo, NEW)
    assert again.returncode == 0, again.stderr
    assert "already current" in again.stdout and "building" not in again.stdout
    assert (root / "releases" / new / "RELEASE").stat().st_mtime_ns == stamp

    older = run(root, repo, OLD)
    assert older.returncode == 0, older.stderr
    assert (link(root, "current"), link(root, "previous")) == (f"releases/{old}", f"releases/{new}")
    assert loaded_from(root).is_relative_to((root / "releases" / old).resolve())

    back = run(root, repo, "--rollback")
    assert back.returncode == 0, back.stderr
    assert (link(root, "current"), link(root, "previous")) == (f"releases/{new}", f"releases/{old}")
    # The same path the home server is started with now runs the other release's venv and code.
    assert loaded_from(root).is_relative_to((root / "releases" / new).resolve())

    forward = run(root, repo, "--rollback")
    assert forward.returncode == 0, forward.stderr
    assert link(root, "current") == f"releases/{old}"

    status = run(root, repo, "--status")
    assert status.returncode == 0
    assert f"current -> releases/{old}" in status.stdout and f"sha={new}" in status.stdout
    assert not leftovers(root)


@needs_install
def test_unmerged_is_refused_and_a_failing_suite_leaves_current(tmp_path, repo):
    root = tmp_path / "root"
    new = full(repo, NEW)
    assert run(root, repo).returncode == 0
    bad = commit_on(repo, new, f"tools/home-mcp/{FAST}", "def test_throwaway_failure():\n    assert False\n")

    refused = run(root, repo, bad)
    assert refused.returncode == 1
    assert "not in origin/main" in refused.stderr
    assert not (root / "releases" / bad).exists() and not (root / "releases" / f"{bad}.tmp").exists()

    failed = run(root, repo, bad, "--allow-unmerged")
    assert failed.returncode == 1
    assert "WARNING" in failed.stderr and "NOT in origin/main" in failed.stderr
    assert "tests failed" in failed.stderr and "test_throwaway_failure" in failed.stderr
    assert link(root, "current") == f"releases/{new}" and link(root, "previous") is None
    assert sorted(p.name for p in (root / "releases").iterdir()) == [new]
    assert not leftovers(root)

    assert run(root, repo, "--rollback").returncode == 1  # nothing to roll back to


@needs_install
def test_a_second_run_waits_its_turn(tmp_path, repo):
    root = tmp_path / "root"
    first = run(root, repo, NEW, wait=False)
    deadline = time.monotonic() + 60
    while not (root / ".lock" / "pid").exists():
        assert first.poll() is None and time.monotonic() < deadline, "the first run never took the lock"
        time.sleep(0.05)
    second = run(root, repo, OLD)
    assert second.returncode == 3 and "another install-pinned" in second.stderr
    out, err = first.communicate(timeout=600)
    assert first.returncode == 0, err
    assert link(root, "current") == f"releases/{full(repo, NEW)}"
    assert not leftovers(root)


@needs_install
def test_keeps_three_newest_plus_current_and_previous(tmp_path, repo):
    root = tmp_path / "root"
    shas = [full(repo, OLD), full(repo, NEW)]
    for i in range(3):
        shas.append(commit_on(repo, shas[-1], "tools/home-mcp/README.md", f"retention {i}"))
    git(repo, "update-ref", "refs/remotes/origin/main", shas[-1])
    for sha in shas:
        r = run(root, repo, sha)
        assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in (root / "releases").iterdir()) == sorted(shas[2:])

    assert run(root, repo, "--rollback").returncode == 0  # current shas[3], previous shas[4]
    r = run(root, repo, shas[0])
    assert r.returncode == 0, r.stderr
    # shas[0] is newest; shas[3] (previous now) and shas[4] are kept; shas[2] is the oldest of the rest.
    assert link(root, "previous") == f"releases/{shas[3]}"
    assert sorted(p.name for p in (root / "releases").iterdir()) == sorted([shas[0], shas[3], shas[4]])


def test_test_args_need_a_temp_root(tmp_path):
    env = {**os.environ, "HOME": str(tmp_path), "HOME_MCP_INSTALL_TEST_ARGS": FAST}
    env.pop("HOME_MCP_INSTALL_ROOT", None)
    r = subprocess.run(["bash", str(SCRIPT)], capture_output=True, text=True, env=env, timeout=30)
    assert r.returncode == 2 and "HOME_MCP_INSTALL_ROOT" in r.stderr
    assert not (tmp_path / ".local").exists()


@needs_install
def test_a_suite_with_nothing_passed_is_refused_with_its_reason(tmp_path, repo):
    root = tmp_path / "root"
    new = full(repo, NEW)
    assert run(root, repo).returncode == 0
    skipped = commit_on(repo, new, "tools/home-mcp/tests/test_zz_skipped.py",
                        "import pytest\n\n\n@pytest.mark.skip(reason='throwaway')\ndef test_skipped():\n    pass")
    git(repo, "update-ref", "refs/remotes/origin/main", skipped)
    r = run(root, repo, skipped, tests="tests/test_zz_skipped.py")
    assert r.returncode == 1
    assert "no passing tests reported" in r.stderr
    assert link(root, "current") == f"releases/{new}"
    assert sorted(p.name for p in (root / "releases").iterdir()) == [new]
    assert not leftovers(root)


@needs_install
def test_unmerged_release_is_flagged_on_install_rollback_and_status(tmp_path, repo):
    root = tmp_path / "root"
    new = full(repo, NEW)
    assert run(root, repo).returncode == 0
    unmerged = commit_on(repo, new, "tools/home-mcp/README.md", "unmerged but passing")

    r = run(root, repo, unmerged, "--allow-unmerged")
    assert r.returncode == 0, r.stderr
    installed = next(line for line in r.stdout.splitlines() if line.startswith("installed:"))
    assert "NOT in origin/main" in installed

    back = run(root, repo, "--rollback")  # onto the merged release: no banner
    assert back.returncode == 0 and "WARNING" not in back.stderr
    forward = run(root, repo, "--rollback")  # onto the unmerged one
    assert forward.returncode == 0
    assert "WARNING" in forward.stderr and "NOT in origin/main" in forward.stderr
    assert "NOT in origin/main" in next(line for line in forward.stdout.splitlines() if line.startswith("rolled back:"))

    status = run(root, repo, "--status").stdout
    assert f"current -> releases/{unmerged} [UNMERGED]" in status
    assert f"previous -> releases/{new}\n" in status


@pytest.mark.parametrize("pid", [None, ""])
def test_a_lock_without_a_pid_is_named_as_left_behind(tmp_path, pid):
    root = tmp_path / "root"
    (root / ".lock").mkdir(parents=True)
    if pid is not None:
        (root / ".lock" / "pid").write_text(pid)
    env = {**os.environ, "HOME_MCP_INSTALL_ROOT": str(root)}
    r = subprocess.run(["bash", str(SCRIPT), "--rollback"], capture_output=True, text=True, env=env, timeout=30)
    assert r.returncode == 3
    assert "no pid recorded" in r.stderr and f"remove {root / '.lock'}" in r.stderr
    assert "run again when it finishes" not in r.stderr
    assert (root / ".lock").is_dir()  # never stolen


@needs_install
def test_the_sweep_never_removes_what_current_or_previous_points_at(tmp_path, repo):
    root = tmp_path / "root"
    old, new = full(repo, OLD), full(repo, NEW)
    assert run(root, repo, NEW).returncode == 0
    (root / "releases" / new / "RELEASE").unlink()  # as if lost: current still serves from here

    same = run(root, repo, NEW)  # never rebuilt in place under the running server
    assert same.returncode == 1 and "no RELEASE" in same.stderr
    assert (root / "releases" / new / ".venv").is_dir()

    r = run(root, repo, OLD)
    assert r.returncode == 0, r.stderr
    assert (link(root, "current"), link(root, "previous")) == (f"releases/{old}", f"releases/{new}")
    assert (root / "releases" / new / ".venv").is_dir()
