"""Failure evidence from the real release script (deploy/pi-hub-release), on the fake Pi of test_release.py."""
import hashlib
import json
import os
import time

import pytest

from tests import test_release as fake_pi
from tests.test_release import REDACT, SHA, _configure_evidence, reports

release_template, release = fake_pi.release_template, fake_pi.release  # the fake Pi's fixtures


# --- failure evidence: a failed release says why in a bounded JSON file beside the record, and its report points at it
# (D1 + D7: the deploy writes its release:<target> record; A35: evidence is a reference with a digest, the body stays at
# its source). Writing it never changes whether a release passes or fails.

def _evidence(root):
    """The one evidence file and the report that points at it."""
    [path] = sorted((root / 'var/lib/pi-hub-releases/failures').glob('pi-hub-*.json'))
    [r] = reports(root)
    assert r['evidence'] == {'file': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}, r
    assert path.stat().st_mode & 0o777 == 0o644
    return json.loads(path.read_text())


def test_failed_python_tests_leave_evidence_naming_them(release):
    root, _, run = release
    result = run('py', py=300, js=40)
    assert result.returncode == 1, result.stdout + result.stderr
    ev = _evidence(root)
    assert (ev['schema'], ev['target'], ev['sha'], ev['stage'], ev['exit_code']) == (
        'release-failure.v1', 'pi-hub', SHA, 'tests', 1)
    assert ev['failing_tests'] == ['tests/test_a.py::test_one', 'tests/test_b.py::test_two']
    assert ev['failing_tests_total'] == 2 and 'failing_tests_reason' not in ev
    assert 'FAILED tests/test_a.py::test_one' in ev['log_tail'] and '1 failed, 5 passed' in ev['log_tail']
    assert 'hunter2xyz' not in ev['log_tail'] and 'abc123def456' not in ev['log_tail'] and '[redacted]' in ev['log_tail']
    assert ev['rollback'] == {'attempted': False, 'ok': None}
    assert ev['timings']['python_s'] in (300, 301) and ev['timings']['js_s'] in (40, 41) and 'total_s' in ev['timings']
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'failed'
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'


@pytest.mark.parametrize('failure, named', [
    ('js', ['the one that fails']),  # TAP, the reporter of older node
    ('js-spec', ['tests/a.mjs::the one that fails', 'tests/b.mjs::inner fails']),
])
def test_failed_javascript_tests_leave_evidence_naming_them(release, failure, named):
    root, _, run = release
    assert run(failure).returncode == 1
    ev = _evidence(root)
    assert (ev['stage'], ev['exit_code'], ev['failing_tests'], ev['failing_tests_total']) == ('tests', 1, named, len(named))
    assert 'abc123def456' not in ev['log_tail']


def test_failing_tests_are_capped_at_fifty_with_the_total_kept(release):
    root, _, run = release
    run('py-many')
    ev = _evidence(root)
    assert len(ev['failing_tests']) == 50 and ev['failing_tests_total'] == 60
    assert ev['failing_tests'][0] == 'tests/test_many.py::test_0'


def test_a_log_tail_is_bounded_and_keeps_the_end(release):
    root, _, run = release
    run('py-big')
    ev = _evidence(root)
    assert len(ev['log_tail'].encode()) <= 4096 and ev['log_tail'].rstrip().endswith('test_last - assert 0')
    assert ev['failing_tests'] == ['tests/test_big.py::test_last']


# A failed run whose log names no test is "not known", never an empty list that reads as "none failed".
@pytest.mark.parametrize('failure, exit_code', [('py-unparsed', 1), ('js-stopped', 124)])
def test_unparsed_failures_are_null_with_a_reason_not_an_empty_list(release, failure, exit_code):
    root, _, run = release
    run(failure)
    ev = _evidence(root)
    assert ev['exit_code'] == exit_code and ev['failing_tests'] is None and ev['failing_tests_total'] is None
    assert ev['failing_tests_reason']


def test_without_the_shared_redaction_no_log_tail_is_kept(release):
    root, _, run = release
    (root / 'opt/pi-hub/releases/previous' / REDACT).unlink()
    assert run('py').returncode == 1
    ev = _evidence(root)
    assert ev['log_tail'] is None and 'redact' in ev['log_tail_reason']
    assert ev['failing_tests'] == ['tests/test_a.py::test_one', 'tests/test_b.py::test_two']


