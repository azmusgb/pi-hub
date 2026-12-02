#!/usr/bin/env python3
"""Behaviour tests for the patched bambuwebcamhelper.py. Run ON THE PI with the connector's python:
    PYTHONPATH=/home/bjrmc/octoeverywhere /home/bjrmc/octoeverywhere-env/bin/python3 test_override.py [patched-file]
It loads the patched file next to the installed connector without touching the installed copy."""
import http.server
import importlib
import json
import logging
import os
import sys
import threading
import time
import unittest
from types import SimpleNamespace
from pathlib import Path

PATCHED = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else Path(__file__).with_name("bambuwebcamhelper.patched.py")
importlib.import_module("bambu_octoeverywhere")  # the installed package gives the relative imports a home


def load():
    src = PATCHED.read_text()
    mod = type(sys)("bambu_octoeverywhere.bambuwebcamhelper_patched")
    setattr(mod, "__package__", "bambu_octoeverywhere")
    setattr(mod, "__file__", str(PATCHED))
    sys.modules[mod.__name__] = mod
    exec(compile(src, str(PATCHED), "exec"), mod.__dict__)
    return mod


ENV = ("OCTO_BAMBU_CAMERA_OVERRIDE", "OCTO_BAMBU_CAMERA_SNAPSHOT_URL", "OCTO_BAMBU_CAMERA_STREAM_URL", "OCTO_BAMBU_CAMERA_HEALTH_URL")
SNAP, STREAM = "http://127.0.0.1:1/hd.jpg", "http://127.0.0.1:1/stream.mjpg"


class Health(http.server.BaseHTTPRequestHandler):
    body = {"ok": True, "ffmpegRunning": True, "frameAgeMs": 100}

    def do_GET(self):
        data = json.dumps(Health.body).encode()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class OverrideTests(unittest.TestCase):
    def helper(self, **env):
        for k in ENV:
            os.environ.pop(k, None)
        os.environ.update(env)
        h = load().BambuWebcamHelper(logging.getLogger("t"), None)
        setattr(h, "_GetStreamingUrl", lambda: "rtsps://printer/native")
        return h

    def item(self, h):
        items = h.GetWebcamConfig()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].Name, "Bambu Cam")
        return items[0]

    def test_off_by_default_is_upstream(self):
        i = self.item(self.helper())
        self.assertEqual((i.SnapshotUrl, i.StreamUrl), (None, "rtsps://printer/native"))

    def test_urls_without_the_switch_do_nothing(self):
        i = self.item(self.helper(OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP, OCTO_BAMBU_CAMERA_STREAM_URL=STREAM))
        self.assertEqual(i.StreamUrl, "rtsps://printer/native")

    def test_on_with_bad_urls_stays_native(self):
        h = self.helper(OCTO_BAMBU_CAMERA_OVERRIDE="on", OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP)
        self.assertFalse(h.OverrideEnabled)
        self.assertEqual(self.item(h).StreamUrl, "rtsps://printer/native")

    def test_on_uses_configured_urls_and_keeps_name_and_index(self):
        i = self.item(self.helper(OCTO_BAMBU_CAMERA_OVERRIDE="on", OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP, OCTO_BAMBU_CAMERA_STREAM_URL=STREAM))
        self.assertEqual((i.SnapshotUrl, i.StreamUrl), (SNAP, STREAM))

    def test_health_fallback_after_grace(self):
        srv = http.server.HTTPServer(("127.0.0.1", 0), Health)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
        try:
            h = self.helper(OCTO_BAMBU_CAMERA_OVERRIDE="on", OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP, OCTO_BAMBU_CAMERA_STREAM_URL=STREAM,
                            OCTO_BAMBU_CAMERA_HEALTH_URL=base + "/h")
            self.assertEqual(self.item(h).StreamUrl, STREAM)
            Health.body = {"ok": True, "ffmpegRunning": True, "frameAgeMs": 60000}   # stale frames: unhealthy
            setattr(h, "OverrideCheckedSec", 0.0)
            self.assertEqual(self.item(h).StreamUrl, STREAM, "inside the 20 s grace the override stays")
            setattr(h, "OverrideBadSinceSec", time.time() - 25)
            setattr(h, "OverrideCheckedSec", 0.0)
            self.assertEqual(self.item(h).StreamUrl, "rtsps://printer/native")
            Health.body = {"ok": True, "ffmpegRunning": True, "frameAgeMs": 100}
            setattr(h, "OverrideCheckedSec", 0.0)
            self.assertEqual(self.item(h).StreamUrl, STREAM, "recovers when the source is healthy again")
        finally:
            Health.body = {"ok": True, "ffmpegRunning": True, "frameAgeMs": 100}
            srv.shutdown()

    def test_unreachable_health_url_counts_as_unhealthy(self):
        h = self.helper(OCTO_BAMBU_CAMERA_OVERRIDE="on", OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP, OCTO_BAMBU_CAMERA_STREAM_URL=STREAM,
                        OCTO_BAMBU_CAMERA_HEALTH_URL="http://127.0.0.1:1/h")
        self.assertEqual(self.item(h).StreamUrl, STREAM)
        setattr(h, "OverrideBadSinceSec", time.time() - 25)
        setattr(h, "OverrideCheckedSec", 0.0)
        self.assertEqual(self.item(h).StreamUrl, "rtsps://printer/native")


