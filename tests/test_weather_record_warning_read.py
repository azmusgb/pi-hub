from hub.things.house import weather


def test_failed_warning_read_keeps_temperature_without_reporting_ok():
    source = {"now": {"temp": 0}, "alerts": None, "alerts_unread": True}
    record = weather(source)
    assert record["state"] == "unknown"
    assert record["headline"] == "Warnings not checked"
    assert record["detail"]["temp"] == 0
    assert weather({**source, "alerts": [], "alerts_unread": False})["state"] == "ok"


def test_an_actual_warning_still_takes_precedence():
    source = {"now": {"temp": 32}, "alerts_unread": True, "alerts": [{"headline": "Ice"}]}
    assert weather(source)["state"] == "warning"
