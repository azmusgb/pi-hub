"""The release script's lifecycle on the fake Pi: gate, rollback, reports, push runner, OTA hook, test timing. The fake Pi is in
helpers_release.py; stops and concurrent runs are in test_release_recovery.py, the evidence step and manifests in test_release_shadow.py."""
import json
import os
import re
from pathlib import Path

import pytest

import helpers_release as fake_pi
# test_release_failure_evidence.py takes these from here:
from helpers_release import REDACT, ROOT, SHA, _configure_evidence, reports  # noqa: F401

release_template, release = fake_pi.release_template, fake_pi.release  # the fake Pi's fixtures


@pytest.mark.parametrize('failure', ['js', 'gate', 'install'])
def test_failed_release_preserves_app_and_supporting_files(release, failure):
    root, helper, run = release
    result = run(failure)
    assert result.returncode != 0, result.stdout + result.stderr
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'
    assert helper.read_text() == 'old helper'
    assert helper.stat().st_mode & 0o777 == 0o750
    assert (root / 'usr/local/bin/pi-status.py').read_text() == 'old status'
    assert (root / 'etc/systemd/system/pi-hub.service').read_text() == 'old unit'
    assert not (root / 'usr/local/lib/pi-hub/pi-backup-serve').exists()
    assert not (root / 'etc/systemd/system/x2d-camera-bridge.service.d/port.conf').exists()
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['status'] == ('failed' if failure == 'js' else 'rolled-back')


def test_successful_release_installs_matching_support_and_is_idempotent(release):
    root, helper, run = release
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert (root / 'opt/pi-hub/current').resolve().name == SHA[:10]
    assert helper.read_text() == (ROOT / 'deploy/pi-hub-helper.py').read_text()
    assert (root / 'etc/systemd/system/x2d-camera-bridge.service.d/port.conf').exists()
    again = run()
    assert again.returncode == 0, again.stdout + again.stderr
    assert 'already running' in again.stdout
    assert helper.exists()


def test_manual_rollback_uses_a_separate_checked_systemd_job(tmp_path, monkeypatch):
    import importlib.util
    from types import SimpleNamespace
    spec = importlib.util.spec_from_file_location("release_helper", ROOT / "deploy/pi-hub-helper.py")
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    monkeypatch.setattr(helper, "RELEASES", str(tmp_path))
    monkeypatch.setattr(helper, "CURRENT", str(tmp_path / "current"))
    target = 'b' * 10
    (tmp_path / target).mkdir()
    calls = []
    def schedule(args, **kwargs):
        calls.append(args)
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(helper.subprocess, "run", schedule)
    assert helper.rollback('../escape')['ok'] is False
    assert not calls
    assert helper.rollback(target)['ok'] is True
    assert calls[0] == ["systemd-run", "--unit=pi-hub-rollback", "--collect", "--on-active=2s",
                        "/usr/local/lib/pi-hub/pi-hub-release", target]
    monkeypatch.setattr(helper.subprocess, "run", lambda *a, **kw: SimpleNamespace(returncode=1))
    assert helper.rollback(target)['ok'] is False


def test_hub_listens_only_on_localhost_8100():
    # One home step 1: Caddy takes ports 80/443 and fronts the hub.
    deploy = Path(__file__).resolve().parents[1] / "deploy"
    unit = (deploy / "pi-hub.service").read_text()
    assert "--host 127.0.0.1 --port 8100" in unit and "CAP_NET_BIND_SERVICE" not in unit
    assert "http://127.0.0.1:8100/healthz" in (deploy / "pi-hub-release").read_text()
    assert 'HUB = "http://127.0.0.1:8100"' in (deploy / "pi-hub-selfcheck.py").read_text()


def test_release_puts_the_gate_in_front_of_the_hub(release):
    root, helper, run = release
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert (root / 'etc/caddy/Caddyfile').read_text() == (ROOT / 'deploy/caddy/Caddyfile').read_text()
    calls = (root.parent / 'calls').read_text().splitlines()
    validate = next(i for i, c in enumerate(calls) if c.startswith('caddy validate'))
    hub = next(i for i, c in enumerate(calls) if c.startswith('restart pi-hub'))
    assert validate < hub < calls.index('restart caddy')  # Caddy takes :80 only after the hub has left it


