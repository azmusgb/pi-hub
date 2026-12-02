"""deploy_state and service_logs against a fake command runner: what each target's records say, mapped to
blockers and warnings, and logs bounded, filtered and redacted."""
import json

import pytest
from mcp import Client

from home_mcp import deploy, logs, shell
from home_mcp.server import build_server

LIVE, NEW, OTHER = "a" * 40, "b" * 40, "c" * 40


def ok(out=""):
    return shell.Run(0, out, "")


class FakeHosts:
    """Answers the exact commands deploy_state and logs run, from a small description of each machine."""

    def __init__(self, **kw):
        self.refs = {"main": LIVE, LIVE: LIVE, NEW: NEW, OTHER: OTHER, LIVE[:10]: LIVE}
        self.ancestors = {(LIVE, NEW), (LIVE, LIVE), (NEW, NEW), (OTHER, OTHER)}  # (ancestor, descendant)
        self.unknown = set()
        self.logs = {}  # "<from>..<to>": the subjects `git log` prints; a range not listed isn't in the checkout
        self.dirty = ""
        self.github_main = LIVE
        self.pi_main = LIVE
        self.live = LIVE[:10]
        self.releases = [{"sha": LIVE[:10], "status": "live", "message": "Tests passed.", "ts": 1793481254}]
        self.pi_ssh = None
        self.pc = {"health": "HEALTHY", "healthDetail": "ok", "deploymentStatus": "HEALTHY", "currentCommit": LIVE,
                   "deploymentIdentityMismatch": False, "repoHead": LIVE, "originRelease": LIVE,
                   "deployedAt": "2026-10-31T00:48:21-04:00", "previousCommit": OTHER, "taskInstalled": True,
                   "taskState": "Ready", "taskLastRunTime": "/Date(1793484163000)/", "taskLastResult": 0,
                   "taskNextRunTime": "/Date(1793484459000)/", "checkedAt": "2026-10-31T18:03:51-04:00"}
        self.pc_out = None
        self.pc_dirty = ""
        self.gh_release, self.gh_main = LIVE, LIVE
        self.log_out = shell.Run(0, "", "")
        self.calls = []
        self.__dict__.update(kw)

    async def __call__(self, argv, timeout=30):
        self.calls.append(argv)
        if argv[0] == "ssh":
            cmd = argv[-1]
            if cmd == deploy.PI_LIVE:
                return self.pi_ssh or ok(f"/opt/pi-hub/releases/{self.live}\n" + json.dumps(self.releases))
            if cmd == deploy.PC_STATUS:
                return self.pc_out or ok(json.dumps(self.pc))
            if cmd == deploy.PC_DIRTY:
                return ok(self.pc_dirty)
            return self.log_out
        args = argv[3:]
        if args[:3] == ["rev-parse", "--verify", "--quiet"]:
            ref = args[3].removesuffix("^{commit}")
            return ok(self.refs[ref] + "\n") if ref in self.refs else shell.Run(1, "", "")
        if args == ["status", "--porcelain", "-z"]:
            return ok(self.dirty)
        if args[:2] == ["ls-remote", "origin"] and "refs/heads/release" in args:
            return ok(f"{self.gh_main}\trefs/heads/main\n{self.gh_release}\trefs/heads/release\n")
        if args[:2] == ["ls-remote", "origin"]:
            return ok(f"{self.github_main}\trefs/heads/main\n")
        if args[:2] == ["ls-remote", "pi"]:
            return ok(f"{self.pi_main}\trefs/heads/main\n")
        if args[:2] == ["merge-base", "--is-ancestor"]:
            a, d = args[2], args[3]
            if a in self.unknown or d in self.unknown:
                return shell.Run(128, "", "fatal: Not a valid commit name")
            return ok() if (a, d) in self.ancestors else shell.Run(1, "", "")
        if args[:3] == ["log", "--format=%s", "--end-of-options"] and len(args) == 4:
            return ok(self.logs[args[3]]) if args[3] in self.logs else shell.Run(128, "", "fatal: bad revision")
        raise AssertionError(f"unexpected command {argv}")


