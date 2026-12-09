#!/usr/bin/env python3
"""Verify a monorepo import against its sources: commit count, tree equality, and each app's own tests.

A check is `ok` only when it ran and agreed, `fail` when it ran and disagreed, `unknown` when it could not run
(unreadable source, missing or timed-out test command). `unknown` is never shown as ok.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from gitenv import git_env
from import_repos import PREFIX

TEST_CMD = {
    "pi-hub": ["bash", "tests/gates.sh"],
    "LocalAI": ["npm", "test"],
    "print-lab": ["uv", "run", "pytest", "-q"],
    "appliance-ui": ["npm", "test"],
}

CHECKS = ("commit_count", "tree_equal", "own_tests")


@dataclass(frozen=True)
class Finding:
    app: str
    check: str
    status: str  # "ok" | "fail" | "unknown"
    detail: str


class _Unreadable(Exception):
    pass


def _git(cwd: Path, *args: str) -> str:
    try:
        r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, env=git_env())
    except OSError as e:
        raise _Unreadable(f"git cannot run: {e}") from e
    if r.returncode != 0:
        raise _Unreadable(f"git {' '.join(args)} in {cwd}: {r.stderr.strip()}")
    return r.stdout


def _refs(repo: Path, *patterns: str) -> list[str]:
    return _git(repo, "for-each-ref", "--format=%(refname)", *patterns).split()


def _source_count(src: Path) -> int:
    # Non-merge commits Task 1 imports: HEAD history, the source's local `release` branch and all tags. The importer
    # clones with --no-local, which sees only refs/heads/*, so a release that exists only as origin/release is not imported.
    # `--full-history -- .` on both sides: no simplification hides a side branch, and empty commits drop on both sides.
    release = _refs(src, "refs/heads/release")
    return len(_git(src, "rev-list", "--no-merges", "--full-history", "HEAD", *release, "--tags", "--", ".").split())


def _dest_count(dest: Path, app: str) -> int:
    # The same set in the dest, limited to the app's prefix so other apps' commits and the import merges do not count.
    tips = ["HEAD", *_refs(dest, f"refs/heads/{app}/release")]
    return len(_git(dest, "rev-list", "--no-merges", "--full-history", *tips, f"--tags={app}/*", "--", PREFIX[app]).split())


def _count_check(dest: Path, app: str, src: Path) -> Finding:
    want, got = _source_count(src), _dest_count(dest, app)
    if want == got:
        return Finding(app, "commit_count", "ok", f"{got} commits")
    return Finding(app, "commit_count", "fail", f"source has {want} non-merge commits, dest has {got}")


def _tree_check(dest: Path, app: str, src: Path) -> Finding:
    # The source's HEAD tree against the dest's tree at the prefix (git hashes the whole tree, so one value compares it all).
    want = _git(src, "rev-parse", "HEAD^{tree}").strip()
    got = _git(dest, "rev-parse", f"HEAD:{PREFIX[app]}").strip()
    if want == got:
        return Finding(app, "tree_equal", "ok", want)
    return Finding(app, "tree_equal", "fail", f"source tree {want}, dest {PREFIX[app]} tree {got}")


def _missing_install(cmd: list[str], app_dir: Path) -> str | None:
    """What the app's own command needs installed next to it and the folder lacks (a cheap check, no output parsing)."""
    if cmd[0] == "npm" and (app_dir / "package.json").is_file() and not (app_dir / "node_modules").is_dir():
        return "node_modules"
    if cmd[0] == "uv" and not (app_dir / ".venv").is_dir():
        return ".venv"
    return None


def _tests_check(dest: Path, app: str, cmd: list[str] | None, timeout: int) -> Finding:
    if not cmd:
        return Finding(app, "own_tests", "unknown", "no test command known for this app")
    missing = _missing_install(cmd, dest / PREFIX[app])
    if missing:
        return Finding(app, "own_tests", "unknown", f"{' '.join(cmd)} not run: {missing} missing in {PREFIX[app]} (dependencies not installed)")
    try:
        r = subprocess.run(cmd, cwd=dest / PREFIX[app], capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return Finding(app, "own_tests", "unknown", f"{' '.join(cmd)} timed out after {timeout}s")
    except OSError as e:
        return Finding(app, "own_tests", "unknown", f"{' '.join(cmd)} cannot run: {e}")
    if r.returncode == 0:
        return Finding(app, "own_tests", "ok", f"{' '.join(cmd)} exit 0")
    tail = (r.stdout + r.stderr).strip().splitlines()[-1:] or [""]
    return Finding(app, "own_tests", "fail", f"{' '.join(cmd)} exit {r.returncode}: {tail[0]}")


def verify(dest: Path, sources: dict[str, Path], test_cmds: dict[str, list[str]] | None = None, timeout: int = 1800) -> list[Finding]:
    dest = Path(dest)
    findings: list[Finding] = []
    for app, src in sources.items():
        if app not in PREFIX:
            findings += [Finding(app, c, "unknown", "unknown app") for c in CHECKS]
            continue
        src = Path(src)
        try:
            if not src.is_dir():
                raise _Unreadable(f"{src} is not a directory")
            findings += [_count_check(dest, app, src), _tree_check(dest, app, src)]
        except _Unreadable as e:
            findings += [Finding(app, c, "unknown", str(e)) for c in CHECKS]
            continue
        cmd = (test_cmds or {}).get(app) or TEST_CMD.get(app)
        findings.append(_tests_check(dest, app, cmd, timeout))
    return findings


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dest", type=Path, required=True)
    ap.add_argument("--timeout", type=int, default=1800)
    for app in PREFIX:
        ap.add_argument(f"--{app}", type=Path, required=True, dest=app, help=f"local clone of {app}")
    a = ap.parse_args(argv)
    findings = verify(a.dest, {app: getattr(a, app) for app in PREFIX}, timeout=a.timeout)
    for f in findings:
        print(f"{f.status.upper():8} {f.app:13} {f.check:13} {f.detail}")
    return 0 if all(f.status == "ok" for f in findings) else 1


if __name__ == "__main__":
    sys.exit(main())
