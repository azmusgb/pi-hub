"""PT-11: a background loop that hits an error keeps going, and the journal gets the traceback."""
import os

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402

from hub import digest, events, recorder, reminders, sources  # noqa: E402


class Stop(BaseException):
    """Ends the endless loop from its sleep, after one pass."""


@pytest.fixture(autouse=True)
def one_pass(monkeypatch):
    naps = []

    def sleep(seconds):
        naps.append(seconds)
        if len(naps) > 1:  # the first sleep is the start-up wait; the second comes after the pass
            raise Stop
    monkeypatch.setattr("time.sleep", sleep)
    return naps


def boom(*a, **k):
    raise RuntimeError("database is locked")


def said(capsys):
    err = capsys.readouterr().err
    return "Traceback (most recent call last)" in err and "RuntimeError: database is locked" in err


def test_the_recorder_loop_logs_what_went_wrong(monkeypatch, capsys):
    monkeypatch.setattr(recorder, "tick", boom)
    with pytest.raises(Stop):
        recorder.run(None)
    assert said(capsys)


def test_the_reminders_loop_logs_what_went_wrong(monkeypatch, capsys):
    monkeypatch.setattr(reminders, "tick", boom)
    with pytest.raises(Stop):
        reminders.run()
    assert said(capsys)


def test_the_digest_loop_logs_what_went_wrong(monkeypatch, capsys):
    monkeypatch.setattr(digest, "tick", boom)
    with pytest.raises(Stop):
        digest.run()
    assert said(capsys)


@pytest.mark.parametrize("broken", ["pi_status", "active_network_alerts", "weather"])
def test_the_events_loop_logs_each_watcher_check_that_went_wrong(broken, monkeypatch, capsys):
    from hub import outside
    monkeypatch.setattr(events, "loop_pass", lambda first: True)
    monkeypatch.setattr(sources, "pi_status", lambda: None)
    monkeypatch.setattr(sources, "active_network_alerts", lambda: None)
    monkeypatch.setattr(outside, "weather", lambda: None)
    monkeypatch.setattr(outside if broken == "weather" else sources, broken, boom)
    with pytest.raises(Stop):
        events.run()
    assert said(capsys)
