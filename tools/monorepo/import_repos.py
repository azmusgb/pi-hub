#!/usr/bin/env python3
"""Import the four app repos into one scratch repo, each under its own prefix, keeping every commit.

Each source is cloned into a temp dir first (the source is never modified), rewritten with git filter-repo
(--to-subdirectory-filter, optionally `(#N)` -> `(<app>#N)` on the subject's trailing PR number), then merged into
`dest` with --allow-unrelated-histories. Returns the old-to-new SHA pairs per app, from filter-repo's commit-map.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path

PREFIX = {
    "pi-hub": "apps/pi-hub",
    "LocalAI": "apps/LocalAI",
    "print-lab": "apps/print-lab",
    "appliance-ui": "packages/ui",
}

IDENTITY = {
    "GIT_AUTHOR_NAME": "monorepo-import",
    "GIT_AUTHOR_EMAIL": "monorepo-import@localhost",
    "GIT_COMMITTER_NAME": "monorepo-import",
    "GIT_COMMITTER_EMAIL": "monorepo-import@localhost",
    # git-filter-repo cannot parse a multi-line alias in the user's git config; the import needs no user config.
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_SYSTEM": os.devnull,
}


class ImportSourceError(Exception):
    """A source repo cannot be read or rewritten."""


def _git(cwd: Path, *args: str, source: str | None = None) -> str:
    env = {**os.environ, **IDENTITY}
    try:
        r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, env=env)
    except OSError as e:
        raise ImportSourceError(f"git cannot run: {e}") from e
    if r.returncode != 0:
        msg = f"git {' '.join(args)} failed: {r.stderr.strip()}"
        if source is not None:
            raise ImportSourceError(f"{source}: {msg}")
        raise RuntimeError(msg)
    return r.stdout


def _subject_callback(app: str) -> str:
    # filter-repo's message is bytes; only the first line's trailing (#N) changes, the body is untouched.
    return (
        "import re\n"
        "head, sep, rest = message.partition(b'\\n')\n"
        f"head = re.sub(rb'\\(#(\\d+)\\)(\\s*)$', rb'(' + {app.encode()!r} + rb'#\\1)\\2', head)\n"
        "return head + sep + rest\n"
    )


def _rewrite(app: str, src: Path, work: Path, rewrite_subjects: bool) -> tuple[Path, list[tuple[str, str]]]:
    """Clone and rewrite one source; return the clone and the old-to-new pairs of the commits that will be imported."""
    clone = work / app
    if not Path(src).is_dir():
        raise ImportSourceError(f"{app}: {src} is not a directory")
    _git(work, "clone", "-q", "--no-local", str(Path(src).resolve()), str(clone), source=app)
    _git(clone, "rev-list", "--count", "HEAD", source=app)  # fails on a repo with no commits
    cmd = ["filter-repo", "--force", "--to-subdirectory-filter", PREFIX[app]]
    if rewrite_subjects:
        cmd += ["--message-callback", _subject_callback(app)]
    _git(clone, *cmd, source=app)
    tips = ["HEAD", *_release_ref(clone, app), "--tags"]
    kept = set(_git(clone, "rev-list", *tips, source=app).split())
    cmap = (clone / ".git" / "filter-repo" / "commit-map").read_text().splitlines()[1:]
    pairs = [tuple(line.split()) for line in cmap]
    return clone, [(old, new) for old, new in pairs if new in kept]


def _release_ref(clone: Path, app: str) -> list[str]:
    out = _git(clone, "for-each-ref", "--format=%(refname)", "refs/heads/release", "refs/remotes/origin/release", source=app)
    return out.split()[:1]


def _has_head(repo: Path) -> bool:
    try:
        _git(repo, "rev-parse", "-q", "--verify", "HEAD")
    except RuntimeError:
        return False
    return True


def import_repos(sources: dict[str, Path], dest: Path, rewrite_subjects: bool) -> dict[str, list[tuple[str, str]]]:
    """History of HEAD, branch `release` (as <app>/release) and all tags (as <app>/<tag>); other branches are not imported."""
    unknown = sorted(set(sources) - set(PREFIX))
    if unknown:
        raise ImportSourceError(f"unknown app: {', '.join(unknown)}")
    dest = Path(dest)
    if dest.exists() and (not dest.is_dir() or any(dest.iterdir())):
        raise ImportSourceError(f"dest {dest} is not an empty directory")
    dest.mkdir(parents=True, exist_ok=True)
    _git(dest, "init", "-q", "-b", "main")
    result: dict[str, list[tuple[str, str]]] = {}
    with tempfile.TemporaryDirectory(prefix="monorepo-import-") as tmp:
        work = Path(tmp)
        for app, src in sources.items():
            clone, result[app] = _rewrite(app, Path(src), work, rewrite_subjects)
            tip = f"refs/import/{app}"
            _git(dest, "fetch", "-q", "--no-tags", str(clone), f"HEAD:{tip}")
            for ref in _release_ref(clone, app):
                _git(dest, "fetch", "-q", "--no-tags", str(clone), f"+{ref}:refs/heads/{app}/release")
            _git(dest, "fetch", "-q", "--no-tags", str(clone), f"refs/tags/*:refs/tags/{app}/*")
            if _has_head(dest):
                _git(dest, "merge", "-q", "--allow-unrelated-histories", "--no-ff", "-m", f"import {app}", tip)
            else:
                _git(dest, "reset", "-q", "--hard", tip)
            _git(dest, "update-ref", "-d", tip)
    return result


def write_sha_map(result: dict[str, list[tuple[str, str]]], path: Path) -> None:
    lines = [f"{app}\t{old}\t{new}" for app, pairs in result.items() for old, new in pairs]
    Path(path).write_text("\n".join(lines) + ("\n" if lines else ""))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dest", type=Path, required=True)
    ap.add_argument("--sha-map", type=Path, required=True)
    ap.add_argument("--no-rewrite-subjects", action="store_true")
    for app in PREFIX:
        ap.add_argument(f"--{app}", type=Path, required=True, dest=app, help=f"local clone of {app}")
    a = ap.parse_args(argv)
    try:
        res = import_repos({app: getattr(a, app) for app in PREFIX}, a.dest, not a.no_rewrite_subjects)
    except (ImportSourceError, RuntimeError) as e:
        print(f"import failed: {e}", file=sys.stderr)
        return 1
    write_sha_map(res, a.sha_map)
    return 0


if __name__ == "__main__":
    sys.exit(main())