def test_failed_release_gives_back_the_old_gate_or_frees_port_80(release):
    root, helper, run = release
    result = run('gate')
    assert result.returncode != 0
    assert (root / 'etc/caddy/Caddyfile').read_text() == '# package default'
    calls = (root.parent / 'calls').read_text().splitlines()
    assert 'stop caddy' in calls[calls.index('restart caddy') + 1:]  # the old hub needs :80 back


HUB_8100 = 'http://127.0.0.1:8100/healthz'
THROUGH_CADDY = 'http://127.0.0.1/healthz'


def test_gate_release_checks_the_hub_and_the_gate(release):
    root, helper, run = release
    assert run(healthy=HUB_8100).returncode != 0  # the hub answers but the gate doesn't: not live
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'
    calls = (root.parent / 'calls')
    calls.unlink()
    result = run(healthy=f'{HUB_8100} {THROUGH_CADDY}')
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'curl ' + THROUGH_CADDY in calls.read_text().splitlines()


def test_failed_first_gate_release_recovers_to_the_hub_on_port_80(release):
    root, helper, run = release
    result = run('gate', healthy=THROUGH_CADDY)  # the previous release (no gate) answers on :80
    assert result.returncode != 0
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['status'] == 'rolled-back', result.stdout


def test_rolling_back_to_a_release_from_before_the_gate(release):
    root, helper, run = release
    result = run(kind='pregate', healthy=THROUGH_CADDY)
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (root.parent / 'calls').read_text().splitlines()
    assert calls.index('stop caddy') < calls.index('restart pi-hub pi-hub-helper x2d-camera-failover')
    assert 'restart caddy' not in calls


def test_gate_release_refuses_without_caddy(release):
    root, helper, run = release
    import shutil
    shutil.rmtree(root / 'etc/caddy')
    result = run()
    assert result.returncode != 0
    assert 'install.sh' in result.stdout + result.stderr
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'


def test_the_release_check_expects_signed_in_apis_to_refuse(monkeypatch, capsys):
    import importlib.util, json, urllib.error
    spec = importlib.util.spec_from_file_location("selfcheck", Path(__file__).resolve().parents[1] / "deploy/pi-hub-selfcheck.py")
    sc = importlib.util.module_from_spec(spec); spec.loader.exec_module(sc)
    assert "/api/drives" in sc.SIGNED_IN

    class Resp:
        status = 200
        def __init__(self, body): self.body = body
        def read(self): return self.body
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def answer(url, timeout):
        path = url[len(sc.HUB):]
        if path in sc.SIGNED_IN:
            raise urllib.error.HTTPError(url, 401, "x", {}, __import__("io").BytesIO(b'{"detail": "Sign in"}'))
        return Resp(b"js/main.js" if not path.startswith("/api/") else b"{}")
    monkeypatch.setattr(sc.urllib.request, "urlopen", answer)
    try:
        sc.main(gate=True)
    except SystemExit as e:
        out = json.loads(capsys.readouterr().out)
        assert e.code == 0, [c for c in out["checks"] if not c["ok"]]


def test_heartbeat_timer_starts_after_a_live_release(release):
    root, helper, run = release
    assert run().returncode == 0
    assert 'enable --now pi-hub-heartbeat.timer' in (root.parent / 'calls').read_text().splitlines()
    assert (root / 'usr/local/lib/pi-hub/pi-hub-heartbeat.sh').exists()


def test_heartbeat_timer_does_not_start_after_a_failed_release(release):
    root, helper, run = release
    assert run('gate').returncode != 0
    assert 'enable --now pi-hub-heartbeat.timer' not in (root.parent / 'calls').read_text().splitlines()
    assert not (root / 'usr/local/lib/pi-hub/pi-hub-heartbeat.sh').exists()  # rolled back with the release


def test_live_release_writes_a_deployed_report(release):
    root, _, run = release
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    [r] = reports(root)
    assert (r['target'], r['commit'], r['result'], r['mechanism']) == ('pi-hub', SHA, 'deployed', 'pi-hub-release')
    assert r['head'] == SHA and 'running' not in r


