"""Release records (platform step 3): one `release:<target>` record per deploy target, the canonical deployment state.

Each target's deploy writes its record when it finishes (spec §4, D1 + D7 amendment). Deploys on the Pi drop a report in
INBOX, which the hub reads every loop pass: the hub only reads it (ProtectSystem keeps it out), so the writer keeps its own
last few reports and a report read twice is a no-op. Probes only verify: a mismatch makes the record `drifted`, never a
new commit. Release records are facts about the last deploy, not readings, so they are never marked stale.
"""
import errno
import hashlib
import hmac
import json
import os
import re
import stat
import sys
import threading
from datetime import datetime

from . import now as now_mod
from . import records

PREFIX = "release:"
# target -> label, in the order System › Versions lists them
TARGETS = {"pi-hub": "Pi Hub", "localai": "Local AI", "firmware": "Display firmware", "netmon": "netmon",
           "mac-watch": "Mac watchdog", "x2d-bridge-mac": "Mac camera bridge", "print-lab": "Print lab"}
MECHANISMS = {"pi-hub-release", "safe-deploy", "ota-hook", "netmon-deploy", "mac-install", "lab-pull"}
RESULTS = {"deployed", "failed", "rolled-back"}
SEVERITY = {"live": "ok", "behind": "info", "ahead": "info", "unknown": "info", "drifted": "attention"}
SOURCE = "release"
INBOX = os.environ.get("HUB_RELEASE_INBOX", "/var/lib/pi-hub-releases/inbox")
CURRENT = os.environ.get("HUB_CURRENT_RELEASE", "/opt/pi-hub/current")
FUTURE = 300  # seconds a report's time may be ahead of the hub's clock
HEX = re.compile(r"[0-9a-f]{7,40}")
VERSION = re.compile(r"[0-9A-Za-z.+-]{1,32}")
INVALID = "That release report isn't valid."
# Off-Pi deploys report over HTTPS with a deploy key (X-Hub-Deploy-Key). One key per host, each good for its own targets
# only; the Pi keeps only each key's SHA-256, made by deploy/deploy-key.sh.
KEY_FOR = {"localai": "localai", "mac-watch": "mac", "x2d-bridge-mac": "mac", "print-lab": "mac"}
KEY_DIR = os.environ.get("HUB_DEPLOY_KEY_DIR", "/etc/pi-hub/secrets/deploy_keys")
MAX_BODY = 4096
NEWER_MAX = 200  # commits after the published one that a firmware report may list
# A35 decision 13: a report's test time, {key: (low, high)}; js_s may be left out (a release with no JavaScript tests)
TESTS = {"python_s": (0, 3600), "js_s": (0, 3600), "workers": (1, 16)}
PROBE_LAG = 180  # seconds the same probe mismatch must last before it is drift (a deploy and its probe lag each other)
# Why a Pi Hub release failed: deploy/pi-hub-release writes a bounded JSON file (release-failure.v1) in "failures" beside
# the inbox and its report names it with the file's SHA-256 (A35: evidence is a reference with a digest; the body stays
# at its source). Only a report from the Pi's own inbox is resolved: one posted over HTTPS never makes the hub read a file.
EVIDENCE_NAME = re.compile(r"pi-hub-[0-9a-f]{10}-[0-9]+\.json")
EVIDENCE_MAX = 65536
STAGES = {"fetch", "install", "tests", "switch", "health", "rollback"}
MAX_FAILING, MAX_TEST_ID, MAX_TAIL, MAX_REASON = 50, 300, 4096, 300

for _t, _label in TARGETS.items():
    records.LABELS[PREFIX + _t] = _label + " deploy"
    now_mod.HREF[PREFIX + _t] = "/versions"

_lock = threading.Lock()
_refused = set()  # inbox files already reported as invalid, so each is logged once


def _expected(name):
    """The stored SHA-256 for deploy key `name` as 64 hex characters, or b"" (missing, unreadable or not hex). Read on
    every request, so a new key takes effect without a restart; never raises."""
    try:
        with open(os.path.join(KEY_DIR, name + ".sha256"), "rb") as f:
            raw = f.read(4096).strip().lower()
        bytes.fromhex(raw.decode("ascii"))
        return raw if len(raw) == 64 else b""
    except (OSError, ValueError):
        return b""


