"""Monorepo verifier: an import is ok only when counts, trees and the app's own tests agree; unreadable is unknown."""
import os
import shutil
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "monorepo"))
import import_repos as imp  # noqa: E402
import verify_import as ver  # noqa: E402
from test_monorepo_import import git, make_repo  # noqa: E402

pytestmark = pytest.mark.skipif(shutil.which("git-filter-repo") is None, reason="needs git-filter-repo (migration tooling)")


def by_check(findings, app):
    return {f.check: f for f in findings if f.app == app}


@pytest.fixture
def imported(tmp_path):
    sources = {
        "pi-hub": make_repo(tmp_path / "a", ["one (#1)", "two", "three"]),
        "LocalAI": make_repo(tmp_path / "b", ["x", "y"]),
    }
    git(sources["pi-hub"], "tag", "v1")
    dest = tmp_path / "dest"
    imp.import_repos(sources, dest, True)
    return sources, dest


def test_ok_for_clean_import(imported):
    sources, dest = imported
    res = ver.verify(dest, sources, {"pi-hub": ["true"], "LocalAI": ["true"]})
    assert {(f.app, f.check, f.status) for f in res} == {
        (app, check, "ok") for app in sources for check in ("commit_count", "tree_equal", "own_tests")
    }
    assert all(isinstance(f, ver.Finding) for f in res)


def test_release_branch_and_tags_counted(tmp_path):
    src = make_repo(tmp_path / "a", ["one", "two"])
    git(src, "tag", "v1")
    git(src, "checkout", "-q", "-b", "release")
    (src / "r.txt").write_text("r")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "on release")
    git(src, "checkout", "-q", "main")
    dest = tmp_path / "dest"
    imp.import_repos({"pi-hub": src}, dest, True)
    got = by_check(ver.verify(dest, {"pi-hub": src}, {"pi-hub": ["true"]}), "pi-hub")
    assert got["commit_count"].status == "ok", got["commit_count"].detail


def test_missing_commit_fails_count(imported):
    sources, dest = imported
    git(sources["LocalAI"], "commit", "-q", "--allow-empty", "-m", "late")
    (sources["LocalAI"] / "late.txt").write_text("late")
    git(sources["LocalAI"], "add", "-A")
    git(sources["LocalAI"], "commit", "-q", "-m", "late file")
    got = by_check(ver.verify(dest, sources, {"pi-hub": ["true"], "LocalAI": ["true"]}), "LocalAI")
    assert got["commit_count"].status == "fail"
    assert got["tree_equal"].status == "fail"


def test_tree_mismatch_fails(imported):
    sources, dest = imported
    (dest / "apps" / "pi-hub" / "f0.txt").write_text("changed")
    git(dest, "commit", "-q", "-am", "drift")
    res = ver.verify(dest, sources, {"pi-hub": ["true"], "LocalAI": ["true"]})
    assert by_check(res, "pi-hub")["tree_equal"].status == "fail"
    assert by_check(res, "LocalAI")["tree_equal"].status == "ok"


def test_unreadable_source_is_unknown_not_ok(imported, tmp_path):
    sources, dest = imported
    plain = tmp_path / "plain"
    plain.mkdir()
    for bad in (tmp_path / "missing", plain):
        res = ver.verify(dest, {**sources, "pi-hub": bad}, {"pi-hub": ["true"], "LocalAI": ["true"]})
        got = by_check(res, "pi-hub")
        assert {f.status for f in got.values()} == {"unknown"} and set(got) == {"commit_count", "tree_equal", "own_tests"}
        assert {f.status for f in by_check(res, "LocalAI").values()} == {"ok"}


def test_missing_test_command_is_unknown(imported, monkeypatch):
    sources, dest = imported
    monkeypatch.setattr(ver, "TEST_CMD", {"pi-hub": ["true"]})
    res = ver.verify(dest, sources)
    assert by_check(res, "LocalAI")["own_tests"].status == "unknown"
    assert by_check(res, "pi-hub")["own_tests"].status == "ok"


def test_test_command_fail_timeout_and_cwd(imported):
    sources, dest = imported
    res = ver.verify(dest, sources, {"pi-hub": ["false"], "LocalAI": ["sleep", "5"]}, timeout=1)
    assert by_check(res, "pi-hub")["own_tests"].status == "fail"
    assert by_check(res, "LocalAI")["own_tests"].status == "unknown"
    res = ver.verify(dest, sources, {"pi-hub": ["test", "-f", "f0.txt"], "LocalAI": ["test", "-f", "f0.txt"]})
    assert by_check(res, "pi-hub")["own_tests"].status == "ok"  # cwd is dest/apps/pi-hub
    res = ver.verify(dest, sources, {"pi-hub": ["no-such-binary-xyz"], "LocalAI": ["true"]})
    assert by_check(res, "pi-hub")["own_tests"].status == "unknown"


