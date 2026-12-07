"""PT-03: a phone message that ntfy didn't take is not stored as sent: the reminder stays due and the digest is tried
again, and the journal says so. "No alert topic is set up." is different: that is how the hub is set up, not a send
that failed, so it is handled once as it always was. Otherwise every reminder would stay due for good and all fire
together the day a topic is saved, and the digest would be rebuilt every five minutes for three hours each morning."""
import os
import tempfile
import time

os.environ["HUB_NO_SAMPLER"] = "1"

import pytest  # noqa: E402

from hub import auth, db, digest, events, reminders  # noqa: E402

FAILURES = ["The phone message didn't go out."]
NO_TOPIC = "No alert topic is set up."


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    os.environ["HUB_DB"] = os.path.join(tempfile.mkdtemp(), "hub.db")
    reminders.ready()
    reminders._unsent.clear()
    monkeypatch.setattr(digest, "_retry_at", 0)
    monkeypatch.setattr(digest, "build", lambda: ("Good morning", "Clear."))


def add(text, due, repeat=None):
    return db.run("INSERT INTO items (list, text, created, due, repeat) VALUES ('todo', ?, 1, ?, ?)", text, due, repeat).lastrowid


@pytest.mark.parametrize("failure", FAILURES)
def test_a_reminder_that_did_not_go_out_is_not_marked_reminded_and_goes_out_later(failure, monkeypatch, capsys):
    results = [failure, failure, "Sent."]
    calls = []
    monkeypatch.setattr(events, "push", lambda *a, **k: calls.append(a) or results[len(calls) - 1])
    rid = add("Call the vet", 1000)
    reminders.tick(now=2000)
    assert db.one("SELECT reminded FROM items WHERE id = ?", rid)["reminded"] is None
    reminders.tick(now=2060)
    assert db.one("SELECT reminded FROM items WHERE id = ?", rid)["reminded"] is None
    err = capsys.readouterr().err
    assert err.count("Call the vet") == 0, "the journal names the item's id, never its text"
    assert err.count(f"reminder {rid}") == 1 and failure in err, "said once, not every minute"
    reminders.tick(now=2120)
    assert db.one("SELECT reminded FROM items WHERE id = ?", rid)["reminded"] == 2120
    reminders.tick(now=2180)
    assert len(calls) == 3, "sent once it could be, and only once"


@pytest.mark.parametrize("failure", FAILURES)
def test_a_repeating_reminder_that_did_not_go_out_keeps_its_time(failure, monkeypatch):
    monkeypatch.setattr(events, "push", lambda *a, **k: failure)
    rid = add("Bins out", 1000, "daily")
    reminders.tick(now=1000)
    row = db.one("SELECT due, reminded FROM items WHERE id = ?", rid)
    assert (row["due"], row["reminded"]) == (1000, None)


def at(hour, minute=0):
    return time.mktime((2026, 10, 20, hour, minute, 0, 0, 0, -1))


@pytest.mark.parametrize("failure", FAILURES)
def test_a_digest_that_did_not_go_out_is_not_todays_and_is_tried_again(failure, monkeypatch, capsys):
    results = [failure, "Sent."]
    calls = []
    monkeypatch.setattr(events, "push", lambda *a, **k: calls.append(a) or results[len(calls) - 1])
    auth.put("digest", {"on": True, "at": "08:00"})
    assert digest.tick(at(8)) == failure
    assert auth.get("digest_last") is None
    assert failure in capsys.readouterr().err
    assert digest.tick(at(8, 1)) is None and len(calls) == 1, "not every minute"
    assert digest.tick(at(8, 6)) == "Sent."
    assert auth.get("digest_last") == "2026-10-20"
    assert digest.tick(at(8, 20)) is None and len(calls) == 2


def test_a_digest_that_went_out_is_sent_once(monkeypatch):
    calls = []
    monkeypatch.setattr(events, "push", lambda *a, **k: calls.append(a) or "Sent.")
    auth.put("digest", {"on": True, "at": "08:00"})
    assert digest.tick(at(8)) == "Sent."
    assert digest.tick(at(8, 1)) is None
    assert auth.get("digest_last") == "2026-10-20" and len(calls) == 1


def test_with_no_alert_topic_a_reminder_is_handled_once_and_does_not_pile_up(monkeypatch):
    calls = []
    monkeypatch.setattr(events, "push", lambda *a, **k: calls.append(a) or NO_TOPIC)
    one, daily = add("Call the vet", 1000), add("Bins out", 1000, "daily")
    reminders.tick(now=2000)
    reminders.tick(now=2060)
    assert db.one("SELECT reminded FROM items WHERE id = ?", one)["reminded"] == 2000
    assert db.one("SELECT due FROM items WHERE id = ?", daily)["due"] == 1000 + 86400
    assert len(calls) == 2, "each tried once, not every minute"
    monkeypatch.setattr(events, "push", lambda *a, **k: calls.append(a) or "Sent.")  # a topic is saved later
    reminders.tick(now=2120)
    assert len(calls) == 2, "the old reminders don't all fire together"


def test_with_no_alert_topic_the_digest_is_built_once_a_day(monkeypatch):
    built = []
    monkeypatch.setattr(digest, "build", lambda: built.append(1) or ("Good morning", "Clear."))
    monkeypatch.setattr(events, "push", lambda *a, **k: NO_TOPIC)
    auth.put("digest", {"on": True, "at": "08:00"})
    assert digest.tick(at(8)) == NO_TOPIC
    for minute in (1, 6, 30):
        assert digest.tick(at(8, minute)) is None
    assert digest.tick(at(10, 30)) is None
    assert len(built) == 1 and auth.get("digest_last") == "2026-10-20"