def key_ok(request, target):
    """True only for a deploy key that verifies for `target`, over HTTPS (Caddy) or straight to the hub."""
    return host_key_ok(request, KEY_FOR.get(target))


def host_key_ok(request, name):
    """True only for the deploy key of host `name` (`localai`, `mac`), over HTTPS (Caddy) or straight to the hub. Also
    what lets a host post its phone notices (notify_routes.py)."""
    if request.headers.get("x-forwarded-proto", "").lower() == "http":
        return False
    key = request.headers.get("x-hub-deploy-key")
    expected = _expected(name) if name else b""
    if not key or not expected:
        return False
    return hmac.compare_digest(hashlib.sha256(key.encode()).hexdigest().encode(), expected)


def ids():
    return [PREFIX + t for t in TARGETS]


def _short(commit):
    return (commit or "")[:7]


def _same(a, b):
    """Two commit names for one commit: a short name is a prefix of the full one."""
    return bool(a and b) and (a.startswith(b) or b.startswith(a))


def _hex(value):
    return value if isinstance(value, str) and HEX.fullmatch(value) else None


def _newer_ok(target, newer):
    """`newer` is the firmware publish hook's: the commits on main after the published source commit. None is fine."""
    return newer is None or (target == "firmware" and isinstance(newer, list) and len(newer) <= NEWER_MAX
                             and all(_hex(c) for c in newer))


def _tests(tests):
    """`tests` is the release's test time: whole seconds and a worker count, each in range, nothing else. What it adds
    to the report: {"tests": …}, {} when there is none, or None when it isn't valid."""
    if tests is None:
        return {}
    if not isinstance(tests, dict) or not {"python_s", "workers"} <= tests.keys() <= TESTS.keys():
        return None
    ok = all(type(v) is int and TESTS[k][0] <= v <= TESTS[k][1] for k, v in tests.items())
    return {"tests": dict(tests)} if ok else None


def _text(value, most):
    return isinstance(value, str) and len(value.encode("utf-8")) <= most


def _either(body, key, ok):
    """`key` is valid by `ok`, or None with a short reason beside it (key_reason): a value never left unexplained."""
    value = body.get(key)
    return ok(value) if value is not None else _text(body.get(key + "_reason"), MAX_REASON) and bool(body[key + "_reason"])


def _failing_ok(ids):
    """A non-empty list of test ids: an empty list would read as "none failed"."""
    return (isinstance(ids, list) and 0 < len(ids) <= MAX_FAILING and
            all(_text(i, MAX_TEST_ID) and i for i in ids))


def _evidence_fields(body):
    """release-failure.v1 as stored on the record, or None when any field isn't what the runner writes."""
    if not isinstance(body, dict) or body.get("schema") != "release-failure.v1" or body.get("stage") not in STAGES:
        return None
    code, total, rollback, timings = (body.get("exit_code"), body.get("failing_tests_total"), body.get("rollback"),
                                      body.get("timings"))
    checks = (
        code is None or (type(code) is int and 0 <= code <= 255),
        _either(body, "failing_tests", _failing_ok),
        total is None if body.get("failing_tests") is None else type(total) is int and total >= len(body["failing_tests"]),
        _either(body, "log_tail", lambda t: _text(t, MAX_TAIL)),
        isinstance(rollback, dict) and type(rollback.get("attempted")) is bool and rollback.get("ok") in (True, False, None),
        isinstance(timings, dict) and all(type(v) is int and 0 <= v <= 86400 for v in timings.values()),
        _hex(body.get("sha")) is not None and _text(body.get("at"), 64),
    )
    if not all(checks):
        return None
    keys = ("sha", "stage", "exit_code", "at", "failing_tests", "failing_tests_total", "failing_tests_reason",
            "log_tail", "log_tail_reason", "rollback", "timings")
    return {k: body[k] for k in keys if k in body}


