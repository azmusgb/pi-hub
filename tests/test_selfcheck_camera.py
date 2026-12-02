"""The self-check says so when a connector update removes the OctoEverywhere camera override (issue #415)."""
import importlib.util
import stat
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "deploy" / "pi-hub-selfcheck.py"
spec = importlib.util.spec_from_file_location("selfcheck", SRC)
selfcheck = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selfcheck)


def dropin(tmp_path, text):
    p = tmp_path / "local-camera.conf"
    p.write_text(text)
    return str(p)


def script(tmp_path, state, code):
    p = tmp_path / "check.sh"
    p.write_text(f"#!/bin/sh\necho {state}\nexit {code}\n")
    p.chmod(p.stat().st_mode | stat.S_IXUSR)
    return str(p)


def test_no_dropin_is_not_checked(tmp_path):
    assert selfcheck.camera_override(str(tmp_path / "absent.conf"), script(tmp_path, "patched", 0)) is None


def test_dropin_without_the_switch_is_not_checked(tmp_path):
    assert selfcheck.camera_override(dropin(tmp_path, "[Service]\n"), script(tmp_path, "patched", 0)) is None


def test_patched_passes(tmp_path):
    assert selfcheck.camera_override(dropin(tmp_path, "OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), script(tmp_path, "patched", 0)) == (True, "applied")


def test_removed_by_an_update_fails_and_names_the_state(tmp_path):
    ok, detail = selfcheck.camera_override(dropin(tmp_path, "Environment=OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), script(tmp_path, "unknown", 3))
    assert not ok
    assert "'unknown'" in detail


def test_a_check_that_cannot_run_is_a_failure_not_a_pass(tmp_path):
    ok, detail = selfcheck.camera_override(dropin(tmp_path, "OCTO_BAMBU_CAMERA_OVERRIDE=on\n"), str(tmp_path / "missing.sh"))
    assert not ok
    assert "could not run" in detail
