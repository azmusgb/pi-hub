#!/usr/bin/env python3
"""Rehearse the A48 Pi Hub deploy path with no live target: a deploy branch built from an import must fast-forward
onto what a Pi-like bare repo holds, and the Pi's real pre-receive hook must accept it.

Steps, all in `workdir` with local paths only (never `pi`, ssh or any network remote):
1. clone the given pi-hub repo (the original is never modified);
2. make `pi.git`, a bare repo with the clone's `deploy/pi-hub-pre-receive` as its hook, seeded with the clone's main
   via `-o allow-direct` (the tip the Pi holds today);
3. import the clone alone into `home` with `import_repos`; the import's rewrite of the seeded tip is `since`;
4. commit a change under apps/pi-hub/ with `subject`;
5. `append` deploy/pi-hub onto the seeded tip;
6. push deploy/pi-hub to pi.git main, never forced, and report what happened.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy_branch  # noqa: E402
import import_repos  # noqa: E402
from gitenv import git_env  # noqa: E402

APP = "pi-hub"
BRANCH = "deploy/pi-hub"
HOOK = "deploy/pi-hub-pre-receive"
SEED_REF = "refs/rehearsal/pi-main"
IDENTITY = {"GIT_AUTHOR_NAME": "rehearsal", "GIT_AUTHOR_EMAIL": "rehearsal@localhost",
            "GIT_COMMITTER_NAME": "rehearsal", "GIT_COMMITTER_EMAIL": "rehearsal@localhost"}


class RehearsalError(Exception):
    """The rehearsal could not be set up, so it says nothing about the deploy path."""


@dataclass(frozen=True)
class RehearsalResult:
    pre_receive_accepted: bool
    fast_forward: bool
    trailer_ok: bool
    detail: str

    @property
    def ok(self) -> bool:
        return self.pre_receive_accepted and self.fast_forward and self.trailer_ok


def _run(cwd: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True,
                          env=git_env(IDENTITY))


def _git(cwd: Path, *args: str) -> str:
    r = _run(cwd, *args)
    if r.returncode != 0:
        raise RehearsalError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout.strip()


def _main_of(clone: Path) -> str:
    for ref in ("refs/heads/main", "refs/remotes/origin/main"):
        r = _run(clone, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}")
        if r.returncode == 0:
            return r.stdout.strip()
    raise RehearsalError(f"{clone} has no main branch")


def rehearse(pi_hub_clone: Path, workdir: Path, subject: str = "rehearsal change (#9999)") -> RehearsalResult:
    pi_hub_clone, workdir = Path(pi_hub_clone).resolve(), Path(workdir).resolve()
    if not pi_hub_clone.is_dir():
        raise RehearsalError(f"{pi_hub_clone} is not a directory")
    if workdir.exists() and (not workdir.is_dir() or any(workdir.iterdir())):
        raise RehearsalError(f"workdir {workdir} is not an empty directory")
    workdir.mkdir(parents=True, exist_ok=True)

    # 1. Our own clone; the original is only read.
    src, bare, home = workdir / "src", workdir / "pi.git", workdir / "home"
    _git(workdir, "clone", "-q", "--no-local", str(pi_hub_clone), str(src))
    seed = _main_of(src)
    _git(src, "checkout", "-q", "--detach", seed)  # import_repos imports HEAD; HEAD must be the seeded main

    # 2. The Pi-like bare repo with the real hook, holding today's tip.
    hook_src = src / HOOK
    if not hook_src.is_file():
        raise RehearsalError(f"{HOOK} is missing from {pi_hub_clone} main")
    _git(workdir, "init", "-q", "--bare", "-b", "main", str(bare))
    _git(bare, "config", "receive.advertisePushOptions", "true")
    hook = bare / "hooks" / "pre-receive"
    hook.write_bytes(hook_src.read_bytes())
    hook.chmod(0o755)
    _git(src, "push", "-q", "-o", "allow-direct", str(bare), f"{seed}:refs/heads/main")

    # 3. Import pi-hub alone; `since` is the rewrite of the seeded tip.
    try:
        pairs = import_repos.import_repos({APP: src}, dest=home, rewrite_subjects=True)[APP]
    except (import_repos.ImportSourceError, RuntimeError) as e:
        raise RehearsalError(f"import failed: {e}") from e
    since = next((new for old, new in pairs if old == seed), None)
    if since is None:
        raise RehearsalError(f"the import's commit map has no rewrite of the seeded tip {seed}")
    _git(home, "fetch", "-q", "--no-tags", str(bare), f"main:{SEED_REF}")

    # 4. One app change in the monorepo.
    marker = home / import_repos.PREFIX[APP] / ".rehearsal"
    marker.write_text(f"{subject}\n")
    _git(home, "add", "--", str(marker.relative_to(home)))
    _git(home, "commit", "-q", "-m", subject)
    head = _git(home, "rev-parse", "HEAD")

    # 5. Build the deploy branch onto what the Pi holds.
    try:
        made = deploy_branch.append(home, import_repos.PREFIX[APP], BRANCH, base=seed, upto=head, since=since)
    except (deploy_branch.UnknownBase, deploy_branch.NotFastForward, deploy_branch.MissingSince,
            deploy_branch.SinceMismatch, deploy_branch.GitError) as e:
        raise RehearsalError(f"append failed: {type(e).__name__}: {e}") from e
    if not made:
        raise RehearsalError("append made no commits for the rehearsal change")
    tip = made[-1]

    # 6. Push, never forced. --porcelain prints "<flag>\t<src>:<dst>\t<summary>" per ref; flag ' ' is a fast-forward,
    # '+' forced, '!' rejected.
    push = _run(home, "push", "--porcelain", str(bare), f"{BRANCH}:refs/heads/main")
    flags = [f[0] for f in (ln.split("\t") for ln in push.stdout.splitlines())
             if len(f) >= 2 and f[1].endswith(":refs/heads/main")]
    hook_refused = "pi-hub: refused" in push.stderr or "pre-receive hook declined" in push.stdout
    accepted = push.returncode == 0 and not hook_refused
    bare_main = _git(bare, "rev-parse", "main")
    is_ancestor = _run(bare, "merge-base", "--is-ancestor", seed, bare_main).returncode == 0
    fast_forward = accepted and bare_main == tip and is_ancestor and flags == [" "]
    trailer = deploy_branch.monorepo_commit(_git(home, "log", "-1", "--format=%B", tip))
    trailer_ok = trailer == head

    if accepted and not fast_forward:
        detail = (f"push accepted but not a fast-forward to the deploy tip {tip[:12]}: porcelain flags {flags!r}, "
                  f"pi.git main {seed[:12]} -> {bare_main[:12]}")
    elif accepted:
        detail = f"pi.git main {seed[:12]} -> {bare_main[:12]}; deploy tip trailer {trailer}"
    else:
        detail = f"push refused (exit {push.returncode}): {push.stderr.strip()}"
    return RehearsalResult(accepted, fast_forward, trailer_ok, detail)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    p.add_argument("pi_hub_clone", type=Path, help="a local clone of pi-hub (read only)")
    p.add_argument("workdir", type=Path, help="an empty or missing directory for the scratch repos")
    p.add_argument("--subject", default="rehearsal change (#9999)")
    a = p.parse_args(argv)
    try:
        result = rehearse(a.pi_hub_clone, a.workdir, a.subject)
    except RehearsalError as e:
        print(json.dumps({"error": str(e)}, indent=2))
        return 2
    print(json.dumps(asdict(result), indent=2))
    return 0 if result.ok else 1


if __name__ == "__main__":
    sys.exit(main())