async def test_pi_hub_aligned_is_ready_and_says_already_live():
    d = await deploy.deploy_state(FakeHosts(), "pi-hub")
    assert d["ok"] and d["ready"] and d["blockers"] == []
    assert d["intended"] == {"ref": "main", "sha": LIVE}
    assert d["live"] == {"sha": LIVE[:10], "status": "live", "message": "Tests passed.", "at": d["live"]["at"]}
    assert d["warnings"] == ["the intended commit is already live; a release would be a no-op"]


async def test_pi_hub_new_commit_on_top_of_live_is_ready():
    hosts = FakeHosts(github_main=NEW)
    hosts.refs["main"] = NEW
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert d["ready"] and d["warnings"] == [] and d["intended"]["sha"] == NEW


async def test_pi_hub_advanced_by_another_session_blocks():
    hosts = FakeHosts(pi_main=OTHER, live=OTHER[:10],
                      releases=[{"sha": OTHER[:10], "status": "live", "message": "x", "ts": 2}])
    hosts.refs["main"] = NEW
    hosts.refs[OTHER[:10]] = OTHER
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert not d["ready"]
    assert any("another session may have released" in b for b in d["blockers"])


async def test_pi_hub_live_differs_from_repository_blocks():
    d = await deploy.deploy_state(FakeHosts(pi_main=NEW), "pi-hub")
    assert any("a release failed or is in progress" in b for b in d["blockers"])


async def test_pi_hub_newest_attempt_not_running_blocks():
    releases = [{"sha": LIVE[:10], "status": "live", "message": "ok", "ts": 1},
                {"sha": NEW[:10], "status": "failed", "message": "gate failed", "ts": 2}]
    d = await deploy.deploy_state(FakeHosts(releases=releases), "pi-hub")
    assert any("newest release attempt" in b and "gate failed" in b for b in d["blockers"])


async def test_pi_hub_dirty_checkout_blocks_install_sh():
    d = await deploy.deploy_state(FakeHosts(dirty=" M hub/app.py\0"), "pi-hub")
    assert not d["local_checkout_clean"] and any("install.sh refuses" in b for b in d["install_sh"]["blockers"])


async def test_pi_hub_unknown_target_commit_says_fetch():
    hosts = FakeHosts(pi_main=OTHER)
    hosts.unknown.add(OTHER)
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert any("fetch to compare" in b for b in d["blockers"])


async def test_pi_hub_unreachable_pi_is_an_error_and_blocks():
    d = await deploy.deploy_state(FakeHosts(pi_ssh=shell.Run(255, "", "ssh: connect to host pi: timed out")), "pi-hub")
    assert d["ok"] is False and not d["ready"]
    assert d["errors"][0]["error"] == "unreachable" and "timed out" in d["errors"][0]["detail"]


async def test_pi_hub_intended_not_on_github_and_not_main_warns():
    hosts = FakeHosts()
    hosts.refs["feat/x"] = NEW
    d = await deploy.deploy_state(hosts, "pi-hub", "feat/x")
    assert any("not on GitHub main" in w for w in d["warnings"])
    assert any("install.sh ships local main" in b for b in d["install_sh"]["blockers"])


async def test_pi_hub_missing_ref_blocks():
    d = await deploy.deploy_state(FakeHosts(), "pi-hub", "nope")
    assert any("nope is not a commit" in b for b in d["blockers"])


@pytest.mark.parametrize("target,intended", [("netmon", None), ("pi-hub", "--upload-pack=x"),
                                             ("pi-hub", "main..evil"), ("localai", "main")])
async def test_deploy_state_rejects_bad_arguments(target, intended):
    with pytest.raises(ValueError):
        await deploy.deploy_state(FakeHosts(), target, intended)


