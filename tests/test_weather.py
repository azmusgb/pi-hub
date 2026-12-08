import io
import json
import os
import tempfile
import time

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402

from hub import auth, events, outside, sources  # noqa: E402


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    os.environ["HUB_DB"] = os.path.join(tempfile.mkdtemp(), "hub.db")
    sent = []
    monkeypatch.setattr(events, "push", lambda *a, **k: sent.append((a, k)) or "Sent.")
    events.ready()
    return sent


def test_icons_follow_the_weather_codes():
    assert outside._icon(0, True) == "clear-day" and outside._icon(0, False) == "clear-night"
    assert outside._icon(2, True) == "partly-day" and outside._icon(63) == "rain"
    assert outside._icon(75) == "snow" and outside._icon(95) == "storm" and outside._icon(45) == "fog"


def test_new_warnings_are_passed_on_urgently_once(fresh):
    w = events.Watcher()
    base = {"alerts": [], "soon": None, "freeze_tonight": False}
    w.check_weather(base)
    warn = dict(base, alerts=[{"id": "a1", "event": "Wind Advisory", "headline": "Wind Advisory until 6 PM"}])
    w.check_weather(warn)
    w.check_weather(warn)
    assert [e["kind"] for e in events.recent()] == ["weather_alert"]
    (title, body, tag), kw = fresh[0]
    assert title == "Weather warning" and body.startswith("Wind Advisory until 6 PM") and kw.get("urgent")


def test_rain_and_frost_fire_at_most_once_a_day():
    w = events.Watcher()
    afternoon = time.mktime((2026, 10, 20, 16, 0, 0, 0, 0, -1))
    wet = {"alerts": [], "soon": "Rain likely from around 6 PM (70%).", "freeze_tonight": True, "tonight_low": 30}
    w.check_weather(wet, now=afternoon)
    w.check_weather(wet, now=afternoon + 600)
    assert sorted(e["kind"] for e in events.recent()) == ["freeze_tonight", "rain_soon"]


def test_frost_waits_until_the_afternoon():
    w = events.Watcher()
    morning = time.mktime((2026, 10, 20, 9, 0, 0, 0, 0, -1))
    w.check_weather({"alerts": [], "soon": None, "freeze_tonight": True, "tonight_low": 31}, now=morning)
    assert events.recent() == []


# ---- PT-02: the warnings read failing is not "no warnings" ----

FORECAST = {
    "current": {"time": "2026-10-20T15:00", "temperature_2m": 61, "apparent_temperature": 59, "weather_code": 2,
                "wind_speed_10m": 8, "wind_gusts_10m": 9, "relative_humidity_2m": 40, "uv_index": 3, "is_day": 1,
                "precipitation": 0},
    "hourly": {"time": ["2026-10-20T15:00"], "temperature_2m": [61], "precipitation_probability": [0],
               "weather_code": [2], "is_day": [1]},
    "daily": {"time": ["2026-10-20"], "temperature_2m_max": [64], "temperature_2m_min": [44],
              "precipitation_probability_max": [0], "precipitation_sum": [0], "weather_code": [2],
              "sunrise": ["2026-10-20T07:10"], "sunset": ["2026-10-20T18:02"], "uv_index_max": [3],
              "wind_speed_10m_max": [8]},
}
WIND = {"features": [{"properties": {"id": "urn:a1", "event": "Wind Advisory", "headline": "Wind Advisory until 6 PM"}}]}


class _Reply(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def services(monkeypatch):
    """Open-Meteo and the National Weather Service, faked at urlopen. `nws` is what the warnings URL answers:
    a dict, or an exception to raise. `calls` counts the forecast fetches."""
    state = {"nws": {"features": []}, "calls": 0}

    def urlopen(req, timeout=None):
        url = req.full_url if hasattr(req, "full_url") else req
        if "api.weather.gov" in url:
            if isinstance(state["nws"], Exception):
                raise state["nws"]
            return _Reply(json.dumps(state["nws"]).encode())
        if "air-quality" in url:
            return _Reply(json.dumps({"current": {"us_aqi": 20}}).encode())
        state["calls"] += 1
        return _Reply(json.dumps(FORECAST).encode())

    monkeypatch.setattr(outside.urllib.request, "urlopen", urlopen)
    auth.put("place", {"name": "Springfield", "lat": 39.8, "lon": -89.6, "tz": "America/Chicago"})
    sources._cache.pop("weather", None)
    clock = [1_800_000_000.0]
    monkeypatch.setattr(sources.time, "time", lambda: clock[0])
    state["clock"] = clock
    yield state
    sources._cache.pop("weather", None)


def test_a_failed_warnings_read_is_marked_not_an_empty_list(services):
    services["nws"] = OSError("timed out")
    w = outside.weather()
    assert w["now"]["temp"] == 61, "the forecast itself still shows"
    assert w["alerts_unread"] is True
    assert w["alerts"] is None


def test_a_good_warnings_read_with_none_active_is_an_empty_list(services):
    w = outside.weather()
    assert w["alerts"] == [] and not w.get("alerts_unread")


def test_a_failed_warnings_read_is_tried_again_well_inside_the_forecasts_15_minutes(services):
    services["nws"] = OSError("timed out")
    assert outside.weather()["alerts_unread"] is True
    services["nws"] = WIND
    services["clock"][0] += outside.ALERTS_RETRY + 1
    w = outside.weather()
    assert [a["event"] for a in w["alerts"]] == ["Wind Advisory"] and not w.get("alerts_unread")
    assert outside.ALERTS_RETRY <= 300


def test_a_failed_warnings_read_pushes_nothing_and_does_not_repush_a_warning_already_sent(services, fresh):
    w = events.Watcher()
    services["nws"] = WIND
    w.check_weather(outside.weather())   # the hub starting: learns what is active
    assert events.recent() == []
    second = dict(WIND, features=WIND["features"] + [{"properties": {"id": "urn:a2", "event": "Flood Watch", "headline": "Flood Watch"}}])
    services["nws"] = second
    services["clock"][0] += 901
    w.check_weather(outside.weather())
    assert [e["kind"] for e in events.recent()] == ["weather_alert"]
    services["nws"] = OSError("timed out")
    services["clock"][0] += 901
    w.check_weather(outside.weather())
    assert w.alerts_seen == {"urn:a1", "urn:a2"}, "a failed read forgets nothing"
    services["nws"] = second
    services["clock"][0] += 901
    w.check_weather(outside.weather())
    assert [e["kind"] for e in events.recent()] == ["weather_alert"], "nothing pushed again after the read came back"
    assert len(fresh) == 1


def test_rain_and_frost_still_fire_when_the_warnings_read_failed():
    w = events.Watcher()
    afternoon = time.mktime((2026, 10, 20, 16, 0, 0, 0, 0, -1))
    w.check_weather({"alerts": None, "alerts_unread": True, "soon": "Rain likely from around 6 PM (70%).",
                     "freeze_tonight": True, "tonight_low": 30}, now=afternoon)
    assert sorted(e["kind"] for e in events.recent()) == ["freeze_tonight", "rain_soon"]
    assert w.alerts_seen is None
