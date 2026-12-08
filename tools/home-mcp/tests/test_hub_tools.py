"""Each tool through a real MCP client, against a mocked hub: success, trimming, validation and failures."""
import json
import time

import httpx
import pytest
from mcp import Client

from home_mcp import hub
from home_mcp.server import build_server

NOW = time.time()

FIXTURES = {
    "/api/now": {
        "summary": "2 small things to check",
        "issues": [{"tone": "warn", "what": "Raspberry Pi", "say": "Pi 64 °C.", "href": "/pi"}],
        "printer": {"state": "printing", "headline": "Printing TILE, 40%", "left": "1 h", "stale": False,
                    "nozzle_temp": 220.0},
        "network": {"status": "ok", "orbi_ms": 3.1},
        "movies": {"big": "ignored"},
    },
    "/api/needs": {"count": 1, "items": [{"id": "n1", "source": "lab", "tone": "warn", "title": "Dry filament",
                                          "detail": "AMS humid", "link": "/lab", "as_of": "2026-10-31T10:00"}]},
    "/api/records": {"as_of": NOW, "events": [], "records": [
        {"id": "printer", "state": "printing", "severity": "ok", "source": "bambuddy", "stale": False,
         "as_of": NOW - 5, "headline": "Printing", "detail": {"big": "x"},
         "disagree": "pi-status reports No status; Bambuddy reports printing"},
        {"id": "plex", "state": "idle", "severity": "ok", "source": "pi_status", "stale": True, "as_of": NOW - 900,
         "headline": "Idle", "disagree": ""},
        {"id": "hub", "state": "disagreement", "severity": "attention", "source": "hub", "stale": False,
         "as_of": NOW, "disagree": "", "detail": {"disagree_since": {"printer": NOW - 3000}}},
        {"id": "release:pi-hub", "state": "live", "severity": "ok", "source": "pi-hub-release", "stale": False,
         "as_of": NOW, "headline": "aaaaaaa is live", "disagree": "",
         "detail": {"target": "pi-hub", "label": "Pi Hub", "commit": "a" * 40, "mechanism": "pi-hub-release",
                    "deployed_at": NOW - 60, "last": {"commit": "a" * 40, "result": "deployed", "at": NOW - 60,
                                                      "message": "Tests passed."},
                    "verified": {"commit": "a" * 10, "at": NOW - 5, "by": "pi-hub current release"}}},
        {"id": "release:netmon", "state": "unknown", "severity": "info", "source": "release", "stale": False,
         "as_of": NOW, "headline": "Not publishing yet", "disagree": "",
         "detail": {"target": "netmon", "label": "netmon", "commit": None}},
    ]},
    "/api/workshop": {
        "printer": {"state": "printing", "headline": "Printing TILE", "progress": 40, "job_name": "TILE",
                    "temperatures": {"huge": "dict"}, "actions": ["pause"]},
        "prints": [{"id": i, "name": f"P{i}", "word": "Finished", "started": NOW - 7200, "ended": NOW - 3600,
                    "seconds": 3600, "error": None, "grams": None} for i in range(8)],
        "week": {"finished": 3, "hours": 9.5},
        "display": {"state": "online", "firmware": "1.2"},
        "spools": [{"id": 1, "material": "PLA", "colour": "Red", "brand": None, "grams_left": 40, "low": True},
                   {"id": 2, "material": "ABS", "colour": "Blue", "brand": None, "grams_left": 900, "low": False}],
    },
    "/api/pi": {
        "health": {"temp": 63.3, "power": "ok", "uptime_h": 12.0},
        "live": {"cpu_series": [1] * 500, "mem_free_gb": 2.1, "mem_total_gb": 8.0},
        "services": [{"unit": "pi-hub", "name": "Pi Hub", "what": "x", "state": "active"},
                     {"unit": "homebridge", "name": "Homebridge", "what": "x", "state": "failed"}],
        "storage": [{"name": "SD card", "mounted": True, "total_gb": 30.8, "free_gb": 12.8, "used_pct": 59}],
        "updates": [],
        "history": [{"ts": 1}] * 300,
        "selfcheck": {"ts": NOW, "passed": False, "total": 3, "failed": 1,
                      "checks": [{"name": "Page /", "ok": True, "detail": "95 ms"},
                                 {"name": "Plex", "ok": False, "detail": "timeout"}]},
        "outages": [{"what": "Homebridge", "start": NOW - 600, "end": None},
                    {"what": "Plex", "start": NOW - 9000, "end": NOW - 8000},
                    # over, at a time the hub didn't see (Pi Hub's "ongoing": False): not open
                    {"what": "Movies drive", "start": NOW - 20000, "end": None, "ongoing": False}],
    },
    "/api/system/backups": {"repos": [{"name": "hub", "last": NOW - 3600, "hours": 1}], "available": True},
    "/api/freshness": {"as_of": NOW, "readings": [
        {"key": "printer", "label": "X2D", "state": "current", "checked_at": NOW - 10, "max_age": 90,
         "reading": "Printing"},
        {"key": "plex", "label": "Plex", "state": "current", "checked_at": NOW - 4000, "max_age": 300,
         "reading": "Idle"},
        {"key": "cam", "label": "Camera", "state": "error", "checked_at": NOW - 5, "max_age": 60, "reading": "?"},
    ]},
    "/api/alerts": {"alerts": [
        {"ts": NOW - 60, "title": "Display offline", "body": "b", "tag": "warning"},
        {"ts": NOW - 7200, "title": "Print done", "body": "b", "tag": "info"},
        {"ts": NOW - 30, "title": "Newest", "body": "b", "tag": "warning"},
    ]},
}