async def test_localai_healthy_is_ready_and_notes_unshipped_main():
    d = await deploy.deploy_state(FakeHosts(gh_main=NEW), "localai")
    assert d["ok"] and d["ready"]
    assert d["safe_deploy_task"]["last_run"].startswith("2026-10-31")
    assert d["pc_checkout"] == {"head": LIVE, "release_as_fetched": LIVE, "clean": True}
    assert d["warnings"] == [f"main ({NEW[:12]}) has merged work not shipped to release ({LIVE[:12]})"]


async def test_localai_dirty_pc_checkout_blocks():
    d = await deploy.deploy_state(FakeHosts(pc_dirty=" M app/server/chat.js\n"), "localai")
    assert d["pc_checkout"]["clean"] is False and any("Safe Deploy skips" in b for b in d["blockers"])


async def test_localai_pending_release_blocks():
    d = await deploy.deploy_state(FakeHosts(gh_release=NEW), "localai", NEW[:12])
    assert any("not deployed yet" in b for b in d["blockers"])
    assert "the intended commit is on release, waiting for Safe Deploy" in d["warnings"]


async def test_localai_unhealthy_blocks():
    hosts = FakeHosts()
    hosts.pc |= {"health": "UNREACHABLE", "healthDetail": "refused", "deploymentStatus": "ROLLED_BACK"}
    d = await deploy.deploy_state(hosts, "localai")
    assert any("health is UNREACHABLE" in b for b in d["blockers"])
    assert any("ROLLED_BACK" in b for b in d["blockers"])


async def test_localai_bad_status_json_is_an_error():
    d = await deploy.deploy_state(FakeHosts(pc_out=ok("Format-List output")), "localai")
    assert d["ok"] is False and d["errors"][0]["error"] == "bad_json" and not d["ready"]


@pytest.mark.parametrize("args", [{"service": "bash"}, {"service": "pi-hub", "minutes": 0},
                                  {"service": "pi-hub", "minutes": 1441}, {"service": "pi-hub", "lines": 501},
                                  {"service": "pi-hub", "contains": ""}])
async def test_logs_rejects_bad_arguments(args):
    with pytest.raises(ValueError):
        await logs.logs(FakeHosts(), **args)


async def test_logs_commands_are_fixed_per_service():
    hosts = FakeHosts()
    for service in ("pi-hub", "localai", "localai-deploy"):
        await logs.logs(hosts, service, 15, 40)
    cmds = [c[-1] for c in hosts.calls]
    assert cmds[0] == "journalctl -u pi-hub --since -15min -n 40 --no-pager -o short-iso"
    assert cmds[1] == "docker logs --timestamps --since 15m --tail 40 local-ai-appliance 2>&1"
    assert cmds[2] == "powershell -NoProfile -Command \"Get-Content -LiteralPath 'C:\\LocalAI\\.deploy\\auto-deploy.log' -Tail 40\""
    assert [c[-2] for c in hosts.calls] == ["pi", "windows", "windows"]


def test_redaction():
    assert logs.redact("token=abc123 ok") == "token=[redacted] ok"
    assert "xyz" not in logs.redact("Authorization: Bearer xyz")
    assert "xyz" not in logs.redact("authorization=Basic xyz")
    assert logs.redact('"password": "hunter2"') == '"password": "[redacted]"'
    assert logs.redact("GET /api?key=s3cret&x=1") == "GET /api?key=[redacted]&x=1"
    assert logs.redact("blob " + "Zx9" * 20) == "blob [redacted]"
    assert logs.redact(f"deployed {LIVE}") == f"deployed {LIVE}"
    path = "/opt/pi-hub/releases/22cf1f6a76/hub/static/js/some-long-module-name-for-the-wall.mjs"
    assert logs.redact(f"GET {path} 200") == f"GET {path} 200"
    assert logs.redact("x" * 60) == "x" * 60
    assert logs.redact("access_token=abc") == "access_token=[redacted]"
    assert logs.redact("client_secret: abc") == "client_secret: [redacted]"
    assert logs.redact("FOO_API_KEY=abc") == "FOO_API_KEY=[redacted]"
    assert logs.redact("X-Hub-Mac-Key: abc") == "X-Hub-Mac-Key: [redacted]"
    assert logs.redact("spin up the pinned spool") == "spin up the pinned spool"
    assert logs.redact("password=a&b rest") == "password=[redacted] rest"
    assert logs.redact("GET /cb?code=123&sig=abc&state=ok") == "GET /cb?code=[redacted]&sig=[redacted]&state=ok"
    assert logs.redact("GET /x?access_token=abc&page=2") == "GET /x?access_token=[redacted]&page=2"
    assert logs.redact("exited with code 1") == "exited with code 1"
    assert logs.redact("run --password x --token y") == "run --password [redacted] --token [redacted]"
    assert logs.redact("A_B_C_D_E_F_SECRET=abc") == "A_B_C_D_E_F_SECRET=[redacted]"
    assert logs.redact("monkey business, keyboard input, spin") == "monkey business, keyboard input, spin"