FAKE_CLIENT = SimpleNamespace(Get=lambda: SimpleNamespace(GetState=lambda: SimpleNamespace(IsPrinting=lambda _: True)))


class KeepAliveTests(unittest.TestCase):
    def helper(self, on=True, health=""):
        for k in ENV:
            os.environ.pop(k, None)
        if on:
            os.environ.update(OCTO_BAMBU_CAMERA_OVERRIDE="on", OCTO_BAMBU_CAMERA_SNAPSHOT_URL=SNAP, OCTO_BAMBU_CAMERA_STREAM_URL=STREAM)
        if health:
            os.environ["OCTO_BAMBU_CAMERA_HEALTH_URL"] = health
        mod = load()
        setattr(mod, "BambuClient", FAKE_CLIENT)
        return mod.BambuWebcamHelper(logging.getLogger("t"), None)

    def test_keep_alive_unchanged_without_a_native_capture(self):
        self.assertTrue(self.helper(on=False).ShouldQuickCamStreamKeepRunning())
        self.assertTrue(self.helper().ShouldQuickCamStreamKeepRunning())

    def test_only_native_urls_mark_a_native_capture(self):
        h = self.helper()
        h.OnQuickCamStreamStart(STREAM)
        self.assertFalse(h.NativeCaptureStarted)
        h.OnQuickCamStreamStart("rtsps://printer/native")
        self.assertTrue(h.NativeCaptureStarted)

    def test_native_capture_ends_once_the_source_is_back_then_keep_alive_resumes(self):
        h = self.helper()          # no health URL: the source counts as usable
        h.OnQuickCamStreamStart("rtsps://printer/native")
        self.assertFalse(h.ShouldQuickCamStreamKeepRunning(), "the native capture must be allowed to end")
        self.assertFalse(h.ShouldQuickCamStreamKeepRunning(), "every capture asking in the window ends, not just the first")
        setattr(h, "NativeEndWindowSec", time.time() - 1)
        self.assertTrue(h.ShouldQuickCamStreamKeepRunning(), "after the window the normal keep-alive resumes")
        self.assertFalse(h.NativeCaptureStarted)

    def test_native_capture_is_kept_while_the_source_is_still_down(self):
        h = self.helper(health="http://127.0.0.1:1/h")
        self.assertTrue(h._IsOverrideUsable())        # inside the 20 s grace
        h.OnQuickCamStreamStart("rtsps://printer/native")
        setattr(h, "OverrideBadSinceSec", time.time() - 25)
        setattr(h, "OverrideCheckedSec", time.time())
        self.assertTrue(h.ShouldQuickCamStreamKeepRunning(), "during an outage the native capture is the fallback")


if __name__ == "__main__":
    unittest.main()