def factory(handler):
    return lambda: hub.make_client(httpx.MockTransport(handler))


def serve(fixtures=FIXTURES, status=None):
    def handler(request):
        path = request.url.path
        if status and path in status:
            return httpx.Response(status[path], json={"detail": "nope"})
        if path not in fixtures:
            return httpx.Response(404)
        body = fixtures[path]
        return httpx.Response(200, text=body) if isinstance(body, str) else httpx.Response(200, json=body)
    return factory(handler)


async def call(server, tool, args=None):
    async with Client(server) as client:
        result = await client.call_tool(tool, args or {})
    return result


async def data(server, tool, args=None):
    result = await call(server, tool, args)
    assert not result.is_error, result.content
    return result.structured_content


async def test_lists_read_only_tools():
    async with Client(build_server(serve())) as client:
        tools = (await client.list_tools()).tools
    assert sorted(t.name for t in tools) == sorted(
        ["hub_now", "printer_status", "pi_health", "source_freshness", "recent_alerts", "releases", "deploy_state", "service_logs", "decisions"])
    assert all(t.annotations.read_only_hint for t in tools)


async def test_hub_now_combines_now_and_needs_and_trims():
    d = await data(build_server(serve()), "hub_now")
    assert d["ok"] is True and d["summary"] == "2 small things to check"
    assert d["issues"] == [{"tone": "warn", "what": "Raspberry Pi", "say": "Pi 64 °C."}]
    assert d["printer"] == {"state": "printing", "headline": "Printing TILE, 40%", "left": "1 h", "stale": False}
    assert d["network"] == "ok"
    assert d["needs"][0]["title"] == "Dry filament" and "link" not in d["needs"][0]
    assert "movies" not in json.dumps(d) and "detail" not in json.dumps(d["records"])


async def test_hub_now_keeps_staleness_and_disagreements_explicit():
    d = await data(build_server(serve()), "hub_now")
    by_id = {r["id"]: r for r in d["records"]}
    assert by_id["plex"]["stale"] is True and by_id["printer"]["stale"] is False
    assert by_id["plex"]["source"] == "pi_status" and by_id["plex"]["as_of"].startswith("20")
    [dis] = d["disagreements"]
    assert dis["id"] == "printer" and dis["source"] == "bambuddy"
    assert dis["disagree"] == "pi-status reports No status; Bambuddy reports printing"
    assert dis["since"] < dis["as_of"]


async def test_hub_now_partial_failure_keeps_what_worked():
    d = await data(build_server(serve(status={"/api/needs": 500})), "hub_now")
    assert d["ok"] is False and d["summary"] == "2 small things to check" and d["needs"] == []
    assert d["records"]
    assert d["errors"] == [{"source": "pi-hub /api/needs", "error": "http", "detail": "HTTP 500"}]


async def test_printer_status_limits_prints_and_lists_low_spools():
    d = await data(build_server(serve()), "printer_status", {"recent": 3})
    assert len(d["recent_prints"]) == 3 and d["recent_prints"][0]["started"].startswith("20")
    assert "temperatures" not in d["printer"] and d["printer"]["progress"] == 40
    assert d["low_spools"] == [{"id": 1, "material": "PLA", "colour": "Red", "brand": None, "grams_left": 40}]
    assert d["week"] == {"finished": 3, "hours": 9.5}