def test_truncation_never_leaves_part_of_a_secret():
    token = "Ab1" * 20
    out = logs.redact("x " * 490 + token)
    assert len(out) <= logs.MAX_LINE and "Ab1" not in out
    out = logs.redact("y" * 995 + " password=hunter2")
    assert "hunt" not in out


def test_scan_cut_drops_the_split_token():
    # A long secret first shrinks to [redacted], which would pull the text at the scan cut into the output.
    long_secret = "Ab1" * 21_833  # 65,499 characters
    split = "Zz9" * 20  # 60 characters, cut down to fewer than 40 by MAX_SCAN
    line = long_secret + " " + split
    assert len(long_secret) + 1 < logs.MAX_SCAN < len(line) - 20
    out = logs.redact(line)
    assert "Zz9" not in out and out.endswith("[truncated]")
    assert logs.redact("x" * 70_000) == " [truncated]"


def test_redaction_is_bounded_on_hostile_lines():
    import time
    hostile = "a_" * 50_000 + "!"
    started = time.perf_counter()
    out = logs.redact(hostile)
    assert time.perf_counter() - started < 0.5 and len(out) <= logs.MAX_LINE


async def test_logs_filters_redacts_and_drops_no_entries():
    out = "-- No entries --\nINFO started\nERROR token=abc failed\nerror again\n"
    d = await logs.logs(FakeHosts(log_out=ok(out)), "pi-hub", contains="error")
    assert d["ok"] and d["lines"] == ["ERROR token=[redacted] failed", "error again"] and d["count"] == 2


async def test_logs_filter_cannot_probe_redacted_values():
    hosts = FakeHosts(log_out=ok("login password=hunter2\n"))
    assert (await logs.logs(hosts, "pi-hub", contains="hunter2"))["lines"] == []
    assert (await logs.logs(hosts, "pi-hub", contains="password=h"))["lines"] == []


async def test_logs_byte_cap_keeps_newest():
    out = "\n".join(f"line {i} " + "word " * 180 for i in range(60))
    d = await logs.logs(FakeHosts(log_out=ok(out)), "pi-hub", lines=500)
    assert d["truncated"] and d["lines"][-1].startswith("line 59")
    assert sum(len(x) for x in d["lines"]) <= logs.MAX_BYTES


async def test_logs_failure_is_structured_and_redacted():
    d = await logs.logs(FakeHosts(log_out=shell.Run(1, "", "denied for token=abc")), "localai")
    assert d["ok"] is False and d["lines"] == []
    assert d["errors"][0] == {"source": "docker on windows", "error": "command", "detail": "denied for token=[redacted]"}


async def test_tools_are_served_read_only():
    from test_hub_tools import serve
    async with Client(build_server(serve(), runner=FakeHosts())) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
        assert {"deploy_state", "service_logs"} <= set(tools)
        assert tools["deploy_state"].annotations.read_only_hint
        result = await client.call_tool("deploy_state", {"target": "pi-hub"})
        assert result.structured_content["ready"] is True
        bad = await client.call_tool("service_logs", {"service": "rm -rf"})
        assert bad.is_error