@pytest.mark.parametrize('failure', ['js'])
def test_test_failure_writes_a_failed_report(release, failure):
    root, _, run = release
    run(failure)
    [r] = reports(root)
    assert (r['result'], r['message']) == ('failed', 'JavaScript tests failed; nothing changed.')
    assert 'running' not in r and 'tests' not in r


# A stopped run is not a failing test: the Pi was busy (a Plex transcode, 25 Nov 2026) and the record must say which.
def test_javascript_tests_stopped_at_the_limit_say_so(release):
    root, _, run = release
    result = run('js-stopped')
    assert result.returncode != 0
    assert 'timeout 240 node --test' in (root.parent / 'calls').read_text()
    [r] = reports(root)
    assert (r['result'], r['message']) == ('failed', 'JavaScript tests ran past 240 s and were stopped; nothing changed.')
    assert (root / 'opt/pi-hub/current').resolve().name == 'previous'


def test_a_failing_javascript_test_is_named_in_the_output(release):
    root, _, run = release
    result = run('js')
    assert 'not ok 2 - the one that fails' in result.stdout, result.stdout


def test_rollback_records_the_restored_commit(release):
    root, _, run = release
    old = root / 'opt/pi-hub/releases/bbbbbbbbbb'
    (root / 'opt/pi-hub/releases/previous').rename(old)
    (root / 'opt/pi-hub/current').unlink()
    (root / 'opt/pi-hub/current').symlink_to(old)
    result = run('gate')
    assert result.returncode != 0
    [r] = reports(root)
    assert (r['result'], r['commit'], r['running']) == ('rolled-back', SHA, 'bbbbbbbbbb')
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['status'] == 'rolled-back' and log[0]['restored'] == 'bbbbbbbbbb'


def test_rollback_to_an_unnamed_release_reports_failed(release):
    root, _, run = release
    run('gate')
    [r] = reports(root)
    assert r['result'] == 'failed' and 'running' not in r


def test_reports_are_read_by_the_hub(release, tmp_path, monkeypatch):
    root, _, run = release
    run()
    os.environ['HUB_NO_SAMPLER'] = '1'
    os.environ['HUB_DB'] = str(tmp_path / 'hub.db')
    from hub import records, releases
    records._reset_memory()
    import time
    assert releases.read_inbox(time.time(), str(root / 'var/lib/pi-hub-releases/inbox')) == 1
    assert records.get('release:pi-hub')['state'] == 'live'


def test_report_never_fails_the_release(release):
    root, _, run = release
    (root / 'var/lib/pi-hub-releases').mkdir(parents=True, exist_ok=True)
    (root / 'var/lib/pi-hub-releases/inbox').write_text('not a folder')
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert "couldn't write the release report" in result.stdout
    assert (root / 'opt/pi-hub/current').resolve().name == SHA[:10]


def test_reports_keep_the_newest_ten(release):
    root, _, run = release
    inbox = root / 'var/lib/pi-hub-releases/inbox'
    inbox.mkdir(parents=True)
    for i in range(12):
        p = inbox / f'pi-hub-{i:03d}-1.json'
        p.write_text('{}')
        os.utime(p, (1000 + i, 1000 + i))
    run()
    assert len(list(inbox.glob('pi-hub-*.json'))) == 10


def test_live_release_refreshes_the_push_runner(release):
    root, _, run = release
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    incoming = root / 'usr/local/lib/pi-hub/pi-hub-release-incoming'
    assert incoming.read_text() == (ROOT / 'deploy/pi-hub-release').read_text()
    assert incoming.stat().st_mode & 0o777 == 0o755


@pytest.mark.parametrize('failure', ['js', 'gate'])
def test_failed_release_keeps_the_push_runner(release, failure):
    root, _, run = release
    incoming = root / 'usr/local/lib/pi-hub/pi-hub-release-incoming'
    incoming.write_text('old runner')
    run(failure)
    assert incoming.read_text() == 'old runner'


