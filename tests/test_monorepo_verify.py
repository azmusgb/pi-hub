"""Monorepo verifier: an import is ok only when counts, trees and the app's own tests agree; unreadable is unknown."""
import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "monorepo"))
import import_repos as imp  # noqa: E402
import verify_import as ver  # noqa: E402
from test_monorepo_import import git, make_repo  # noqa: E402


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