def test_clean_stderr_drops_ssh_banner():
    err = "** WARNING: connection is not using a post-quantum key exchange algorithm.\n** x\nreal error"
    assert shell.clean_stderr(err) == "real error"


def test_ssh_env_recovers_agent_socket(monkeypatch):
    monkeypatch.delenv("SSH_AUTH_SOCK", raising=False)
    monkeypatch.setattr(shell, "_agent_socket", None)
    monkeypatch.setattr(shell.subprocess, "run", lambda *a, **k: shell.subprocess.CompletedProcess(a, 0, "/tmp/agent\n", ""))
    assert shell.ssh_env()["SSH_AUTH_SOCK"] == "/tmp/agent"
    monkeypatch.setenv("SSH_AUTH_SOCK", "/tmp/mine")
    assert shell.ssh_env()["SSH_AUTH_SOCK"] == "/tmp/mine"


# --- Review of 31 Oct 2026: reproductions that must not pass as "ready" or "redacted" ------------------------------

@pytest.mark.parametrize("status", ["{}", "[]", '{"health": "HEALTHY"}', '{"currentCommit": "not-a-sha", "health": "HEALTHY", "deploymentStatus": "HEALTHY"}'])
async def test_localai_status_without_valid_evidence_is_not_ready(status):
    d = await deploy.deploy_state(FakeHosts(pc_out=ok(status)), "localai")
    assert not d["ok"] and not d["ready"]
    assert any(e["source"].startswith("Get-LocalAI-DeployStatus") for e in d["errors"])


async def test_localai_missing_remote_branches_is_an_error():
    hosts = FakeHosts()
    async def no_release(argv, timeout=30):
        if argv[3:5] == ["ls-remote", "origin"]:
            return ok(f"{LIVE}\trefs/heads/main\n")
        return await FakeHosts.__call__(hosts, argv, timeout)
    d = await deploy.deploy_state(no_release, "localai")
    assert not d["ready"] and any("release" in e["source"] for e in d["errors"])


async def test_localai_unrelated_intended_sha_blocks():
    d = await deploy.deploy_state(FakeHosts(), "localai", intended="d" * 40)
    assert not d["ready"]
    assert any("is neither the running release nor release" in b for b in d["blockers"])


async def test_localai_intended_on_release_or_live_is_allowed():
    assert (await deploy.deploy_state(FakeHosts(), "localai", intended=LIVE))["ready"]


async def test_pi_hub_unreadable_history_is_an_error_not_an_empty_list():
    d = await deploy.deploy_state(FakeHosts(pi_ssh=ok(f"/opt/pi-hub/releases/{LIVE[:10]}\nnot json")), "pi-hub")
    assert not d["ready"] and any(e["error"] == "bad_history" for e in d["errors"])


@pytest.mark.parametrize("status", ["failed", "rolled-back"])
async def test_pi_hub_failed_attempt_with_the_running_sha_still_blocks(status):
    releases = [{"sha": LIVE[:10], "status": "live", "message": "ok", "ts": 1},
                {"sha": LIVE[:10], "status": status, "message": "re-release failed", "ts": 2}]
    d = await deploy.deploy_state(FakeHosts(releases=releases), "pi-hub")
    assert not d["ready"] and any("re-release failed" in b for b in d["blockers"])


async def test_pi_hub_running_release_recorded_as_failed_blocks():
    releases = [{"sha": LIVE[:10], "status": "failed", "message": "recovery needs attention", "ts": 3}]
    d = await deploy.deploy_state(FakeHosts(releases=releases), "pi-hub")
    assert d["live"]["status"] == "failed" and not d["ready"]


async def test_pi_hub_running_release_missing_from_history_blocks():
    d = await deploy.deploy_state(FakeHosts(releases=[]), "pi-hub")
    assert not d["ready"] and any("no release record" in b for b in d["blockers"])