def test_live_release_installs_the_ota_hook(release):
    root, _, run = release
    hooks = root / 'srv/bambuhelper-smart-display.git/hooks'
    hooks.mkdir(parents=True)
    (hooks / 'post-receive').write_text('old hook')
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    hook = hooks / 'post-receive'
    assert hook.read_text() == (ROOT / 'deploy/bambuhelper-post-receive').read_text()
    assert hook.stat().st_mode & 0o777 == 0o755


def test_no_firmware_repo_no_ota_hook(release):
    root, _, run = release
    result = run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert not (root / 'srv/bambuhelper-smart-display.git').exists()
    assert "OTA publish hook" not in result.stdout


@pytest.mark.parametrize('failure', ['js', 'gate'])
def test_failed_release_keeps_the_ota_hook(release, failure):
    root, _, run = release
    hooks = root / 'srv/bambuhelper-smart-display.git/hooks'
    hooks.mkdir(parents=True)
    (hooks / 'post-receive').write_text('old hook')
    run(failure)
    assert (hooks / 'post-receive').read_text() == 'old hook'


@pytest.mark.parametrize('msg, name', [
    ('Merge pull request #109 from azmusgb/docs/c1-accepted\n\nOff-site backup accepted', 'Off-site backup accepted #109'),
    ('Off-site backup accepted (#109)', 'Off-site backup accepted #109'),
    ('Merge pull request #7 from azmusgb/x', 'Merge pull request #7 from azmusgb/x'),
    ('Fix the gate', 'Fix the gate'),
])
def test_a_version_is_named_by_its_change(release, msg, name):
    # A7 decision 4: the PR title and its number, never "Merge pull request #N from …" when GitHub gave a title.
    root, _, run = release
    run(msg=msg)
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['subject'] == name


# A34 P0: each release states its own test time; at or past the 600 s budget it still goes live and says so.
@pytest.mark.parametrize('py, js, said', [
    (412, 41, r'Tests passed in 412 s \(JS 41 s\)'),
    (598, 30, r'Tests passed in 598 s \(JS 30 s\)'),
])
def test_a_live_release_reports_its_test_time(release, py, js, said):
    root, _, run = release
    result = run(py=py, js=js)
    assert result.returncode == 0, result.stdout + result.stderr
    assert re.search(f'pi-hub: {said}\n', result.stdout), result.stdout
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['status'] == 'live'
    assert re.fullmatch(f'{said}; every page and API answered.', log[0]['message'])
    [r] = reports(root)
    assert r['message'] == log[0]['message']


def test_tests_at_the_budget_still_go_live_and_say_so(release):
    root, _, run = release
    result = run(py=600, js=41)
    assert result.returncode == 0, result.stdout + result.stderr
    said = r'Tests passed in 600 s \(JS 41 s\), tests over budget \(600 s\)'
    assert re.search(f'pi-hub: {said}\n', result.stdout), result.stdout
    assert (root / 'opt/pi-hub/current').resolve().name == SHA[:10]
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['status'] == 'live'
    assert re.fullmatch(f'{said}; every page and API answered.', log[0]['message'])


# A34 P0 decision 7: with pytest-xdist installed the Python tests run on 3 workers, one test file to a worker, and the
# message says so; without it they run in one process as before and the message has no worker count.
def _pytest_call(root):
    [call] = [c for c in (root.parent / 'calls').read_text().splitlines() if c.startswith('timeout 900 ')]
    return call.split()


def test_tests_run_on_three_workers_when_xdist_is_installed(release):
    root, _, run = release
    result = run(py=412, js=41, xdist=True)
    assert result.returncode == 0, result.stdout + result.stderr
    said = r'Tests passed in 412 s on 3 workers \(JS 41 s\)'
    assert re.search(f'pi-hub: {said}\n', result.stdout), result.stdout
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert re.fullmatch(f'{said}; every page and API answered.', log[0]['message'])
    call = _pytest_call(root)
    assert call[call.index('-n') + 1] == '3' and call[call.index('--dist') + 1] == 'loadfile'
    assert call[-1] == 'tests'


