#!/usr/bin/env python3
"""Append-only deploy branches (A48): one stored branch per deploy target, only ever fast-forwarded.

The branch's tree is the contents of the app's folder at the root. Its first commit is a child of the commit the target
holds today, so every push to the target is a fast-forward. Each later commit replays one first-parent monorepo commit
that changed the app, with the original subject and body and a final `Monorepo-Commit: <sha>` trailer. The newest
trailer records the last monorepo commit covered, so a re-run appends only what is new. The ref moves only by
compare-and-swap `git update-ref`; nothing here forces.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

from gitenv import git_env

ZERO = "0" * 40
TRAILER = re.compile(r"^Monorepo-Commit: ([0-9a-f]{40})$")


class UnknownBase(Exception):
    """The commit the target holds today does not exist in this repo."""


class NotFastForward(Exception):
    """Appending would not be a fast-forward from what the target holds."""


class MissingSince(Exception):
    """A new deploy branch needs the monorepo commit whose app tree the base already holds."""


class SinceMismatch(Exception):
    """`since`'s app tree is not the tree the base holds, so the replay would start from the wrong place (a change
    between them would never be deployed, or one would be deployed twice)."""


class GitError(Exception):
    pass


def _git(repo: Path, *args: str, stdin: str | None = None, env: dict[str, str] | None = None) -> str:
    r = subprocess.run(["git", *args], cwd=repo, input=stdin, capture_output=True, text=True,
                       env=git_env(env))
    if r.returncode != 0:
        raise GitError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout


def _resolve(repo: Path, rev: str, kind: str | None = "commit") -> str | None:
    # kind None: no peel, for `<rev>:<path>` (a `^{...}` after the colon would be read as part of the path)
    r = subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{rev}^{{{kind}}}" if kind else rev], cwd=repo,
                       capture_output=True, text=True, env=git_env())
    return r.stdout.strip() if r.returncode == 0 else None


def _is_ancestor(repo: Path, a: str, b: str) -> bool:
    r = subprocess.run(["git", "merge-base", "--is-ancestor", a, b], cwd=repo, capture_output=True,
                       env=git_env())
    if r.returncode not in (0, 1):
        raise GitError(f"git merge-base --is-ancestor {a} {b}: {r.stderr.decode().strip()}")
    return r.returncode == 0


def monorepo_commit(message: str) -> str | None:
    """The sha on the last `Monorepo-Commit: <40 lowercase hex>` line of the message's final paragraph, else None."""
    paragraphs = [p for p in re.split(r"\n[ \t]*\n", message.strip()) if p.strip()]
    if not paragraphs:
        return None
    lines = [ln.strip() for ln in paragraphs[-1].splitlines() if ln.strip().startswith("Monorepo-Commit:")]
    if not lines:
        return None
    m = TRAILER.match(lines[-1])
    return m.group(1) if m else None


def _replay_message(repo: Path, sha: str) -> str:
    subject = _git(repo, "log", "-1", "--format=%s", sha).strip()
    body = _git(repo, "log", "-1", "--format=%b", sha).strip()
    parts = [subject, body] if body else [subject]
    return "\n\n".join([*parts, f"Monorepo-Commit: {sha}"]) + "\n"


def _identity(repo: Path, sha: str) -> dict[str, str]:
    # Author and committer are both the monorepo commit's author, so the same replay yields the same SHA anywhere.
    name, email, date = _git(repo, "log", "-1", "--date=raw", "--format=%an%x00%ae%x00%ad", sha).rstrip("\n").split("\0")
    return {"GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email, "GIT_AUTHOR_DATE": date,
            "GIT_COMMITTER_NAME": name, "GIT_COMMITTER_EMAIL": email, "GIT_COMMITTER_DATE": date}