@pytest.mark.parametrize("recent", [-1, 21])
async def test_printer_status_rejects_out_of_range(recent):
    result = await call(build_server(serve()), "printer_status", {"recent": recent})
    assert result.is_error


async def test_pi_health_drops_series_and_flags_failures():
    d = await data(build_server(serve()), "pi_health")
    text = json.dumps(d)
    assert "cpu_series" not in text and "history" not in text
    assert d["memory"] == {"mem_free_gb": 2.1, "mem_total_gb": 8.0}
    assert {"unit": "homebridge", "name": "Homebridge", "state": "failed"} in d["services"]
    assert d["selfcheck"]["failing"] == [{"name": "Plex", "detail": "timeout"}]
    assert [o["what"] for o in d["open_outages"]] == ["Homebridge"]
    assert d["backups"][0]["hours_ago"] == 1


async def test_source_freshness_marks_stale_and_filters():
    d = await data(build_server(serve()), "source_freshness")
    by_key = {r["key"]: r for r in d["readings"]}
    assert by_key["printer"]["stale"] is False and by_key["plex"]["stale"] is True
    assert by_key["plex"]["age_seconds"] == 4000
    problems = await data(build_server(serve()), "source_freshness", {"only_problems": True})
    assert sorted(r["key"] for r in problems["readings"]) == ["cam", "plex"]


async def test_source_freshness_unknown_age_is_unknown_not_fresh():
    # A reading the hub couldn't time (no checked_at) or with no allowed age is unknown: never "stale": False.
    fixtures = {**FIXTURES, "/api/freshness": {"as_of": NOW, "readings": [
        {"key": "netmon", "label": "Network", "state": "current", "checked_at": None, "max_age": 120, "reading": "OK"},
        {"key": "weather", "label": "Weather", "state": "current", "checked_at": NOW - 10, "max_age": None, "reading": "Clear"},
        {"key": "calendar", "label": "Calendar", "state": "not_configured", "checked_at": None, "max_age": None, "reading": None},
    ]}}
    d = await data(build_server(serve(fixtures)), "source_freshness")
    by_key = {r["key"]: r for r in d["readings"]}
    assert by_key["netmon"]["stale"] is None and by_key["weather"]["stale"] is None
    problems = await data(build_server(serve(fixtures)), "source_freshness", {"only_problems": True})
    assert sorted(r["key"] for r in problems["readings"]) == ["netmon", "weather"]


async def test_pi_health_unreadable_backups_are_unknown_not_none():
    # The hub answered but couldn't read the backup ages: unknown, never an empty list that reads as "no backups".
    fixtures = {**FIXTURES, "/api/system/backups": {"repos": [], "available": False}}
    d = await data(build_server(serve(fixtures)), "pi_health")
    assert d["backups"] is None
    assert {"source": "pi-hub /api/system/backups", "error": "unavailable", "detail": "the hub could not read the backup ages"} in d["errors"]


async def test_pi_health_carries_the_hubs_backup_verdict():
    # The hub's backups record (state ok/behind/unknown, as hub/things/network.py builds it) rides along, so no caller
    # judges raw hours. /api/freshness can't serve: its rows only say whether a record is current, never "behind".
    behind = {"id": "backups", "state": "behind", "severity": "attention", "source": "pi_status", "stale": False,
              "as_of": NOW - 30, "headline": "The Mac hasn't backed up for 3 days", "detail": {"machines": []}}
    fixtures = {**FIXTURES, "/api/records": {**FIXTURES["/api/records"], "records": [*FIXTURES["/api/records"]["records"], behind]}}
    d = await data(build_server(serve(fixtures)), "pi_health")
    assert d["backups_verdict"] == {"state": "behind", "headline": "The Mac hasn't backed up for 3 days", "stale": False}
    # No backups record: unknown, not fine.
    assert (await data(build_server(serve()), "pi_health"))["backups_verdict"] is None


def _with_backups_record(**rec):
    base = {"id": "backups", "severity": "ok", "source": "pi_status", "stale": False, "as_of": NOW - 30, "headline": "h"}
    return {**FIXTURES, "/api/records": {**FIXTURES["/api/records"], "records": [*FIXTURES["/api/records"]["records"], {**base, **rec}]}}


