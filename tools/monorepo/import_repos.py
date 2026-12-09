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


def _rewrite(app: str, src: Path, work: Path, rewrite_subjects: bool) -> list[tuple[str, str]]:
    clone = work / app
    if not Path(src).is_dir():
        raise ImportSourceError(f"{app}: {src} is not a directory")
    _git(work, "clone", "-q", "--no-local", str(Path(src).resolve()), str(clone), source=app)
    if _git(clone, "rev-list", "--count", "HEAD", source=app).strip() == "0":
        raise ImportSourceError(f"{app}: {src} has no commits")
    cmd = ["filter-repo", "--force", "--to-subdirectory-filter", PREFIX[app]]
    if rewrite_subjects:
        cmd += ["--message-callback", _subject_callback(app)]
    _git(clone, *cmd, source=app)
    pairs = []
    cmap = (clone / ".git" / "filter-repo" / "commit-map").read_text().splitlines()[1:]
    for line in cmap:
        old, new = line.split()
        if set(new) != {"0"}:
            pairs.append((old, new))
    return pairs


def import_repos(sources: dict[str, Path], dest: Path, rewrite_subjects: bool) -> dict[str, list[tuple[str, str]]]:
    unknown = sorted(set(sources) - set(PREFIX))
    if unknown:
        raise ImportSourceError(f"unknown app: {', '.join(unknown)}")
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    _git(dest, "init", "-q", "-b", "main")
    result: dict[str, list[tuple[str, str]]] = {}
    with tempfile.TemporaryDirectory(prefix="monorepo-import-") as tmp:
        work = Path(tmp)
        for app, src in sources.items():
            result[app] = _rewrite(app, Path(src), work, rewrite_subjects)
            _git(dest, "fetch", "-q", str(work / app), "HEAD")
            has_head = subprocess.run(["git", "rev-parse", "-q", "--verify", "HEAD"], cwd=dest, capture_output=True).returncode == 0
            if has_head:
                _git(dest, "merge", "-q", "--allow-unrelated-histories", "--no-ff", "-m", f"import {app}", "FETCH_HEAD")
            else:
                _git(dest, "reset", "-q", "--hard", "FETCH_HEAD")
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
    except ImportSourceError as e:
        print(f"import failed: {e}", file=sys.stderr)
        return 1
    write_sha_map(res, a.sha_map)
    return 0


if __name__ == "__main__":
    sys.exit(main())