def append(repo: Path, prefix: str, branch: str, base: str, upto: str, since: str | None = None) -> list[str]:
    """Append to refs/heads/<branch> one commit per first-parent monorepo commit in (last covered..upto] that changed
    `prefix`. Returns the new SHAs, oldest first; [] when nothing is new.

    `base` is the commit the target holds today. When the branch does not exist yet, the first new commit's parent is
    `base` and `since` (the monorepo commit whose app tree `base` already holds) is the lower bound. When it exists,
    `base` must be in its history and the tip's `Monorepo-Commit` trailer is the lower bound; `since` is ignored.
    A new branch whose `since` does not hold `base`'s tree at `prefix` raises SinceMismatch before anything is written.
    A commit in range whose app tree is the one already on the branch (a later app's import merge) is skipped.
    """
    prefix = prefix.strip("/")
    ref = f"refs/heads/{branch}"
    base_sha = _resolve(repo, base)
    if base_sha is None:
        raise UnknownBase(f"base {base!r} is not a commit in {repo}")
    upto_sha = _resolve(repo, upto)
    if upto_sha is None:
        raise GitError(f"upto {upto!r} is not a commit in {repo}")
    tip = _resolve(repo, ref)

    if tip is None or tip == base_sha and monorepo_commit(_git(repo, "log", "-1", "--format=%B", tip)) is None:
        # New branch (or one still sitting on base): start from base, covered up to `since`.
        if since is None:
            raise MissingSince(f"{ref} has no covered monorepo commit yet; pass since=<monorepo commit whose "
                               f"{prefix} tree equals {base_sha}>")
        lower = _resolve(repo, since)
        if lower is None:
            raise GitError(f"since {since!r} is not a commit in {repo}")
        since_tree, base_tree = _resolve(repo, f"{lower}:{prefix}", None), _resolve(repo, base_sha, "tree")
        if since_tree != base_tree:
            raise SinceMismatch(f"since {lower} has {prefix} tree {since_tree or '(none)'}, but base {base_sha} holds "
                                f"tree {base_tree}")
        parent, old = base_sha, tip or ZERO
    else:
        if not _is_ancestor(repo, base_sha, tip):
            raise NotFastForward(f"base {base_sha} is not in the history of {ref} ({tip}); the target would not "
                                 f"fast-forward")
        lower = monorepo_commit(_git(repo, "log", "-1", "--format=%B", tip))
        if lower is None:
            raise NotFastForward(f"tip {tip} of {ref} has no Monorepo-Commit trailer, so the covered range is "
                                 f"unknown; refusing to append")
        if _resolve(repo, lower) is None:
            raise NotFastForward(f"tip {tip} of {ref} names monorepo commit {lower}, which is not in {repo}")
        parent, old = tip, tip

    if not _is_ancestor(repo, lower, upto_sha):
        raise NotFastForward(f"last covered monorepo commit {lower} is not an ancestor of {upto_sha}")

    todo = _git(repo, "rev-list", "--first-parent", "--reverse", f"{lower}..{upto_sha}", "--", prefix).split()
    made: list[str] = []
    parent_tree = _resolve(repo, parent, "tree")
    for sha in todo:
        tree = _git(repo, "rev-parse", f"{sha}:{prefix}").strip()
        if tree == parent_tree:
            continue  # no change to deploy (e.g. a later app's import merge): never a commit whose tree is its parent's
        new = _git(repo, "commit-tree", tree, "-p", parent, "-F", "-", stdin=_replay_message(repo, sha),
                   env=_identity(repo, sha)).strip()
        _git(repo, "update-ref", "-m", f"deploy-branch: {sha}", ref, new, old)
        made.append(new)
        parent = old = new
        parent_tree = tree
    return made


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    p.add_argument("--repo", type=Path, default=Path.cwd())
    p.add_argument("--prefix", required=True, help="app folder, e.g. apps/pi-hub")
    p.add_argument("--branch", required=True, help="deploy branch, e.g. deploy/pi-hub")
    p.add_argument("--base", required=True, help="the commit the target holds today")
    p.add_argument("--upto", default="HEAD")
    p.add_argument("--since", help="first run only: the monorepo commit whose app tree equals base's tree")
    a = p.parse_args(argv)
    try:
        made = append(a.repo, a.prefix, a.branch, a.base, a.upto, a.since)
    except (UnknownBase, NotFastForward, MissingSince, SinceMismatch, GitError) as e:
        print(f"{type(e).__name__}: {e}", file=sys.stderr)
        return 1
    print("\n".join(made) if made else f"{a.branch}: nothing new")
    return 0


if __name__ == "__main__":
    sys.exit(main())
