"""The self-check says so when a connector update removes the OctoEverywhere camera override (issue #415)."""
import importlib.util
import os
import stat
import tempfile
import unittest
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "deploy" / "pi-hub-selfcheck.py"
spec = importlib.util.spec_from_file_location("selfcheck", SRC)
selfcheck = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selfcheck)


class CameraOverrideCheck(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def dropin(self, text):
        p = self.dir / "local-camera.conf"
        p.write_text(text)
        return str(p)

    def script(self, state, code):
        p = self.dir / "check.sh"
        p.write_text(f"#!/bin/sh\necho {state}\nexit {code}\n")
        p.chmod(p.stat().st_mode | stat.S_IXUSR)
        return str(p)

    def test_no_dropin_is_not_checked(self):
        self.assertIsNone(selfcheck.camera_override(str(self.dir / "absent.conf"), self.script("patched", 0)))

    def test_dropin_without_the_switch_is_not_checked(self):
        self.assertIsNone(selfcheck.camera_override(self.dropin("[Service]\n"), self.script("patched", 0)))

    def test_patched_passes(self):
        self.assertEqual(selfcheck.camera_override(self.dropin("OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), self.script("patched", 0)), (True, "applied"))

    def test_removed_by_an_update_fails_and_names_the_state(self):
        ok, detail = selfcheck.camera_override(self.dropin("Environment=OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), self.script("unknown", 3))
        self.assertFalse(ok)
        self.assertIn("'unknown'", detail)

    def test_a_check_that_cannot_run_is_a_failure_not_a_pass(self):
        ok, detail = selfcheck.camera_override(self.dropin("OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), str(self.dir / "missing.sh"))
        self.assertFalse(ok)
        self.assertIn("could not run", detail)


if __name__ == "__main__":
    unittest.main()