@pytest.mark.parametrize("line", [
    "{'password': 'SYNTHETIC_SECRET'}",
    '{"password": "SYNTHETIC_SECRET"}',
    'password="SYNTHETIC SECRET"',
    "password='SYNTHETIC SECRET' next",
    "access_token=shortsynthetic",
    "client_secret: shortsynthetic",
    "X-Api-Key: shortsynthetic",
    "db_password = SYNTHETIC",
    "{'auth': {'token': 'SYNTHETIC_SECRET'}}",
    "password=SYNTHETIC}SECRET",
    "token=SYNTHETIC]SECRET",
    "{token: SYNTHETIC}",
])
def test_redaction_covers_quoted_compound_and_structured_forms(line):
    out = logs.redact(line)
    assert "SYNTHETIC" not in out and "SECRET" not in out.replace("[redacted]", "") and "shortsynthetic" not in out, out


def test_redaction_keeps_ordinary_words():
    assert logs.redact("monkey business, key_count=3 tokens=5") == "monkey business, key_count=3 tokens=5"


async def test_logs_byte_budget_counts_utf8_bytes():
    out = "\n".join("é€" * 400 for _ in range(200))
    d = await logs.logs(FakeHosts(log_out=ok(out)), "pi-hub", lines=500)
    assert len("\n".join(d["lines"]).encode()) <= logs.MAX_BYTES and d["truncated"]


async def test_logs_a_shortened_line_is_disclosed():
    d = await logs.logs(FakeHosts(log_out=ok("x " * 1000)), "pi-hub")
    assert d["truncated"] and d["lines_shortened"] == 1 and d["lines"][0].endswith("[cut]")


def test_redaction_puts_back_only_trailing_brackets():
    assert logs.redact("{token: abc}") == "{token: [redacted]}"
    assert logs.redact("password=ab}cd done") == "password=[redacted] done"


# The working tree and the release candidate are different things: `git push pi <sha>:main` ships only the commit,
# while install.sh refuses any `git status --porcelain` output (deploy/install.sh:11). Facts first, then each path's policy.
async def test_pi_hub_untracked_files_dont_block_a_push_release_but_do_block_install_sh():
    d = await deploy.deploy_state(FakeHosts(dirty="?? data/\0?? notes.txt\0"), "pi-hub")
    assert d["ready"] and d["blockers"] == []
    assert d["checkout"] == {"state": "dirty", "tracked_changes": [], "untracked": ["data/", "notes.txt"]}
    assert not d["install_sh"]["ready"]
    assert any("install.sh refuses" in b and "data/" in b for b in d["install_sh"]["blockers"])
    assert any("untracked" in w and "data/" in w for w in d["warnings"])


async def test_pi_hub_tracked_changes_warn_that_a_push_wont_ship_them():
    d = await deploy.deploy_state(FakeHosts(dirty=" M hub/app.py\0R  b.py\0a.py\0"), "pi-hub")
    assert d["ready"]
    assert d["checkout"]["tracked_changes"] == ["hub/app.py", "b.py"]
    assert any("won't ship" in w and "hub/app.py" in w for w in d["warnings"])
    assert not d["install_sh"]["ready"]


async def test_pi_hub_unreadable_checkout_is_unknown_never_clean():
    hosts = FakeHosts()
    real = hosts.__call__

    async def failing(argv, timeout=30):
        if argv[3:] == ["status", "--porcelain", "-z"]:
            return shell.Run(128, "", "fatal: not a git repository")
        return await real(argv, timeout)
    d = await deploy.deploy_state(failing, "pi-hub")
    assert d["checkout"] == {"state": "unknown", "tracked_changes": None, "untracked": None}
    assert d["local_checkout_clean"] is None
    assert not d["ready"] and not d["install_sh"]["ready"]


async def test_pi_hub_clean_checkout_is_ready_on_both_paths():
    d = await deploy.deploy_state(FakeHosts(), "pi-hub")
    assert d["checkout"] == {"state": "clean", "tracked_changes": [], "untracked": []}
    assert d["install_sh"] == {"ready": True, "blockers": [], "warnings": []}