# Availability, freshness and health stay separate: the hub's record state is passed through as the hub set it
# (home-mcp never classifies backups itself), and its staleness rides beside it, never folded into it.
@pytest.mark.parametrize("state,stale", [("ok", True), ("behind", True), ("behind", False), ("unknown", False), ("someday-new", False)])
async def test_pi_health_backup_verdict_keeps_state_and_staleness_apart(state, stale):
    d = await data(build_server(serve(_with_backups_record(state=state, stale=stale, headline="x"))), "pi_health")
    assert d["backups_verdict"] == {"state": state, "headline": "x", "stale": stale}


@pytest.mark.parametrize("records", [{"status": 500}, {"body": {"records": "nope"}}, {"body": ["not", "an", "object"]}])
async def test_pi_health_failed_or_malformed_records_leave_the_verdict_unknown(records):
    if "status" in records:
        server = build_server(serve(status={"/api/records": records["status"]}))
    else:
        server = build_server(serve({**FIXTURES, "/api/records": records["body"]}))
    d = await data(server, "pi_health")
    assert d["backups_verdict"] is None and d["ok"] is False
    assert any(e["source"] == "pi-hub /api/records" for e in d["errors"])
    assert d["backups"][0]["hours_ago"] == 1  # the ages themselves still came through


async def test_pi_health_valid_empty_backup_inventory_is_an_empty_list():
    # The hub read the ages and there are none: a real empty list, no error. Only unknown is null.
    d = await data(build_server(serve({**FIXTURES, "/api/system/backups": {"repos": [], "available": True}})), "pi_health")
    assert d["backups"] == [] and d["ok"] is True and "errors" not in d


@pytest.mark.parametrize("answer", [{"status": 502}, {"body": {"repos": []}}, {"body": {"available": True}}])
async def test_pi_health_failed_or_malformed_backups_are_unknown(answer):
    if "status" in answer:
        server = build_server(serve(status={"/api/system/backups": answer["status"]}))
    else:
        server = build_server(serve({**FIXTURES, "/api/system/backups": answer["body"]}))
    d = await data(server, "pi_health")
    assert d["backups"] is None and d["ok"] is False
    assert any(e["source"] == "pi-hub /api/system/backups" for e in d["errors"])


async def test_recent_alerts_sorts_filters_and_limits():
    d = await data(build_server(serve()), "recent_alerts", {"limit": 2})
    assert [a["title"] for a in d["alerts"]] == ["Newest", "Display offline"] and d["total"] == 3
    d = await data(build_server(serve()), "recent_alerts", {"since_hours": 1})
    assert d["total"] == 2
    d = await data(build_server(serve()), "recent_alerts", {"tag": "info"})
    assert [a["title"] for a in d["alerts"]] == ["Print done"]


@pytest.mark.parametrize("args", [{"limit": 0}, {"limit": 101}, {"since_hours": 0}])
async def test_recent_alerts_rejects_bad_arguments(args):
    assert (await call(build_server(serve()), "recent_alerts", args)).is_error


async def test_unreachable_hub_is_a_structured_failure():
    def handler(request):
        raise httpx.ConnectError("connection refused", request=request)
    d = await data(build_server(factory(handler)), "pi_health")
    assert d["ok"] is False and d["services"] == [] and d["health"] is None
    assert {e["error"] for e in d["errors"]} == {"unreachable"}
    assert len(d["errors"]) == 3  # /api/pi, /api/system/backups, /api/records (backups verdict)


async def test_timeout_and_bad_json_are_named():
    def handler(request):
        if request.url.path == "/api/now":
            raise httpx.ReadTimeout("slow", request=request)
        return httpx.Response(200, text="<html>not json</html>")
    d = await data(build_server(factory(handler)), "hub_now")
    errors = {e["source"]: e for e in d["errors"]}
    assert errors["pi-hub /api/now"]["detail"] == "timed out"
    assert errors["pi-hub /api/needs"]["error"] == "bad_json"


async def test_unexpected_shapes_do_not_crash():
    weird = {p: [] for p in FIXTURES} | {"/api/pi": {"live": None, "selfcheck": "x", "services": "nope"}}
    for tool in ("hub_now", "printer_status", "pi_health", "source_freshness", "recent_alerts"):
        d = await data(build_server(serve(weird)), tool)
        assert d["source"].startswith("pi-hub")


def test_iso_handles_bad_values():
    assert hub.iso(None) is None and hub.iso("x") is None and hub.iso(True) is None
    assert hub.iso(0).startswith("19")