def test_an_unpack_failure_is_the_fetch_stage(release):
    root, _, run = release
    assert run('archive').returncode == 1
    ev = _evidence(root)
    assert (ev['stage'], ev['failing_tests']) == ('fetch', None) and ev['failing_tests_reason']


def test_staged_files_that_changed_are_the_fetch_stage_with_the_verifier_s_words(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n', staged_rc=1, staged_say='1 staged file(s) differ from the commit: hub/app.py')
    assert run(py=10, js=1).returncode == 1
    ev = _evidence(root)
    assert (ev['stage'], ev['exit_code']) == ('fetch', 1) and 'hub/app.py' in ev['log_tail']


@pytest.mark.parametrize('failure, stage, said', [
    ('install', 'install', 'systemctl daemon-reload'),
    ('switch', 'switch', 'systemctl restart pi-hub pi-hub-helper x2d-camera-failover'),
    ('gate', 'health', 'self-check'),
])
def test_a_failure_after_the_tests_names_its_stage_and_the_rollback(release, failure, stage, said):
    root, _, run = release
    assert run(failure).returncode != 0
    ev = _evidence(root)
    assert (ev['stage'], ev['failing_tests']) == (stage, None) and 'passed' in ev['failing_tests_reason']
    assert said in ev['log_tail'], ev['log_tail']
    assert ev['rollback'] == {'attempted': True, 'ok': True}
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'


def test_a_rollback_that_fails_is_recorded_as_failed(release):
    root, _, run = release
    result = run('gate', healthy='http://nowhere/')  # neither the new release nor the old one answers
    assert result.returncode != 0
    ev = _evidence(root)
    assert ev['stage'] == 'health' and ev['rollback'] == {'attempted': True, 'ok': False}
    assert 'health address' in ev['log_tail']


def test_a_live_release_writes_no_evidence(release):
    root, _, run = release
    assert run(py=10, js=1).returncode == 0
    assert not (root / 'var/lib/pi-hub-releases/failures').exists()
    assert 'evidence' not in reports(root)[0]


def test_evidence_that_cannot_be_written_never_changes_the_release(release):
    root, _, run = release
    (root / 'var/lib/pi-hub-releases').mkdir(parents=True, exist_ok=True)
    (root / 'var/lib/pi-hub-releases/failures').write_text('not a folder')
    result = run('py')
    assert result.returncode == 1
    assert "couldn't write the failure evidence" in result.stdout, result.stdout
    [r] = reports(root)
    assert r['result'] == 'failed' and r['message'] == 'Tests failed; nothing changed.' and 'evidence' not in r


def test_evidence_keeps_the_newest_ten(release):
    root, _, run = release
    kept = root / 'var/lib/pi-hub-releases/failures'
    kept.mkdir(parents=True)
    for i in range(12):
        p = kept / f'pi-hub-{"c" * 10}-{i:03d}.json'
        p.write_text('{}')
        os.utime(p, (1000 + i, 1000 + i))
    run('py')
    names = sorted(p.name for p in kept.glob('pi-hub-*.json'))
    assert len(names) == 10 and f'pi-hub-{"c" * 10}-000.json' not in names


def test_a_tmp_left_by_a_writer_killed_mid_write_is_removed(release):
    # timeout 60 can kill the writer between its write and os.replace; the release lock is held, so any tmp is stale
    root, _, run = release
    kept = root / 'var/lib/pi-hub-releases/failures'
    kept.mkdir(parents=True)
    stale = kept / f'pi-hub-{"c" * 10}-1.json.tmp'
    stale.write_text('{"half')
    run('py')
    assert not stale.exists()
    assert not list(kept.glob('*.tmp')) and len(list(kept.glob('pi-hub-*.json'))) == 1


def test_evidence_written_by_a_failed_release_is_read_by_the_hub(release, tmp_path, monkeypatch):
    root, _, run = release
    run('py')
    monkeypatch.setenv('HUB_NO_SAMPLER', '1')
    monkeypatch.setenv('HUB_DB', str(tmp_path / 'hub.db'))
    from hub import records, releases
    records._reset_memory()
    assert releases.read_inbox(time.time(), str(root / 'var/lib/pi-hub-releases/inbox')) == 1
    ev = records.get('release:pi-hub')['detail']['last']['evidence']
    assert (ev['state'], ev['stage'], ev['failing_tests']) == ('read', 'tests', ['tests/test_a.py::test_one', 'tests/test_b.py::test_two'])