async def test_pi_hub_install_sh_ships_local_main_not_the_intended_ref():
    hosts = FakeHosts(github_main=NEW)
    d = await deploy.deploy_state(hosts, "pi-hub", NEW)
    assert any("install.sh ships local main" in b for b in d["install_sh"]["blockers"])
    assert not any("install.sh" in w for w in d["warnings"])


async def test_pi_hub_unparsable_status_is_unknown_never_clean():
    d = await deploy.deploy_state(FakeHosts(dirty="?\0"), "pi-hub")
    assert d["checkout"]["state"] == "unknown" and d["local_checkout_clean"] is None
    assert not d["ready"] and not d["install_sh"]["ready"]


async def test_pi_hub_paths_are_reported_as_named():
    d = await deploy.deploy_state(FakeHosts(dirty="?? caf\u00e9 notes.txt\0 M a -> b.txt\0"), "pi-hub")
    assert d["checkout"]["untracked"] == ["caf\u00e9 notes.txt"]
    assert d["checkout"]["tracked_changes"] == ["a -> b.txt"]


async def test_pi_hub_install_sh_blocks_when_it_would_ship_a_different_commit():
    hosts = FakeHosts(github_main=NEW)
    d = await deploy.deploy_state(hosts, "pi-hub", NEW)
    assert d["ready"]
    assert not d["install_sh"]["ready"]
    assert any("install.sh ships local main" in b for b in d["install_sh"]["blockers"])


# --- 2 Dec 2026: GitHub main held merged PRs that weren't live, and deploy_state said only "already live" ----------

GH_AHEAD = "Merge pull request #430 from azmusgb/fix-x\nStaged check: fail on any untracked file (#431)\nfix: a typo\n"


def _github_ahead(**kw):
    """Local main and the running release are LIVE; GitHub main is NEW, two merged PRs ahead."""
    return FakeHosts(github_main=NEW, **kw)


async def test_pi_hub_in_step_has_no_merged_not_live():
    d = await deploy.deploy_state(FakeHosts(), "pi-hub")
    assert d["merged_not_live"] is None
    assert not any("isn't live" in w or "is behind GitHub main" in w for w in d["warnings"])


async def test_pi_hub_github_ahead_of_live_counts_commits_and_prs():
    hosts = _github_ahead()
    hosts.logs[f"{LIVE}..{NEW}"] = GH_AHEAD
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert f"GitHub main ({NEW[:10]}) has merged work that isn't live (live {LIVE[:10]}): 3 commits, PRs #430, #431" in d["warnings"]
    assert d["merged_not_live"] == {"state": "behind", "reason": None, "github_main": NEW, "live": LIVE, "commits": 3, "prs": [430, 431]}
    assert f"local main ({LIVE[:10]}) is behind GitHub main ({NEW[:10]}); fetch before releasing" in d["warnings"]
    assert d["ready"]  # information, not a reason to refuse a deploy


async def test_pi_hub_github_ahead_but_not_in_the_checkout_says_fetch():
    hosts = _github_ahead()
    hosts.unknown.add(NEW)
    del hosts.refs[NEW]
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert d["merged_not_live"] == {"state": "behind", "reason": "github_main_not_local", "github_main": NEW, "live": LIVE, "commits": None, "prs": None}
    assert any(w.startswith(f"GitHub main ({NEW[:10]}) has merged work that isn't live (live {LIVE[:10]})")
               and "count is unknown" in w and "fetch" in w for w in d["warnings"])
    assert any("is behind GitHub main" in w for w in d["warnings"])


async def test_pi_hub_running_release_not_in_the_checkout_is_unknown_not_behind():
    hosts = _github_ahead()
    hosts.unknown.add(LIVE)
    for ref in (LIVE, LIVE[:10]):
        del hosts.refs[ref]
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert d["merged_not_live"]["state"] == "unknown" and d["merged_not_live"]["reason"] == "release_not_local"
    assert any(w.startswith(f"can't tell whether GitHub main ({NEW[:10]}) is live") and "lacks the running release" in w
               for w in d["warnings"])