def test_make_client_uses_env(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME_MCP_HUB_URL", "https://example.test/")
    monkeypatch.setenv("HOME_MCP_TIMEOUT", "not-a-number")
    monkeypatch.setenv("HOME_MCP_HUB_CA", str(tmp_path / "missing.crt"))
    client = hub.make_client()
    assert str(client.base_url) == "https://example.test" and client.timeout.read == 10.0


def test_make_client_defaults_to_the_hub_real_name(monkeypatch):
    for name in ("HOME_MCP_HUB_URL", "HOME_MCP_HUB_CA", "HOME_MCP_TIMEOUT"):
        monkeypatch.delenv(name, raising=False)
    assert str(hub.make_client().base_url) == "https://hub.rahe-home.duckdns.org"


async def test_a_moved_hub_is_named_not_bad_json():
    def handler(request):
        return httpx.Response(308, headers={"location": f"https://new.example{request.url.path}"})
    d = await data(build_server(factory(handler)), "hub_now")
    errors = {e["source"]: e for e in d["errors"]}
    assert errors["pi-hub /api/now"] == {"source": "pi-hub /api/now", "error": "http",
                                         "detail": "HTTP 308 to https://new.example/api/now"}


# --- Review of 31 Oct 2026: a malformed answer is an error, never "nothing needs attention" --------------------

async def test_hub_now_arrays_where_objects_belong_are_schema_errors():
    bad = {**FIXTURES, "/api/now": [], "/api/needs": [], "/api/records": []}
    d = await data(build_server(serve(fixtures=bad)), "hub_now")
    assert d["ok"] is False
    assert sorted(e["source"] for e in d["errors"] if e["error"] == "bad_shape") == [
        "pi-hub /api/needs", "pi-hub /api/now", "pi-hub /api/records"]


async def test_hub_now_keeps_good_sources_beside_a_schema_error():
    bad = {**FIXTURES, "/api/needs": {"items": "not a list"}}
    d = await data(build_server(serve(fixtures=bad)), "hub_now")
    assert d["ok"] is False and d["summary"] == "2 small things to check" and d["records"]
    assert [e["source"] for e in d["errors"]] == ["pi-hub /api/needs"]


@pytest.mark.parametrize("tool,path", [("printer_status", "/api/workshop"), ("pi_health", "/api/pi"),
                                       ("source_freshness", "/api/freshness"), ("recent_alerts", "/api/alerts")])
async def test_every_tool_reports_a_wrong_shape(tool, path):
    d = await data(build_server(serve(fixtures={**FIXTURES, path: ["unexpected"]})), tool)
    assert d["ok"] is False and any(e["source"] == f"pi-hub {path}" and e["error"] == "bad_shape" for e in d["errors"])


async def test_releases_lists_every_release_record_trimmed():
    d = await data(build_server(serve()), "releases")
    assert d["ok"] is True and [r["target"] for r in d["releases"]] == ["pi-hub", "netmon"]
    pi = d["releases"][0]
    assert (pi["state"], pi["commit"], pi["mechanism"], pi["dirty"]) == ("live", "a" * 40, "pi-hub-release", False)
    assert pi["last"]["result"] == "deployed" and pi["last"]["message"] == "Tests passed." and pi["last"]["at"]
    assert pi["verified"]["by"] == "pi-hub current release"
    assert d["releases"][1]["last"] is None and d["releases"][1]["state"] == "unknown"


async def test_releases_hub_down_is_an_error_not_an_empty_list():
    d = await data(build_server(serve(status={"/api/records": 502})), "releases")
    assert d["ok"] is False and d["releases"] == [] and d["errors"][0]["source"] == "pi-hub /api/records"


def _fixtures_with(commit):
    recs = [dict(r) for r in FIXTURES["/api/records"]["records"]]
    for r in recs:
        if r["id"] == "release:pi-hub":
            r["detail"] = {**r["detail"], "commit": commit}
    return {**FIXTURES, "/api/records": {**FIXTURES["/api/records"], "records": recs}}


async def test_deploy_state_carries_the_record_and_labels_live_as_verification():
    from test_deploy_logs import FakeHosts, LIVE
    d = await data(build_server(serve(_fixtures_with(LIVE)), runner=FakeHosts()), "deploy_state", {"target": "pi-hub"})
    assert d["record"]["commit"] == LIVE and d["live_is"].startswith("verification")
    assert not [w for w in d["warnings"] if "release record" in w]


async def test_deploy_state_warns_when_the_record_and_the_target_disagree():
    from test_deploy_logs import FakeHosts
    d = await data(build_server(serve(_fixtures_with("b" * 40)), runner=FakeHosts()), "deploy_state", {"target": "pi-hub"})
    assert any(w.startswith("the release record says bbbbbbbbbb, but the target runs") for w in d["warnings"])
    assert d["ready"] is True, "a disagreement is a warning; the preflight's own blockers decide readiness"


async def test_deploy_state_without_a_record_or_the_hub_says_so():
    from test_deploy_logs import FakeHosts
    d = await data(build_server(serve(), runner=FakeHosts()), "deploy_state", {"target": "localai"})
    assert d["record"] is None and "Pi Hub has no release:localai record" in d["warnings"]
    d = await data(build_server(serve(status={"/api/records": 503}), runner=FakeHosts()), "deploy_state", {"target": "localai"})
    assert d["record"] is None and any("couldn't read Pi Hub's release:localai record" in w for w in d["warnings"])


# A failed Pi release's evidence (deploy/pi-hub-release writes it; Pi Hub reads it into last.evidence). Evidence that
# can't be read is "unknown" with its reason; failing tests are names or null with a reason, never an empty list.
READ = {"state": "read", "file": "pi-hub-bbbbbbbbbb-1.json", "sha256": "f" * 64, "sha": "b" * 40, "stage": "tests",
        "exit_code": 1, "failing_tests": ["tests/test_a.py::test_one"], "failing_tests_total": 1,
        "log_tail": "FAILED tests/test_a.py::test_one", "rollback": {"attempted": False, "ok": None},
        "timings": {"python_s": 400}}


def _failed_release(evidence, mechanism="pi-hub-release", result="failed"):
    last = {"commit": "b" * 40, "result": result, "at": NOW - 30, "message": "Tests failed; nothing changed."}
    if evidence is not ...:
        last["evidence"] = evidence
    rec = {"id": "release:pi-hub", "state": "live", "severity": "attention", "source": mechanism, "stale": False,
           "as_of": NOW, "headline": "Pi Hub deploy failed: aaaaaaa is still running", "disagree": "",
           "detail": {"target": "pi-hub", "commit": "a" * 40, "mechanism": mechanism, "last": last}}
    return serve({**FIXTURES, "/api/records": {"as_of": NOW, "events": [], "records": [rec]}})


async def _evidence(evidence, **kw):
    d = await data(build_server(_failed_release(evidence, **kw)), "releases")
    assert d["ok"] is True
    return d["releases"][0]["last"]["evidence"]


async def test_releases_carries_the_failure_evidence():
    ev = await _evidence(READ)
    assert (ev["state"], ev["stage"], ev["exit_code"], ev["failing_tests"]) == ("read", "tests", 1, ["tests/test_a.py::test_one"])
    assert ev["log_tail"].startswith("FAILED") and ev["file"] == READ["file"] and ev["rollback"]["attempted"] is False


async def test_failing_tests_not_known_stay_null_with_their_reason():
    ev = await _evidence({**READ, "failing_tests": None, "failing_tests_total": None,
                          "failing_tests_reason": "the log names no failing test (exit 1)"})
    assert ev["state"] == "read" and ev["failing_tests"] is None and ev["failing_tests_reason"].startswith("the log")


async def test_evidence_pi_hub_could_not_read_is_unknown_with_its_reason():
    ev = await _evidence({"state": "unknown", "file": READ["file"], "sha256": READ["sha256"],
                          "reason": "the evidence file isn't valid JSON"})
    assert ev == {"state": "unknown", "reason": "the evidence file isn't valid JSON", "file": READ["file"]}


@pytest.mark.parametrize("evidence", [
    "not an object",
    {"state": "weird"},
    {**READ, "failing_tests": []},  # an empty list would read as "none failed"
    {**READ, "failing_tests": "tests/test_a.py::test_one"},
    {**READ, "failing_tests": None},  # null with no reason
    {"state": "unknown"},
])
async def test_a_malformed_evidence_record_is_unknown_never_empty(evidence):
    ev = await _evidence(evidence)
    assert ev["state"] == "unknown" and ev["reason"] and "failing_tests" not in ev


async def test_a_failed_pi_release_without_evidence_says_so():
    ev = await _evidence(...)
    assert ev["state"] == "missing" and ev["reason"]


async def test_a_deployed_release_or_another_mechanism_has_no_evidence():
    assert await _evidence(..., result="deployed") is None
    assert await _evidence(..., mechanism="safe-deploy") is None


LAB_MAIN = {"state": "unknown", "reason": "fetch_failed", "github_main": "b" * 40, "live": "a" * 40,
            "behind": {"commits": 3, "prs": [12, 13], "prs_more": 0}, "fetched_at": NOW - 900, "error": "timeout"}


def _fixtures_with_lab(main):
    lab = {"id": "release:print-lab", "state": "unknown", "severity": "info", "source": "lab-pull", "stale": False,
           "as_of": NOW, "headline": "aaaaaaa is running; whether it is GitHub main's latest isn't known",
           "disagree": "", "detail": {"target": "print-lab", "label": "Print lab", "commit": "a" * 40,
                                      "mechanism": "lab-pull", "deployed_at": NOW - 3600, "main": main}}
    recs = [*FIXTURES["/api/records"]["records"], lab]
    return {**FIXTURES, "/api/records": {**FIXTURES["/api/records"], "records": recs}}


async def test_releases_carry_where_a_checkout_stands_against_github_main():
    d = await data(build_server(serve(_fixtures_with_lab(LAB_MAIN))), "releases")
    lab = next(r for r in d["releases"] if r["target"] == "print-lab")
    assert lab["state"] == "unknown", "an unknown main is never reported as live"
    assert lab["main"] == {**LAB_MAIN, "fetched_at": hub.iso(NOW - 900)}
    assert "main" not in d["releases"][0], "a target that doesn't report main has none"


async def test_a_release_main_that_isnt_an_object_is_left_out():
    d = await data(build_server(serve(_fixtures_with_lab("behind"))), "releases")
    assert "main" not in next(r for r in d["releases"] if r["target"] == "print-lab")


async def test_releases_carry_the_named_times_and_drift_state():
    fx = _fixtures_with_lab(LAB_MAIN)
    lab = fx["/api/records"]["records"][-1]
    lab["detail"] = {**lab["detail"], "deployed_sha": "a" * 40, "observed_at": NOW - 60, "reported_at": NOW - 55,
                     "upstream_sha": "b" * 40, "upstream_checked_at": NOW - 900, "upstream_behind": 4,
                     "verified_at": None, "drift_state": "unknown", "drift_reason": "fetch_failed"}
    d = await data(build_server(serve(fx)), "releases")
    r = next(x for x in d["releases"] if x["target"] == "print-lab")
    assert {k: r[k] for k in ("deployed_sha", "deployed_at", "observed_at", "reported_at", "upstream_sha",
                              "upstream_checked_at", "upstream_behind", "verified_at", "drift_state",
                              "drift_reason")} == {
        "deployed_sha": "a" * 40, "deployed_at": hub.iso(NOW - 3600), "observed_at": hub.iso(NOW - 60),
        "reported_at": hub.iso(NOW - 55), "upstream_sha": "b" * 40, "upstream_checked_at": hub.iso(NOW - 900),
        "upstream_behind": 4, "verified_at": None, "drift_state": "unknown", "drift_reason": "fetch_failed"}
    assert r["commit"] == "a" * 40 and r["main"]["state"] == "unknown", "the old names stay"
    assert "drift_state" not in d["releases"][0], "a record from a hub without them reads as before"


@pytest.mark.parametrize("outages", [None, "nope"])
async def test_pi_health_unreadable_outages_are_unknown_not_none(outages):
    # The hub answered /api/pi but couldn't read its event log (outages: null): unknown, never "no open outages".
    fixtures = {**FIXTURES, "/api/pi": {**FIXTURES["/api/pi"], "outages": outages}}
    d = await data(build_server(serve(fixtures)), "pi_health")
    assert d["open_outages"] is None
    assert d["ok"] is False
    assert {"source": "pi-hub /api/pi", "error": "unavailable",
            "detail": "the hub could not read its event log, so outages are unknown"} in d["errors"]


async def test_pi_health_no_outages_is_an_empty_list_and_ok():
    d = await data(build_server(serve({**FIXTURES, "/api/pi": {**FIXTURES["/api/pi"], "outages": []}})), "pi_health")
    assert d["open_outages"] == [] and not any(e["source"] == "pi-hub /api/pi" for e in d.get("errors", []))
