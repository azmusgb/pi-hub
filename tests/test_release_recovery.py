"""Releases that go wrong on the Pi: a second release while one runs, an interrupted or stopped one, and staged files that changed
after unpacking. The fake Pi is in helpers_release.py."""
import json
import os
import time

import helpers_release as fake_pi
from helpers_release import _configure_evidence

release_template, release = fake_pi.release_template, fake_pi.release  # the fake Pi's fixtures


# --- the Pi side of the negative cases: concurrent, interrupted, and staged files that changed
def _untouched(root):
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'
    assert not list((root / 'opt/pi-hub/releases').glob('*.tmp')), 'a staging folder was left behind'
    assert not list((root / 'var/tmp').glob('pi-hub-test.*')), 'test data was left behind'


def test_a_second_release_while_one_runs_is_refused_and_changes_nothing(release):
    root, _, run = release
    result = run('locked', py=10, js=1)
    assert result.returncode == 1 and 'another release is running' in result.stdout, result.stdout
    _untouched(root)
    assert not (root / 'var/lib/pi-hub-releases/releases.json').exists() or \
        json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] != 'live'
    assert 'tests' not in (root.parent / 'calls').read_text() if (root.parent / 'calls').exists() else True


def test_an_interrupted_release_leaves_the_running_one_and_no_litter(release):
    root, _, run = release
    result = run('interrupt', py=10, js=1)
    assert result.returncode in (143, -15), (result.returncode, result.stdout, result.stderr)
    _untouched(root)
    assert 'is live' not in result.stdout
    log = root / 'var/lib/pi-hub-releases/releases.json'
    assert not log.exists() or json.loads(log.read_text())[0]['status'] != 'live'


def test_a_stale_test_folder_from_a_killed_release_is_swept_at_the_next_one(release):
    root, _, run = release
    stale = root / 'var/tmp/pi-hub-test.OLD123'
    stale.mkdir(parents=True)
    old = time.time() - 3600
    os.utime(stale, (old, old))
    fresh = root / 'var/tmp/pi-hub-test.NEW123'
    fresh.mkdir()
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert not stale.exists() and fresh.exists(), 'only a folder older than five minutes is stale'


def test_staged_files_that_changed_after_unpacking_stop_the_release(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n', staged_rc=1, staged_say='1 staged file(s) differ from the commit: hub/app.py')
    result = run(py=10, js=1)
    assert result.returncode == 1, result.stdout + result.stderr
    assert 'staged: 1 staged file(s) differ from the commit: hub/app.py' in result.stdout
    assert 'is live' not in result.stdout
    _untouched(root)
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'failed'


def test_staged_files_are_reported_as_matching_on_a_good_release(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'pi-hub: staged: 3 staged files match the commit (0 extra)' in result.stdout


def test_without_the_verifier_the_staged_check_says_it_was_skipped(release):
    root, _, run = release
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'pi-hub: staged: not re-checked against the commit (verifier not installed)' in result.stdout


def _restored(root, helper):
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'
    assert helper.read_text() == 'old helper'
    assert (root / 'usr/local/bin/pi-status.py').read_text() == 'old status'
    assert (root / 'etc/systemd/system/pi-hub.service').read_text() == 'old unit'
    assert not list((root / 'opt/pi-hub/current').parent.glob('current.new')), 'a half-made switch link was left'


def test_a_stop_while_the_new_app_starts_rolls_back_to_the_running_release(release):
    root, helper, run = release
    result = run('term-twice')
    assert result.returncode == 143, (result.returncode, result.stdout, result.stderr)
    _restored(root, helper)
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'rolled-back'


def test_a_second_stop_during_recovery_does_not_cut_the_recovery_short(release):
    root, helper, run = release
    result = run('term-in-recovery')
    assert result.returncode != 0, result.stdout + result.stderr
    _restored(root, helper)
    calls = (root.parent / 'calls').read_text().splitlines()
    assert calls.count('restart pi-status pi-hub pi-hub-helper x2d-camera-failover') == 1, calls
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'rolled-back'