async def test_pi_hub_unreadable_github_main_is_unknown_never_in_step():
    async def run(argv, timeout=30):
        if argv[3:5] == ["ls-remote", "origin"]:
            return shell.Run(128, "", "fatal: unable to access")
        return await hosts(argv, timeout)
    hosts = FakeHosts()
    d = await deploy.deploy_state(run, "pi-hub")
    assert d["merged_not_live"] == {"state": "unknown", "reason": "unread", "github_main": None, "live": LIVE, "commits": None, "prs": None}
    assert not d["ok"] and not d["ready"] and any("GitHub main" in e["source"] for e in d["errors"])


async def test_pi_hub_unreadable_live_is_unknown_never_in_step():
    d = await deploy.deploy_state(FakeHosts(pi_ssh=shell.Run(255, "", "timed out")), "pi-hub")
    assert d["merged_not_live"]["state"] == "unknown" and d["merged_not_live"]["reason"] == "unread"
    assert d["merged_not_live"]["live"] is None


async def test_pi_hub_intended_that_ships_github_main_doesnt_repeat_it_as_a_warning():
    hosts = _github_ahead()
    hosts.refs["main"] = NEW
    hosts.logs[f"{LIVE}..{NEW}"] = GH_AHEAD
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert d["merged_not_live"]["commits"] == 3 and d["warnings"] == []


async def test_localai_reports_merged_not_live_in_the_same_shape():
    assert (await deploy.deploy_state(FakeHosts(), "localai"))["merged_not_live"] is None
    hosts = FakeHosts(gh_main=NEW)
    hosts.logs[f"{LIVE}..{NEW}"] = "Merge pull request #12 from azmusgb/x\n"
    d = await deploy.deploy_state(hosts, "localai")
    assert d["merged_not_live"] == {"state": "behind", "reason": None, "github_main": NEW, "live": LIVE, "commits": 1, "prs": [12]}


# --- QA of 2 Dec 2026: a release name is only a commit range end once it is a SHA ---------------------------------

async def test_pi_hub_hostile_live_name_never_reaches_git_log_as_an_option():
    hosts = _github_ahead(live="--output=pwned")
    d = await deploy.deploy_state(hosts, "pi-hub")
    logs = [argv for argv in hosts.calls if argv[0] == "git" and argv[3] == "log"]
    assert logs == []
    assert not any(a.startswith("-") and "pwned" in a for argv in hosts.calls for a in argv[3:])
    assert d["live"]["sha"] is None and not d["ready"]
    assert any(e["error"] == "not_a_commit" and "readlink" in e["source"] for e in d["errors"])
    assert d["merged_not_live"]["state"] == "unknown"


@pytest.mark.parametrize("github_main,live", [(NEW, "--output=pwned"), ("--output=pwned", LIVE), (NEW, "HEAD")])
async def test_merged_not_live_puts_only_shas_in_a_git_range(github_main, live):
    hosts = FakeHosts()
    m = await deploy._merged_not_live(hosts, "/repo", github_main, live)
    assert hosts.calls == []
    assert m["state"] == "unknown" and m["reason"] == "not_a_commit"
    assert deploy._merged_not_live_warning(m).endswith("one of them is not a commit SHA")


async def test_pi_hub_log_failure_with_both_commits_local_says_log_failed():
    hosts = _github_ahead()  # both commits resolve; no log entry, so `git log` fails
    d = await deploy.deploy_state(hosts, "pi-hub")
    assert d["merged_not_live"]["state"] == "unknown" and d["merged_not_live"]["reason"] == "log_failed"
    assert any("git log couldn't compare" in w for w in d["warnings"])
    assert not any("lacks the running release" in w for w in d["warnings"])


async def test_git_log_range_is_after_end_of_options():
    hosts = _github_ahead()
    hosts.logs[f"{LIVE}..{NEW}"] = GH_AHEAD
    await deploy.deploy_state(hosts, "pi-hub")
    log = next(argv for argv in hosts.calls if argv[0] == "git" and argv[3] == "log")
    assert log[3:] == ["log", "--format=%s", "--end-of-options", f"{LIVE}..{NEW}"]