def _read_regular(path, limit):
    """Up to `limit` bytes of a regular file in one read, or None for a link, FIFO, directory or device. It never follows
    a link or waits on a FIFO: the evidence is read under _lock, inside inbox processing."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as e:
        if e.errno == errno.ELOOP:  # the last component is a link
            return None
        raise
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        with os.fdopen(fd, "rb", closefd=False) as f:
            return f.read(limit)
    finally:
        os.close(fd)


def _evidence(pointer, folder):
    """The failure evidence a Pi report points at, read and checked against its digest. When it can't be trusted it is
    {"state": "unknown", "reason": …}: never dropped, never shown as no failures."""
    name = pointer.get("file") if isinstance(pointer, dict) else None
    digest = pointer.get("sha256") if isinstance(pointer, dict) else None
    if not (isinstance(name, str) and EVIDENCE_NAME.fullmatch(name) and isinstance(digest, str)
            and re.fullmatch(r"[0-9a-f]{64}", digest)):
        return {"state": "unknown", "reason": "the report's evidence pointer isn't valid"}
    ref = {"file": name, "sha256": digest}
    try:
        data = _read_regular(os.path.join(folder, name), EVIDENCE_MAX + 1)
    except OSError as e:
        return {**ref, "state": "unknown", "reason": f"the evidence file couldn't be read ({e.strerror or 'error'})"}
    if data is None:
        why = "the evidence file isn't a regular file"
    elif len(data) > EVIDENCE_MAX:
        why = f"the evidence file is too large (over {EVIDENCE_MAX} bytes)"
    elif not hmac.compare_digest(hashlib.sha256(data).hexdigest(), digest):
        why = "the evidence file doesn't match the report's digest"
    else:
        try:
            fields = _evidence_fields(json.loads(data))
            why = None if fields is not None else "the evidence file isn't valid release-failure.v1"
        except (ValueError, RecursionError):  # bad UTF-8 is a ValueError; nesting deep enough is a RecursionError
            why = "the evidence file isn't valid JSON"
    return {**ref, "state": "unknown", "reason": why} if why else {**ref, "state": "read", **fields}


def valid(target, body, now):
    """A normalised report, or None. `commit` is the commit the deploy was about; `running` is what runs after it
    (required for rolled-back; for failed, None means unchanged)."""
    if target not in TARGETS or not isinstance(body, dict):
        return None
    commit, result, mechanism = _hex(body.get("commit")), body.get("result"), body.get("mechanism")
    if not commit or result not in RESULTS or mechanism not in MECHANISMS:
        return None
    try:
        raw = body.get("at")
        when = datetime.fromisoformat(raw) if isinstance(raw, str) else None
    except ValueError:
        when = None
    at = when.timestamp() if when is not None and when.tzinfo is not None else None
    if at is None or at > now + FUTURE:
        return None
    out = {"commit": commit, "result": result, "mechanism": mechanism, "at": at}
    for key in ("running", "previous", "head"):
        if body.get(key) is not None:
            if not _hex(body[key]):
                return None
            out[key] = body[key]
    if result == "rolled-back" and "running" not in out:
        return None
    if body.get("dirty") is not None:
        if not isinstance(body["dirty"], bool):
            return None
        out["dirty"] = body["dirty"]
    if body.get("version") is not None:
        if not isinstance(body["version"], str) or not VERSION.fullmatch(body["version"]):
            return None
        out["version"] = body["version"]
    message = body.get("message", "")
    if not isinstance(message, str) or len(message) > 200:
        return None
    out["message"] = message
    tests = _tests(body.get("tests"))
    if tests is None or not _newer_ok(target, body.get("newer")):
        return None
    out["newer"] = body.get("newer") or []
    return {**out, **tests}


def _state(running, head, detail):
    if not running:
        return "unknown"
    if detail.get("drift_from") == running:
        return "drifted"
    if head and not _same(head, running):
        return "behind"
    return "live"


def _numbers(version):
    return tuple(int(n) for n in re.findall(r"\d+", version or ""))


def _firmware_state(published, detail):
    """The firmware is `live` only when the display runs what is published (spec §4): until its heartbeat reports the
    published source commit it is `behind`, or `ahead` when the display runs something newer than the published one:
    a commit the publish hook listed as coming after it (`newer`), or a higher version number."""
    if not published:
        return "unknown"
    display = detail.get("display") or {}
    shown = display.get("commit")
    if _same(shown, published):
        return "live"
    if shown and any(_same(shown, c) for c in detail.get("newer") or ()):
        return "ahead"
    mine, theirs = _numbers(detail.get("version")), _numbers(display.get("version"))
    return "ahead" if shown and mine and theirs and theirs > mine else "behind"


def _build(target, detail, prev, now, source):
    """The stored record for `detail`, with severity, headline and since."""
    label, last, running = TARGETS[target], detail.get("last") or {}, detail.get("commit")
    firmware = target == "firmware"
    state = _firmware_state(running, detail) if firmware else _state(running, detail.get("head"), detail)
    severity = "attention" if last.get("result") in ("failed", "rolled-back") else SEVERITY[state]
    cause = last.get("message") or ""
    shown = (detail.get("display") or {}).get("commit")
    if state == "unknown" and not last:
        headline = "Not publishing yet"
    elif firmware and state == "behind":
        headline = (f"Published {_short(running)}; the display runs {_short(shown)}" if shown
                    else f"Published {_short(running)}; the display hasn't reported it yet")
    elif firmware and state == "ahead":
        headline = f"The display runs {_short(shown)}, newer than the published {_short(running)}"
    elif state == "drifted":
        severity = "attention"
        headline = f"{label} is running {_short(detail['verified']['commit'])}, not the recorded {_short(running)}"
    elif last.get("result") == "failed":
        headline = (f"{label} deploy failed: {_short(running)} is still running" if running
                    else f"{label} deploy of {_short(last['commit'])} failed")
    elif last.get("result") == "rolled-back":
        headline = f"{label} deploy of {_short(last['commit'])} was rolled back: {_short(running)} is running"
    elif state == "behind":
        headline = f"{_short(running)} is live; {_short(detail['head'])} is not deployed"
    else:
        headline = f"{_short(running)} is live"
    rec = records.make(PREFIX + target, state, headline, source, cause=cause, detail=detail)
    changed = prev is None or prev["state"] != state or prev["severity"] != severity
    rec.update(as_of=now, stale=False, severity=severity, since=now if changed else prev["since"])
    return rec


def put(target, report, now):
    """Applies one validated report; returns the record. The same report twice, or one older than the last, is a no-op."""
    with _lock:
        prev = records.get(PREFIX + target)
        detail = dict(prev["detail"]) if prev else {}
        last = detail.get("last") or {}
        if last and (report["at"] < last["at"] or
                     (report["at"], report["commit"], report["result"]) == (last["at"], last["commit"], last["result"])):
            return prev
        running = detail.get("commit")
        if report["result"] == "deployed":
            if running and not _same(running, report["commit"]):
                detail["previous"] = running
            elif report.get("previous"):
                detail["previous"] = report["previous"]
            running = report["commit"]
            detail["deployed_at"] = report["at"]
        elif report.get("running"):
            if not _same(report["running"], running):
                detail["previous"], detail["deployed_at"] = running, report["at"]
            running = report["running"]
        if report["result"] == "deployed":
            # dirty: deployed from a working tree with uncommitted changes (netmon), so the commit is only its base
            detail["version"], detail["dirty"] = report.get("version"), report.get("dirty", False)
            detail["newer"] = report.get("newer") or []
        detail.update(target=target, label=TARGETS[target], commit=running, mechanism=report["mechanism"],
                      head=report.get("head"),
                      last={k: report[k] for k in ("commit", "result", "at", "message", "tests") if k in report})
        if report.get("evidence_from"):  # read only for a report this applies, not on every pass over the inbox
            detail["last"]["evidence"] = _evidence(*report["evidence_from"])
        detail.pop("drift_from", None)  # a deploy says what runs now; the next probe checks it again
        detail.pop("mismatch", None)
        rec = _build(target, detail, prev, now, report["mechanism"])
        records.store({rec["id"]: rec}, now)
        return rec


def seed(now):
    """An `unknown` record ("Not publishing yet") for each target that has none."""
    new = {}
    for target in TARGETS:
        if records.get(PREFIX + target) is None:
            new[PREFIX + target] = _build(target, {"target": target, "label": TARGETS[target], "commit": None},
                                          None, now, SOURCE)
    return records.store(new, now) if new else []


def read_inbox(now, path=None):
    """Applies every report in the inbox, oldest first. Writers name files <target>-<epoch>-<rand>.json."""
    path = INBOX if path is None else path
    try:
        names = [n for n in os.listdir(path) if n.endswith(".json")]
    except OSError:
        return 0
    reports = []
    for name in names:
        try:
            with open(os.path.join(path, name)) as f:
                body = json.load(f)
        except (OSError, ValueError):
            body = None
        target = body.get("target") if isinstance(body, dict) else None
        report = valid(target, body, now)
        if report is not None and target == "pi-hub" and "evidence" in body:
            report["evidence_from"] = (body["evidence"], os.path.join(os.path.dirname(path), "failures"))
        if report is None:
            if name not in _refused:
                _refused.add(name)
                print(f"releases: {name}: {INVALID}", file=sys.stderr)
            continue
        reports.append((report["at"], name, target, report))
    for _, _, target, report in sorted(reports, key=lambda r: (r[0], r[1])):
        put(target, report, now)
    return len(reports)


def _verify(target, running, by, now):
    """Checks the record against what a probe says runs. A mismatch is `drifted` (attention, Needs you); a match after
    drift is live again. No record, or no reading, changes nothing: a probe never writes the commit."""
    with _lock:
        prev = records.get(PREFIX + target)
        detail = dict(prev["detail"]) if prev else {}
        commit = detail.get("commit")
        if not commit or not HEX.fullmatch(running or ""):
            return None
        drift = None if _same(commit, running) else commit
        # A deploy and its probe don't change at the same moment: pi-status caches Local AI's /healthz for 60 s, and
        # Pi Hub's runner switches the release before its report lands. So a mismatch is drift only once the same one
        # has lasted PROBE_LAG; until then it is noted (`mismatch`) and the record stays as it was.
        if drift and not detail.get("drift_from"):
            seen = detail.get("mismatch") or {}
            if seen.get("commit") != running or seen.get("of") != commit:
                detail["mismatch"] = {"commit": running, "of": commit, "since": now}
                records.store({prev["id"]: {**prev, "detail": detail}}, now)
                return prev
            if now - seen.get("since", now) < PROBE_LAG:
                return prev
        detail.pop("mismatch", None)
        if drift == detail.get("drift_from") and (detail.get("verified") or {}).get("commit") == running:
            return prev
        detail["verified"] = {"commit": running, "at": now, "by": by}
        if drift:
            detail["drift_from"] = drift
        else:
            detail.pop("drift_from", None)
        rec = _build(target, detail, prev, now, prev["source"])
        records.store({rec["id"]: rec}, now)
        return rec


def verify_pi_hub(now, current=None):
    """Pi Hub's own drift check: the release folder `current` points at against the record's commit."""
    current = CURRENT if current is None else current
    try:
        running = os.path.basename(os.path.realpath(current, strict=True))
    except OSError:
        return None
    return _verify("pi-hub", running, "pi-hub current release", now)


def verify_localai(now, reading):
    """Local AI's drift check: the commit its /healthz reports (via pi-status) against release:localai. With the PC
    asleep there is no reading, and the record stays as it was."""
    running = (reading or {}).get("ai_release")
    return _verify("localai", running.lower(), "localai healthz", now) if isinstance(running, str) else None


def verify_firmware(now, beat):
    """What the display runs, from its heartbeat (`sourceSha`, `version`), against what the OTA host published. No
    heartbeat within the display's staleness rule, or no record, changes nothing."""
    running = (beat or {}).get("sourceSha")
    running = running.lower() if isinstance(running, str) else None
    if not running or not HEX.fullmatch(running):
        return None
    version = (beat or {}).get("version")
    shown = {"commit": running, "version": version if isinstance(version, str) else None}
    with _lock:
        prev = records.get(PREFIX + "firmware")
        detail = dict(prev["detail"]) if prev else {}
        if not detail.get("commit"):
            return None
        if {k: (detail.get("display") or {}).get(k) for k in shown} == shown:
            return prev
        detail["display"] = {**shown, "at": now}
        rec = _build("firmware", detail, prev, now, prev["source"])
        records.store({rec["id"]: rec}, now)
        return rec


def loop(now):
    """One pass: seed the targets, read the Pi's inbox, check Pi Hub's own release and what the display runs."""
    seed(now)
    read_inbox(now)
    verify_pi_hub(now)
    from . import display_messages
    try:
        beat = display_messages.last_heartbeat(now=now)
    except Exception:
        beat = None
    verify_firmware(now, beat)
    from . import sources
    try:
        reading = sources.pi_status()
    except Exception:
        reading = None
    verify_localai(now, reading)
