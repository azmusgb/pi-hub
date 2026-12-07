"""Where the hub's data comes from. Every source is cached and may be missing.

- pi-status (localhost:8099): Pi health, movie drive, services, X2D / display / Local AI.
- Plex (localhost:32400): what's playing, using the server's own token file.
- /proc: processor and memory, sampled for the small charts.
- Local AI (https://10.0.0.81): its house cards, for Needs you.
"""
import json
import os
import re
import threading
import time
import urllib.request
from collections import deque

from . import display_ai, freshness

PI_STATUS_URL = os.environ.get("HUB_PI_STATUS_URL", "http://127.0.0.1:8099/status")
NETMON_PROMETHEUS_URL = os.environ.get("HUB_NETMON_PROMETHEUS_URL", "http://127.0.0.1:9091")
PLEX_URL = os.environ.get("HUB_PLEX_URL", "http://127.0.0.1:32400")
PLEX_TOKEN_FILE = os.environ.get("HUB_PLEX_TOKEN_FILE", "/etc/pi-hub/secrets/plex_token")

CAMERA = os.environ.get("HUB_CAMERA_URL", "http://127.0.0.1:8091")
PRINTER_IP = os.environ.get("HUB_PRINTER_IP", "10.0.0.38")

_cache = {}
_kept = {}  # key -> (read at, value): the last good answer of a source read with `keep`, for when a read fails
_stale = set()  # the keys whose answer just now is that kept one
_lock = threading.Lock()


