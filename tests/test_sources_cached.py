"""PT-06: sources.cached and a read that failed. The failure is None (its own state). A caller that passes `retry`
is asked again after that long instead of the source's whole ttl, and one that passes `keep` never has its last good
answer wiped. Without `retry` a failure stands for the ttl, as it always did: a slow loader (apt, ipptool) or a source
that is often away (the PC asleep) must not be asked more often because it failed."""
import os

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import app as hub_app  # noqa: E402
from hub import auth, outside, plex, sources, system  # noqa: E402


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(sources, "_cache", {})
    monkeypatch.setattr(sources, "_kept", {})
    monkeypatch.setattr(sources, "_stale", set())
    at = [1_800_000_000.0]
    monkeypatch.setattr(sources.time, "time", lambda: at[0])
    return at


def reads(*answers):
    """A source that gives each answer in turn; an exception is raised. `asked` counts the reads."""
    asked = []

    def fn():
        asked.append(1)
        a = answers[len(asked) - 1]
        if isinstance(a, Exception):
            raise a
        return a
    fn.asked = asked
    return fn


@pytest.mark.parametrize("failure", [OSError("down"), None], ids=["raised", "answered None"])
def test_with_retry_a_failed_read_is_asked_again_then_not_after_the_whole_ttl(failure, clock):
    fn = reads(failure, ["dentist"])
    assert sources.cached("k", 900, fn, retry=90) is None
    clock[0] += 5
    assert sources.cached("k", 900, fn, retry=90) is None and len(fn.asked) == 1, "not hammered either"
    clock[0] += 90
    assert sources.cached("k", 900, fn, retry=90) == ["dentist"], "the good answer shows as soon as the source is back"


@pytest.mark.parametrize("failure", [OSError("down"), None], ids=["raised", "answered None"])
def test_without_retry_a_failed_read_stands_for_the_whole_ttl(failure, clock):
    fn = reads(failure, ["dentist"])
    assert sources.cached("k", 900, fn) is None
    clock[0] += 899
    assert sources.cached("k", 900, fn) is None and len(fn.asked) == 1
    clock[0] += 2
    assert sources.cached("k", 900, fn) == ["dentist"]


def test_a_failing_apt_is_not_run_again_inside_its_half_hour(clock, monkeypatch):
    """`apt list` can take 90 s: a failure must not turn one run every 30 minutes into one every 2."""
    runs = reads(RuntimeError("apt list exited 100"), RuntimeError("apt list exited 100"))
    monkeypatch.setattr(system, "_updates", runs)
    assert system.updates() is None
    for _ in range(8):
        clock[0] += 200
        assert system.updates() is None
    assert len(runs.asked) == 1
    clock[0] += 201
    system.updates()
    assert len(runs.asked) == 2


@pytest.mark.parametrize("loader,seconds", [(lambda: outside.calendar(), 300), (lambda: outside.weather(), 300)],
                         ids=["calendar", "weather"])
def test_the_slow_outside_reads_wait_five_minutes_between_failed_tries(loader, seconds, clock, monkeypatch, tmp_path):
    monkeypatch.setenv("HUB_DB", str(tmp_path / "hub.db"))
    fn = reads(OSError("timed out"), OSError("timed out"))
    monkeypatch.setattr(outside, "_calendar", fn)
    monkeypatch.setattr(outside, "_weather", fn)
    loader()
    clock[0] += seconds - 1
    loader()
    assert len(fn.asked) == 1
    clock[0] += 2
    loader()
    assert len(fn.asked) == 2


def test_a_good_read_is_held_for_its_ttl(clock):
    fn = reads(["dentist"], ["never asked"])
    assert sources.cached("k", 900, fn) == ["dentist"]
    clock[0] += 899
    assert sources.cached("k", 900, fn) == ["dentist"] and len(fn.asked) == 1


def test_without_keep_a_failed_read_after_a_good_one_is_none_not_the_old_answer(clock):
    """Pi status, the printer and the rest: an old reading must never pass for the state now."""
    fn = reads({"state": "RUNNING"}, OSError("down"))
    assert sources.cached("k", 10, fn) == {"state": "RUNNING"}
    clock[0] += 11
    assert sources.cached("k", 10, fn) is None
    assert not sources.stale("k")


def test_with_keep_a_failed_read_serves_the_last_good_answer_marked_stale(clock):
    fn = reads(["dentist"], OSError("down"), OSError("down"), ["dentist", "school"])
    assert sources.cached("k", 900, fn, keep=3600, retry=90) == ["dentist"] and not sources.stale("k")
    clock[0] += 901
    assert sources.cached("k", 900, fn, keep=3600, retry=90) == ["dentist"], "the last good answer, not None"
    assert sources.stale("k")
    clock[0] += 91
    assert sources.cached("k", 900, fn, keep=3600, retry=90) == ["dentist"] and len(fn.asked) == 3, "asked again soon"
    clock[0] += 91
    assert sources.cached("k", 900, fn, keep=3600, retry=90) == ["dentist", "school"]
    assert not sources.stale("k")


def test_a_kept_answer_is_not_served_past_keep(clock):
    fn = reads(["dentist"], OSError("down"))
    sources.cached("k", 900, fn, keep=3600)
    clock[0] += 3601
    assert sources.cached("k", 900, fn, keep=3600) is None
    assert not sources.stale("k")


def test_an_answer_of_none_drops_the_kept_one(clock):
    """A calendar that was removed answers None without failing: its old events must not come back."""
    fn = reads(["dentist"], None, OSError("down"))
    sources.cached("k", 900, fn, keep=3600)
    clock[0] += 901
    assert sources.cached("k", 900, fn, keep=3600) is None
    clock[0] += 901
    assert sources.cached("k", 900, fn, keep=3600) is None


def test_forget_drops_the_cached_and_the_kept_answer(clock):
    fn = reads(["old calendar"], OSError("down"))
    sources.cached("k", 900, fn, keep=3600)
    sources.forget("k")
    assert sources.cached("k", 900, fn, keep=3600) is None


def test_the_calendar_keeps_its_events_through_a_failed_read_and_says_they_are_stale(clock, monkeypatch, tmp_path):
    monkeypatch.setenv("HUB_DB", str(tmp_path / "hub.db"))
    auth.put("calendar_url", "https://example.invalid/cal.ics")
    answers = reads([{"title": "Dentist", "start": 1, "all_day": False, "where": ""}], OSError("down"))
    monkeypatch.setattr(outside, "_calendar", answers)
    monkeypatch.setattr(outside, "weather", lambda: None)
    c = TestClient(hub_app.app)
    first = c.get("/api/outside").json()
    assert [e["title"] for e in first["calendar"]] == ["Dentist"] and first["calendar_stale"] is False
    clock[0] += 901
    second = c.get("/api/outside").json()
    assert [e["title"] for e in second["calendar"]] == ["Dentist"], "not null for the next 15 minutes"
    assert second["calendar_stale"] is True


def test_plex_sections_and_the_server_id_survive_a_failed_read(clock, monkeypatch):
    monkeypatch.setattr(plex, "_sections", reads([{"key": "1", "title": "Movies", "type": "movie"}], OSError("down")))
    ids = reads({"MediaContainer": {"machineIdentifier": "abc"}}, OSError("down"))
    monkeypatch.setattr(plex, "_json", lambda path, params=None: ids())
    assert plex.movie_sections()[0]["title"] == "Movies" and plex.machine_id() == "abc"
    clock[0] += 3601
    assert plex.movie_sections()[0]["title"] == "Movies", "the tabs stay"
    assert plex.machine_id() == "abc", "deep links keep working"
