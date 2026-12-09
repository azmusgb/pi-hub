"""The one git environment every monorepo tool (and its tests) runs git with.

The caller's GIT_* variables are dropped: GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE would point git at another repo than
the folder a tool names (a `git filter-repo --force` there rewrites that repo's history). The user's git config is not
read either: its aliases, hooks and signing must not change the answers, and git-filter-repo cannot parse a multi-line
alias in it.
"""
from __future__ import annotations

import os

ISOLATION = {"GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}


def git_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """The caller's environment without any GIT_* variable, with ISOLATION and then `extra` on top."""
    return {k: v for k, v in os.environ.items() if not k.startswith("GIT_")} | ISOLATION | (extra or {})