def retry_after(ttl):
    """How long a failed read stands before the source is asked again: a tenth of its ttl, between 10 s and
    2 minutes, and never longer than the ttl itself."""
    return min(ttl, max(10, min(120, ttl // 10)))


def cached(key, ttl, fn, keep=0):
    """fn()'s answer, held for ttl seconds. A read that failed (it raised, or answered None) is None and stands
    only for retry_after(ttl), so the answer returns soon after the source does. With `keep`, a read that raised
    gives the last good answer instead while that one is under `keep` seconds old, and stale(key) says so; only
    for a source whose old answer is still worth showing, never for a state something acts on."""
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    raised = False
    try:
        value = fn()
    except Exception:
        value, raised = None, True
    freshness.record(key, ttl, value)
    now = time.time()
    with _lock:
        failed = value is None
        _stale.discard(key)
        if raised:
            old = _kept.get(key)
            if keep and old and now - old[0] < keep:
                value = old[1]
                _stale.add(key)
        elif keep and value is not None:
            _kept[key] = (now, value)
        else:
            _kept.pop(key, None)  # it answered None (a calendar that was removed): the old answer is gone too
        _cache[key] = (now - ttl + retry_after(ttl) if failed else now, value)
    return value


def stale(key):
    """True while cached(key, ..., keep=...) is giving its last good answer because the latest read failed."""
    with _lock:
        return key in _stale


def forget(key):
    """Drop what is cached and kept for a key, so the next read is a new one and an old answer can't come back."""
    with _lock:
        _cache.pop(key, None)
        _kept.pop(key, None)
        _stale.discard(key)


def recheck_within(key, ttl, seconds):
    """Make cached(key, ttl, ...) fetch again within `seconds`: for an answer that came back with a part unread."""
    with _lock:
        hit = _cache.get(key)
        if hit:
            _cache[key] = (min(hit[0], time.time() - ttl + seconds), *hit[1:])


def peek(key, ttl):
    """What cached(key, ttl, ...) holds while it is still fresh, else None. Never fetches, so never waits."""
    with _lock:
        hit = _cache.get(key)
    return hit[1] if hit and 0 <= time.time() - hit[0] < ttl else None


def _get_json(url, headers=None, timeout=6):
    req = urllib.request.Request(url, headers={"Accept": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def pi_status():
    return cached("pi", 10, lambda: _get_json(PI_STATUS_URL))


def _netmon():
    try:
        dur_data = _get_json(f"{NETMON_PROMETHEUS_URL}/api/v1/query?query=probe_duration_seconds", timeout=2)
        succ_data = _get_json(f"{NETMON_PROMETHEUS_URL}/api/v1/query?query=probe_success", timeout=2)
    except Exception:
        return None

    durations = {}
    for item in dur_data.get("data", {}).get("result", []):
        inst = item.get("metric", {}).get("instance")
        val = item.get("value", [0, "0"])[1]
        try:
            durations[inst] = round(float(val) * 1000, 1)
        except (ValueError, TypeError):
            pass

    success = {}
    for item in succ_data.get("data", {}).get("result", []):
        inst = item.get("metric", {}).get("instance")
        val = item.get("value", [0, "0"])[1]
        success[inst] = val == "1"

    orbi_ms = durations.get("10.0.0.1")
    att_ms = durations.get("192.168.1.254")
    wan_ms = durations.get("8.8.8.8") or durations.get("1.1.1.1")
    dns_ms = durations.get("10.0.0.1:53") or durations.get("1.1.1.1:53")
    win_ms = durations.get("10.0.0.81")
    printer_ms = durations.get(PRINTER_IP)

    # A probe that isn't reporting doesn't count as up; the Internet is up while any WAN probe answers.
    orbi_ok = success.get("10.0.0.1")
    wan = [success[i] for i in ("1.1.1.1", "8.8.8.8") if i in success]
    wan_ok = any(wan) if wan else None

    if orbi_ok is False or wan_ok is False:
        tone = "bad"
    elif orbi_ok is None or wan_ok is None:
        tone = "unknown"
    else:
        tone = "ok"

    orbi_info = {}
    try:
        orbi_info = _get_json("http://127.0.0.1:9120/status", timeout=1) or {}
    except Exception:
        pass

    return {
        "status": tone,
        "orbi_ms": orbi_ms,
        "att_ms": att_ms,
        "wan_ms": wan_ms,
        "dns_ms": dns_ms,
        "win_ms": win_ms,
        "win_ok": success.get("10.0.0.81"),
        "printer_ms": printer_ms,
        "orbi_model": orbi_info.get("model", "RBR750"),
        "orbi_uptime": orbi_info.get("uptime_human"),
        "orbi_ext_ip": orbi_info.get("external_ip"),
        "orbi_down_mbps": orbi_info.get("calc_down_mbps"),
        "orbi_up_mbps": orbi_info.get("calc_up_mbps"),
        "grafana_url": "https://network.rahe-home.duckdns.org/",
        "uptime_kuma_url": "https://status.rahe-home.duckdns.org/status/home",
    }


BAMBUDDY_PRINTER_URL = os.environ.get("HUB_BAMBUDDY_PRINTER_URL", "http://127.0.0.1:8000/api/v1/printers/1/status")


def _int_or_none(v):
    """Bambuddy's HMS severity as a whole number ("2" arrives too); None when it isn't one."""
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _bambuddy(timeout=1):
    try:
        from . import bambuddy
        data = _get_json(BAMBUDDY_PRINTER_URL, bambuddy.headers(), timeout=timeout)
        if not data or not isinstance(data, dict):
            return None
        temps = data.get("temperatures") or {}
        ams_list = data.get("ams") or []
        first_ams = ams_list[0] if ams_list else {}
        tray_list = first_ams.get("tray") or []
        first_tray = next((t for t in tray_list if t.get("exists")), {})
        ams_trays = []
        for idx, t in enumerate(tray_list):
            if not isinstance(t, dict) or not t.get("exists"):
                continue
            slot = _int_or_none(t.get("id"))
            raw_col = str(t.get("tray_color") or "").lstrip("#")
            ams_trays.append({
                "slot": (slot + 1) if slot is not None else (idx + 1),
                "type": t.get("tray_type") or "Filament",
                "color": f"#{raw_col[:6]}" if len(raw_col) >= 6 else None,
                "name": t.get("tray_sub_brands") or t.get("tray_type") or f"Slot {idx + 1}",
                "remain": _int_or_none(t.get("remain")),
            })
        return {
            "connected": bool(data.get("connected")),
            "state": data.get("state"),
            "job_name": data.get("current_print") or data.get("subtask_name"),
            "progress": data.get("progress"),
            "layer_num": data.get("layer_num"),
            "total_layers": data.get("total_layers"),
            "nozzle_temp": temps.get("nozzle"),
            "nozzle_target": temps.get("nozzle_target"),
            "bed_temp": temps.get("bed"),
            "bed_target": temps.get("bed_target"),
            "ams_humidity": first_ams.get("humidity"),
            "ams_temp": first_ams.get("temp"),
            "filament_type": first_tray.get("tray_type"),
            "filament_color": first_tray.get("tray_color"),
            "ams_trays": ams_trays,
            "wifi_signal": data.get("wifi_signal"),
            "bambuddy_state": data.get("state"),
            "awaiting_plate_clear": bool(data.get("awaiting_plate_clear")),
            "remaining_time": data.get("remaining_time"),  # minutes; absent or None between prints
            # Bambuddy's own words for the code ("The front door is open."), when it has them
            "hms": [{"code": str(e.get("code")), "severity": _int_or_none(e.get("severity")), "module": e.get("module"),
                     "description": str(e.get("description") or "").strip()[:160]}
                    for e in data.get("hms_errors") or [] if isinstance(e, dict)],
        }
    except Exception:
        return None


def bambuddy_printer(timeout=1):
    """The printer as Bambuddy sees it. Pages keep the 1 s timeout; the records loop can wait longer (3 s)."""
    return cached("bambuddy_printer", 3, lambda: _bambuddy(timeout))


def network_metrics():
    return cached("netmon", 10, _netmon)


def active_network_alerts():
    """Firing alert names, or None when Prometheus didn't answer: unknown, never an all-clear."""
    def _fetch():
        data = _get_json(f"{NETMON_PROMETHEUS_URL}/api/v1/alerts", timeout=2)
        alerts = data["data"]["alerts"]
        return [a["labels"]["alertname"] for a in alerts if a.get("state") == "firing" and "alertname" in a.get("labels", {})]
    return cached("net_alerts", 15, _fetch)


def _localai_feed():
    # Own attention only: never read the aggregate display feed back into /api/needs.
    return display_ai.call("/api/attention")


LOCALAI_FEED_TTL = 30


def localai_feed():
    return cached("localai-feed", LOCALAI_FEED_TTL, _localai_feed)


def localai_feed_cached():
    """Local AI's attention as localai_feed() last read it, or None when stale or never read: for paths that must
    not wait on the PC (the display's feed)."""
    return peek("localai-feed", LOCALAI_FEED_TTL)


LAB_EXPERIMENT = re.compile(r"E-\d{1,6}")


def _stored_lab():
    """The experiment currently printing according to Pi Hub's own lab_projects table, or None."""
    try:
        from . import db, lab
        lab.ready()
        rows = db.rows("SELECT project, index_json FROM lab_projects ORDER BY project")
    except Exception:
        return None
    for r in rows:
        try:
            exps = (json.loads(r["index_json"] or "{}") or {}).get("experiments")
        except Exception:
            continue
        for e in exps if isinstance(exps, list) else []:
            if isinstance(e, dict) and e.get("status") == "printing":
                exp = e.get("id")
                if isinstance(exp, str) and LAB_EXPERIMENT.fullmatch(exp):
                    return {"experiment": exp, "project": r["project"]}
    return None


def lab_printing():
    """The print lab experiment that is printing, as {"experiment": "E-020"}, or None. Pi Hub's own lab store only: Local AI's
    copy stopped receiving syncs on 28 Oct 2026, so it is never asked (platform step 6, PR 6.3)."""
    return cached("lab-printing", 30, _stored_lab)


def _world():
    return display_ai.call("/api/world")


def world():
    return cached("world", 20, _world)


def _plex_token():
    with open(PLEX_TOKEN_FILE) as f:
        return f.read().strip()


def _plex_sessions():
    data = _get_json(f"{PLEX_URL}/status/sessions", {"X-Plex-Token": _plex_token()})
    container = data.get("MediaContainer")
    if not isinstance(container, dict):
        raise ValueError("Plex returned no session container")
    out = []
    for m in container.get("Metadata") or []:
        duration = m.get("duration") or 0
        offset = m.get("viewOffset") or 0
        title = m.get("title") or "Something"
        if m.get("type") == "episode" and m.get("grandparentTitle"):
            title = f"{m['grandparentTitle']}: {title}"
        kind = m.get("type") if m.get("type") in ("movie", "episode") else "other"
        thumb = m.get("grandparentThumb") if kind == "episode" else m.get("thumb")
        n = len(out)
        out.append({
            # The shape other apps (Local AI, the workshop display) rely on. Add fields; don't rename these.
            "title": title[:80],
            "show": (m.get("grandparentTitle") or "")[:60] if kind == "episode" else "",
            "year": m.get("year") if kind == "movie" else None,
            "kind": kind,
            "who": ((m.get("User") or {}).get("title") or "")[:40],
            "device": ((m.get("Player") or {}).get("title") or "")[:40],
            "state": (m.get("Player") or {}).get("state") or "playing",
            "progress": round(offset * 100 / duration) if duration else 0,
            "minutes_left": round((duration - offset) / 60000) if duration else None,
            "poster": f"/api/now/poster/{n}.jpg" if thumb else None,
            "_thumb": thumb,
        })
    return out[:6]


def plex_sessions():
    return cached("plex", 15, _plex_sessions)


class Sampler:
    """Processor and memory use every 10 s for the last hour, for the sparklines."""

    def __init__(self, every=10, keep=360):
        self.every = every
        self.cpu = deque(maxlen=keep)
        self.mem = deque(maxlen=keep)
        self.temp = deque(maxlen=keep)
        self._prev = None

    def _cpu_percent(self):
        with open("/proc/stat") as f:
            parts = [int(x) for x in f.readline().split()[1:]]
        idle, total = parts[3] + parts[4], sum(parts)
        prev, self._prev = self._prev, (idle, total)
        if not prev or total == prev[1]:
            return None
        return round(100 * (1 - (idle - prev[0]) / (total - prev[1])), 1)

    @staticmethod
    def _mem():
        info = {}
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k] = int(v.split()[0])
        total, avail = info["MemTotal"], info["MemAvailable"]
        return round(100 * (total - avail) / total, 1), round(avail / 1048576, 1), round(total / 1048576, 1)

    @staticmethod
    def _temp():
        with open("/sys/class/thermal/thermal_zone0/temp") as f:
            return round(int(f.read()) / 1000, 1)

    def sample(self):
        cpu = self._cpu_percent()
        if cpu is not None:
            self.cpu.append(cpu)
        self.mem.append(self._mem()[0])
        self.temp.append(self._temp())

    def run(self):
        while True:
            try:
                self.sample()
            except Exception:
                pass
            time.sleep(self.every)

    def snapshot(self):
        try:
            _, free_gb, total_gb = self._mem()
        except Exception:
            free_gb = total_gb = None
        return {
            "cpu_series": list(self.cpu)[-90:],
            "mem_series": list(self.mem)[-90:],
            "temp_series": list(self.temp)[-90:],
            "mem_free_gb": free_gb,
            "mem_total_gb": total_gb,
        }


def disk_free_gb(path="/"):
    st = os.statvfs(path)
    return round(st.f_bavail * st.f_frsize / 1e9, 1)


def _printer_port_open(port):
    import socket
    try:
        with socket.create_connection((PRINTER_IP, port), timeout=1):
            return True
    except OSError:
        return False


def _camera_reason():
    """Why there's no picture, when the printer can say: its video port (322, "LAN Only Liveview") is closed while
    its status port (8883) answers, or it doesn't answer at all."""
    if _printer_port_open(322):
        return None
    return "liveview_off" if _printer_port_open(8883) else "printer_unreachable"


def _camera_down():
    return {"ok": False, "source": None, "sources": {}, "reason": _camera_reason()}


def _camera_body():
    try:
        with urllib.request.urlopen(f"{CAMERA}/x2d/health.json", timeout=3) as r:
            h = json.load(r)
        if not isinstance(h, dict):
            return _camera_down()
        ok = bool(h.get("ok"))
        return {"ok": ok, "source": h.get("source"), "since": h.get("since"), "reason": None if ok else _camera_reason(),
                "sources": {k: {"up": v.get("up"), "fresh": v.get("fresh")} for k, v in (h.get("sources") or {}).items()}}
    except (OSError, ValueError, AttributeError):
        return _camera_down()


def camera_health():
    """The /api/camera body: the failover service's health, plus why when there's no picture. Cached 5 s."""
    return cached("camera-health", 5, _camera_body) or _camera_down()
