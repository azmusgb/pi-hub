"""PT-05: a read that failed is not "none". Outages, the records' recent events and the morning digest each say when
their source couldn't be read, instead of an empty list, a zero or "Everything else is running."."""
import os
import sqlite3
import tempfile

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import app as hub_app  # noqa: E402
from hub import auth, bambuddy, db, digest, events, outside, records, sources, system  # noqa: E402

BASE = {"x2d_state": "Idle", "x2d_progress": 0, "drive_state": "Connected", "ai_state": "Ready",
        "display_state": "Online", "pi_temp": 50, "pi_power": "Good", "updates": 0, "movies": 151,
        "services": {"plex": True, "homebridge": True}}


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    os.environ["HUB_DB"] = os.path.join(tempfile.mkdtemp(), "hub.db")
    records._reset_memory()
    monkeypatch.setattr(events, "push", lambda *a, **k: "Sent.")
    events.ready()


def break_reads(monkeypatch, table):
    """Every read of `table` fails, as a locked or damaged database would; other reads go through."""
    real_rows, real_one = db.rows, db.one

    def guard(real):
        def read(sql, *a):
            if table in sql:
                raise sqlite3.OperationalError("database is locked")
            return real(sql, *a)
        return read
    monkeypatch.setattr(db, "rows", guard(real_rows))
    monkeypatch.setattr(db, "one", guard(real_one))


def test_outages_that_could_not_be_read_are_unknown_not_none(monkeypatch):
    assert system.outages() == [], "a hub with nothing in its log has had no outages"
    break_reads(monkeypatch, "FROM events")
    assert system.outages() is None


def test_outages_on_a_new_hub_with_no_event_log_yet_are_an_empty_list():
    os.environ["HUB_DB"] = os.path.join(tempfile.mkdtemp(), "hub.db")  # no events table yet
    assert system.outages() == []


def test_the_health_api_passes_unread_outages_on_as_null(monkeypatch):
    break_reads(monkeypatch, "FROM events")
    monkeypatch.setattr(sources, "pi_status", lambda: dict(BASE))
    for name in ("services", "updates", "storage", "network", "selfcheck"):
        monkeypatch.setattr(system, name, lambda *a, **k: [])
    monkeypatch.setattr(system, "history", lambda hours: [])
    body = TestClient(hub_app.app).get("/api/pi").json()
    assert body["outages"] is None


def test_recent_events_that_could_not_be_read_are_unknown_not_none(monkeypatch):
    assert records.recent_events() == []
    break_reads(monkeypatch, "FROM record_events")
    assert records.recent_events() is None
    body = TestClient(hub_app.app).get("/api/records").json()
    assert body["events"] is None and body["events_unread"] is True


def test_the_records_api_has_no_unread_marker_when_the_events_were_read():
    body = TestClient(hub_app.app).get("/api/records").json()
    assert body["events"] == [] and "events_unread" not in body


def quiet_house(monkeypatch):
    monkeypatch.setattr(sources, "pi_status", lambda: dict(BASE))
    monkeypatch.setattr(outside, "weather", lambda: None)
    monkeypatch.setattr(outside, "calendar", lambda: [])
    monkeypatch.setattr(bambuddy, "prints", lambda limit=50: [])
    monkeypatch.setattr(digest, "BACKUP_RECORD", "/nonexistent/last_backup.json")


def test_the_digest_says_all_is_running_only_when_everything_was_read(monkeypatch):
    quiet_house(monkeypatch)
    _, body = digest.build()
    assert "Everything else is running." in body and "Couldn't read" not in body


def test_the_digest_names_an_internet_log_it_could_not_read(monkeypatch):
    quiet_house(monkeypatch)
    break_reads(monkeypatch, "FROM events")
    _, body = digest.build()
    assert "Everything else is running." not in body
    assert "Couldn't read this morning: the internet log." in body


def test_the_digest_names_a_calendar_it_could_not_read(monkeypatch):
    quiet_house(monkeypatch)
    auth.put("calendar_url", "https://example.invalid/cal.ics")
    monkeypatch.setattr(outside, "calendar", lambda: None)  # set up, and the read failed
    _, body = digest.build()
    assert "Everything else is running." not in body
    assert "Couldn't read this morning: the calendar." in body


def test_no_calendar_set_up_is_not_a_failed_read(monkeypatch):
    quiet_house(monkeypatch)
    monkeypatch.setattr(outside, "calendar", lambda: None)
    _, body = digest.build()
    assert "Everything else is running." in body


def test_the_digest_names_the_weather_warnings_and_print_log_it_could_not_read(monkeypatch):
    quiet_house(monkeypatch)
    auth.put("place", {"name": "Springfield", "lat": 39.8, "lon": -89.6})
    monkeypatch.setattr(outside, "weather", lambda: {"now": {"sky": "Clear", "temp": 51}, "days": [{"high": 63, "rain": 0}],
                                                     "alerts": None, "alerts_unread": True})
    monkeypatch.setattr(bambuddy, "prints", lambda limit=50: None)
    _, body = digest.build()
    assert "Everything else is running." not in body
    assert "Couldn't read this morning: weather warnings, the print log." in body
    monkeypatch.setattr(outside, "weather", lambda: None)  # a town is set and the forecast didn't come
    _, body = digest.build()
    assert "Couldn't read this morning: the weather, the print log." in body
