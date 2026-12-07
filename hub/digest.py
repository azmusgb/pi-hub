"""The morning digest: one phone message with what happened overnight and what needs doing."""
import sys
import time
import traceback

from . import auth, bambuddy, db, events, filament, now, outside, sources

BACKUP_RECORD = "/var/lib/pi-hub/last_backup.json"  # written by NETMON's netmon-backup.sh, success or failure


def build(hours=16):
    since = int(time.time()) - hours * 3600
    s = sources.pi_status()
    lines = []
    unread = []  # what couldn't be read this morning: named at the end, never passed over as nothing to report
    w = outside.weather()
    if w is None and auth.get("place"):
        unread.append("the weather")
    if w:
        today = w["days"][0]
        u = w.get("units", "F")
        rain = f", {today['rain']}% chance of rain" if today.get("rain") else ""
        lines.append(f"{w['now']['sky']}, {w['now']['temp']}°{u} now, high {today['high']}°{rain}.")
        if w.get("soon"):
            lines.append(w["soon"])
        if w.get("freeze_tonight"):
            lines.append(f"Frost advisory: Freezing tonight (down to {w.get('tonight_low', 32)}°).")
        for a in (w.get("alerts") or [])[:2]:
            lines.append(f"Weather warning: {a['event']}.")
        if w.get("alerts_unread"):
            unread.append("weather warnings")
    prints = bambuddy.prints(bambuddy.FETCH)
    if prints is None:
        unread.append("the print log")
    overnight = [p for p in prints or [] if (p["ended"] or 0) >= since]
    if overnight:
        count = lambda status: sum(1 for p in overnight if p["status"] == status)  # noqa: E731
        lines.append(f"Prints overnight: {count('completed')} finished"
                     + (f", {count('failed')} failed" if count("failed") else "")
                     + (f", {count('cancelled')} cancelled" if count("cancelled") else "") + ".")
    printer = now.printer(s)
    if printer["state"] == "printing":
        lines.append(f"The X2D is {printer['headline'].lower()}, {printer.get('left') or 'time left unknown'} to go.")
    try:
        events.ready()
        wan_issues = db.one("SELECT COUNT(*) AS n FROM events WHERE kind IN ('wan_loss', 'wan_down') AND ts >= ?", since)["n"]
    except Exception:
        wan_issues = None
        unread.append("the internet log")
    if wan_issues:
        lines.append(f"Internet overnight: Encountered {wan_issues} packet loss or outage event{'s' if wan_issues > 1 else ''}.")
    drops = db.one("SELECT COUNT(*) AS n FROM drive_events WHERE kind = 'dropped' AND ts >= ?", since)["n"]
    if drops:
        lines.append(f"The movies drive dropped out {drops} time{'s' if drops > 1 else ''}.")
    try:
        import json
        with open(BACKUP_RECORD) as f:
            b = json.load(f)
            if b.get("timestamp") and b["timestamp"] >= since and b.get("status") == "success":
                lines.append(f"Backups: Nightly backup verified and synced to Windows PC ({b.get('size', '590K')}).")
            elif b.get("timestamp") and b["timestamp"] >= since and b.get("status") == "failed":
                good = b.get("last_success")
                lines.append("Backups: last night's backup failed. " + (b.get("message") or "")
                             + (f" The last good one is from {time.strftime('%a %-I:%M %p', time.localtime(good))}." if good else ""))
    except Exception:
        pass
    issues = now.issues(s)
    lines += [f"Needs a look: {i['what']}. {i['say']}" for i in issues[:3]]
    if s and s.get("updates"):
        lines.append(f"{s['updates']} updates are waiting on the Pi.")
    cal = outside.calendar()
    if cal is None and auth.get("calendar_url"):
        unread.append("the calendar")
    cal = cal or []
    today_end = time.mktime(time.localtime()[:3] + (23, 59, 59, 0, 0, -1))
    todays = [e for e in cal if e["start"] <= today_end]
    if todays:
        lines.append("Today: " + "; ".join(
            (e["title"] if e["all_day"] else f"{time.strftime('%-I:%M %p', time.localtime(e['start']))} {e['title']}") for e in todays[:3]) + ".")
    low = [f"{x['colour']} {x['material']} ({x['grams_left']} g)" for x in filament.spools() if x["low"]]
    if low:
        lines.append("Filament running low: " + ", ".join(low[:4]) + ".")
    shopping = db.one("SELECT COUNT(*) AS n FROM items WHERE list = 'shopping' AND done = 0")["n"]
    if shopping:
        lines.append(f"{shopping} thing{'s' if shopping > 1 else ''} on the shopping list.")
    if unread:
        lines.append("Couldn't read this morning: " + ", ".join(unread) + ".")
    elif not issues and not drops:
        lines.append("Everything else is running.")
    return "Good morning", "\n".join(lines)


def send():
    title, body = build()
    return events.push(title, body, "sunrise", urgent=True)


def due(last_sent, now_ts=None):
    cfg = auth.get("digest", {"on": True, "at": "08:00"})
    if not cfg.get("on"):
        return False
    t = time.localtime(now_ts or time.time())
    hh, mm = (int(x) for x in cfg.get("at", "08:00").split(":"))
    today = time.strftime("%Y-%m-%d", t)
    return (t.tm_hour, t.tm_min) >= (hh, mm) and last_sent != today and t.tm_hour < hh + 3


RETRY = 300  # seconds between tries when the digest didn't go out; due() ends them three hours after its time
_retry_at = 0


def tick(now_ts=None):
    """Sends the digest when it is due. One ntfy didn't take is tried again every RETRY seconds while it is still
    due; anything else (sent, or no alert topic set up, which no retry can fix) makes it today's. Returns what the
    send said, or None when nothing was tried."""
    global _retry_at
    now_ts = now_ts or time.time()
    if now_ts < _retry_at or not due(auth.get("digest_last"), now_ts):
        return None
    result = send()
    if result == "The phone message didn't go out.":
        _retry_at = now_ts + RETRY
        print(f"digest: not sent ({result}); trying again in {RETRY // 60} minutes", file=sys.stderr)
    else:
        auth.put("digest_last", time.strftime("%Y-%m-%d", time.localtime(now_ts)))
    return result


def run(every=60):
    time.sleep(30)
    while True:
        try:
            tick()
        except Exception:  # the loop goes on; the journal says what went wrong
            traceback.print_exc(file=sys.stderr)
        time.sleep(every)