# A35 decision 13: the deployed report carries the test time as numbers, so later steps need not parse the message.
# (Without xdist it says one worker: test_tests_run_in_one_process_without_xdist; a failed report has none.)
def test_deployed_report_carries_its_test_time(release):
    root, _, run = release
    result = run(py=412, js=41, xdist=True)
    assert result.returncode == 0, result.stdout + result.stderr
    [r] = reports(root)
    assert r['tests']['python_s'] == 412 and r['tests']['js_s'] == 41, r
    assert r['tests']['workers'] == 3 and set(r['tests']) == {'python_s', 'js_s', 'workers'}


def test_tests_run_in_one_process_without_xdist(release):
    root, _, run = release
    result = run(py=412, js=41)
    assert result.returncode == 0, result.stdout + result.stderr
    assert re.search(r'pi-hub: Tests passed in 412 s \(JS 41 s\)\n', result.stdout), result.stdout
    assert 'workers' not in result.stdout
    assert reports(root)[0]['tests']['workers'] == 1
    call = _pytest_call(root)
    assert '-n' not in call and '--dist' not in call
    assert call[-6:] == ['pytest', '-q', '-p', 'no:cacheprovider', '--durations=15', 'tests']


def test_parallel_tests_over_budget_still_say_so(release):
    root, _, run = release
    result = run(py=600, js=41, xdist=True)
    assert result.returncode == 0, result.stdout + result.stderr
    said = r'Tests passed in 600 s on 3 workers \(JS 41 s\), tests over budget \(600 s\)'
    assert re.search(f'pi-hub: {said}\n', result.stdout), result.stdout


# Profiling (1 Dec 2026): a live release prints where its time went, so the push output names the critical path. It is
# a stdout line only: the record's message is matched exactly above and the hub's report schema is unchanged.
def test_a_live_release_prints_its_phase_timings(release):
    root, _, run = release
    result = run(py=412, js=41)
    assert result.returncode == 0, result.stdout + result.stderr
    m = re.search(r'pi-hub: timing: unpack (\d+)s, python tests (\d+)s, js tests (\d+)s, install and switch (\d+)s, '
                  r'restart (\d+)s, checks (\d+)s, total (\d+)s\n', result.stdout)
    assert m, result.stdout
    assert int(m[2]) == 412 and int(m[3]) == 41, m[0]
    assert all(int(x) >= 0 for x in m.groups())


def test_a_failed_release_prints_no_timing_line(release):
    root, _, run = release
    result = run('js', py=10, js=1)
    assert result.returncode != 0
    assert 'timing:' not in result.stdout


# Fail fast: the JavaScript tests (about 100 s on the Pi) are independent of the Python ones (350-450 s), so they run
# first and a JavaScript failure never pays for the Python run.
def test_a_javascript_failure_stops_before_the_python_tests_start(release):
    root, _, run = release
    result = run('js', py=10, js=1)
    assert result.returncode != 0
    calls = (root.parent / 'calls').read_text().splitlines()
    assert not [c for c in calls if c.startswith('timeout 900 ')], calls
    assert 'JavaScript tests failed' in result.stdout and 'tests failed; the running version' not in result.stdout


def test_the_javascript_tests_run_before_the_python_tests_on_a_good_release(release):
    root, _, run = release
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (root.parent / 'calls').read_text().splitlines()
    js = next(i for i, c in enumerate(calls) if c.startswith('timeout 240 '))
    py = next(i for i, c in enumerate(calls) if c.startswith('timeout 900 '))
    assert js < py, calls


# A48 (one repo): after the cutover the Pi runs a deploy-branch commit whose final paragraph ends with
# "Monorepo-Commit: <40 hex>" (tools/monorepo/deploy_branch.py, monorepo_commit()). The report carries that commit beside
# the running one; a commit without the trailer (every commit before the cutover) reports null, never its own sha.
M = '0123456789abcdef0123456789abcdef01234567'