OK = {"pi-hub": ["true"]}


def count_status(dest, src):
    return by_check(ver.verify(dest, {"pi-hub": src}, OK), "pi-hub")["commit_count"]


def test_origin_release_only_is_not_counted(tmp_path):
    upstream = make_repo(tmp_path / "up", ["one", "two"])
    git(upstream, "checkout", "-q", "-b", "release")
    (upstream / "r.txt").write_text("r")
    git(upstream, "add", "-A")
    git(upstream, "commit", "-q", "-m", "on release")
    git(upstream, "checkout", "-q", "main")
    src = tmp_path / "clone"
    git(tmp_path, "clone", "-q", str(upstream), str(src))
    assert "refs/remotes/origin/release" in git(src, "for-each-ref", "--format=%(refname)")
    dest = tmp_path / "dest"
    imp.import_repos({"pi-hub": src}, dest, True)
    assert count_status(dest, src).status == "ok"


def test_treesame_merge_still_ok(tmp_path):
    src = make_repo(tmp_path / "a", ["one"])
    git(src, "checkout", "-q", "-b", "side")
    (src / "s.txt").write_text("s")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "side work")
    git(src, "checkout", "-q", "main")
    (src / "m.txt").write_text("m")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "main work")
    git(src, "merge", "-q", "-s", "ours", "--no-ff", "-m", "merge ours", "side")
    dest = tmp_path / "dest"
    imp.import_repos({"pi-hub": src}, dest, True)
    assert count_status(dest, src).status == "ok", count_status(dest, src).detail


def test_empty_commit_still_ok(tmp_path):
    src = make_repo(tmp_path / "a", ["one", "two"])
    git(src, "commit", "-q", "--allow-empty", "-m", "empty")
    dest = tmp_path / "dest"
    imp.import_repos({"pi-hub": src}, dest, True)
    assert count_status(dest, src).status == "ok", count_status(dest, src).detail


def test_tag_on_unreachable_commit_counted_both_sides(tmp_path):
    src = make_repo(tmp_path / "a", ["one"])
    git(src, "checkout", "-q", "-b", "gone")
    (src / "g.txt").write_text("g")
    git(src, "add", "-A")
    git(src, "commit", "-q", "-m", "tagged only")
    git(src, "tag", "v9")
    git(src, "checkout", "-q", "main")
    git(src, "branch", "-q", "-D", "gone")
    dest = tmp_path / "dest"
    imp.import_repos({"pi-hub": src}, dest, True)
    assert "pi-hub/v9" in git(dest, "tag").split()
    assert count_status(dest, src).status == "ok"
    assert "2 commits" in count_status(dest, src).detail


def fake_npm(tmp_path, monkeypatch, code):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    npm = bin_dir / "npm"
    npm.write_text(f"#!/bin/sh\nexit {code}\n")
    npm.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")


def test_own_tests_installed_tree_fail_and_ok(imported, tmp_path, monkeypatch):
    sources, dest = imported
    app = dest / ver.PREFIX["LocalAI"]
    (app / "package.json").write_text("{}")
    (app / "node_modules").mkdir()
    cmds = {"pi-hub": ["true"], "LocalAI": ["npm", "test"]}
    fake_npm(tmp_path, monkeypatch, 1)
    assert by_check(ver.verify(dest, sources, cmds), "LocalAI")["own_tests"].status == "fail"
    fake_npm_dir = tmp_path / "bin"
    (fake_npm_dir / "npm").write_text("#!/bin/sh\nexit 0\n")
    assert by_check(ver.verify(dest, sources, cmds), "LocalAI")["own_tests"].status == "ok"


def test_own_tests_unknown_when_dependencies_not_installed(imported, tmp_path, monkeypatch):
    sources, dest = imported
    (dest / ver.PREFIX["LocalAI"] / "package.json").write_text("{}")
    fake_npm(tmp_path, monkeypatch, 1)  # would fail if it ran
    f = by_check(ver.verify(dest, sources, {"pi-hub": ["true"], "LocalAI": ["npm", "test"]}), "LocalAI")["own_tests"]
    assert f.status == "unknown" and "node_modules" in f.detail
    fake_uv = tmp_path / "bin" / "uv"
    fake_uv.write_text("#!/bin/sh\nexit 1\n")
    fake_uv.chmod(0o755)
    f = by_check(ver.verify(dest, sources, {"pi-hub": ["uv", "run", "pytest"], "LocalAI": ["true"]}), "pi-hub")["own_tests"]
    assert f.status == "unknown" and ".venv" in f.detail