def test_report_includes_monorepo_commit_from_trailer(release, tmp_path):
    root, _, run = release
    result = run(msg=f'Fix the gate\n\nBody line.\n\nMonorepo-Commit: {"f" * 40}\nMonorepo-Commit: {M}')
    assert result.returncode == 0, result.stdout + result.stderr
    [r] = reports(root)
    assert r['monorepo_commit'] == M and r['commit'] == SHA, 'the last trailer line of the final paragraph'
    assert 'monorepo_commit_unread' not in r
    os.environ['HUB_NO_SAMPLER'] = '1'
    os.environ['HUB_DB'] = str(tmp_path / 'hub.db')
    from hub import records, releases
    records._reset_memory()
    import time
    assert releases.read_inbox(time.time(), str(root / 'var/lib/pi-hub-releases/inbox')) == 1
    assert records.get('release:pi-hub')['detail']['monorepo_commit'] == M


@pytest.mark.parametrize('msg', [
    'Fix the gate',  # a pre-cutover commit
    'Merge pull request #7 from azmusgb/x\n\nFix the gate',
    f'Fix the gate\n\nMonorepo-Commit: {M}\n\nA later paragraph',  # not in the final paragraph
    f'Fix the gate\n\nMonorepo-Commit: {M.upper()}',  # not lowercase
    f'Fix the gate\n\nMonorepo-Commit: {M[:39]}',  # not 40 hex
    f'Fix the gate\n\nMonorepo-Commit: {M}\nMonorepo-Commit: nope',  # the last such line wins, and it is malformed
])
def test_report_monorepo_commit_null_without_trailer(release, msg):
    root, _, run = release
    result = run(msg=msg)
    assert result.returncode == 0, result.stdout + result.stderr
    [r] = reports(root)
    assert 'monorepo_commit' in r and r['monorepo_commit'] is None, r
    assert 'monorepo_commit_unread' not in r and 'unread' not in result.stdout


def test_a_failed_report_still_names_the_monorepo_commit_it_was_about(release):
    root, _, run = release
    run('js', msg=f'Fix the gate\n\nMonorepo-Commit: {M}')
    [r] = reports(root)
    assert (r['result'], r['commit'], r['monorepo_commit']) == ('failed', SHA, M)


# A read that failed is its own state: a commit message that can't be read is reported as unread, never as null (which
# says "no trailer"), and the release goes on as before.
def test_an_unreadable_commit_message_is_reported_unread_not_null(release):
    root, _, run = release
    result = run(gitlog='fail')
    assert result.returncode == 0, result.stdout + result.stderr
    assert "pi-hub: couldn't read the commit message" in result.stdout
    assert (root / 'opt/pi-hub/current').resolve().name == SHA[:10]
    [r] = reports(root)
    assert (r['result'], r['commit']) == ('deployed', SHA)
    assert 'monorepo_commit' not in r and r['monorepo_commit_unread'] is True


def test_a_failed_tail_after_a_good_git_log_is_unread_not_null(release):
    root, _, run = release
    result = run(gitlog='tail-fail', msg=f'Fix the gate\n\nMonorepo-Commit: {M}')
    assert result.returncode == 0, result.stdout + result.stderr
    assert "pi-hub: couldn't read the commit message" in result.stdout
    [r] = reports(root)
    assert 'monorepo_commit' not in r and r['monorepo_commit_unread'] is True, r


def test_an_unreadable_commit_message_leaves_a_failed_release_failed(release):
    root, _, run = release
    run('js', gitlog='fail')
    [r] = reports(root)
    assert (r['result'], r['message']) == ('failed', 'JavaScript tests failed; nothing changed.')
    assert 'monorepo_commit' not in r and r['monorepo_commit_unread'] is True


def test_a_huge_commit_message_still_reports_its_trailer(release, tmp_path):
    # Past 128 KiB one argument overflows on Linux (E2BIG); the runner passes only the message's end.
    root, _, run = release
    big = tmp_path / 'msg.txt'
    big.write_text('Fix the gate\n\n' + ('x' * 99 + '\n') * 2100 + f'\nMonorepo-Commit: {M}\n')
    assert big.stat().st_size > 200 * 1024
    result = run(msg_file=big)
    assert result.returncode == 0, result.stdout + result.stderr
    [r] = reports(root)
    assert r['monorepo_commit'] == M and 'monorepo_commit_unread' not in r
    log = json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())
    assert log[0]['subject'] == 'Fix the gate'
