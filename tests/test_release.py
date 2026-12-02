"""Run the real release script in a temporary filesystem with fake Pi commands."""
import hashlib
import io
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import time

import pytest

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 40


PI_DIRS = ['srv', 'opt/pi-hub/releases/previous', 'var/lock',
           'usr/local/bin', 'usr/local/lib/pi-hub', 'etc/systemd/system', 'etc/caddy']
TOOLS = ['git', 'timeout', 'python3', 'mv', 'readlink']  # these need Python
REDACT = 'tools/home-mcp/src/home_mcp/redact.py'  # the redaction home-mcp uses, loaded by the runner from the live release
SHELL_TOOLS = ['systemctl', 'flock', 'sleep', 'curl', 'rsvg-convert', 'caddy']  # these only log and answer


@pytest.fixture(scope='module')
def release_template(tmp_path_factory):
    """What every release test starts from, built once: the fake Pi, the release archives and the fake commands.
    Each test gets its own copy of the Pi and its own copy of the real script."""
    base = tmp_path_factory.mktemp('release-template')
    root = base / 'pi'
    tools = base / 'bin'
    tools.mkdir()
    for directory in PI_DIRS:
        (root / directory).mkdir(parents=True, exist_ok=True)
    (root / 'opt/pi-hub/releases/previous/marker').write_text('old app')
    shared = root / 'opt/pi-hub/releases/previous' / REDACT
    shared.parent.mkdir(parents=True)
    shared.write_text((ROOT / REDACT).read_text())
    helper = root / 'usr/local/lib/pi-hub/pi-hub-helper.py'
    helper.write_text('old helper')
    helper.chmod(0o750)
    (root / 'usr/local/bin/pi-status.py').write_text('old status')
    (root / 'etc/systemd/system/pi-hub.service').write_text('old unit')
    (root / 'etc/systemd/system/x2d-camera-bridge.service').write_text('camera')
    (root / 'etc/caddy/Caddyfile').write_text('# package default')
    archives = {}
    for kind in ('gate', 'pregate'):  # pregate: a release from before the front gate (no deploy/caddy)
        archives[kind] = base / f'release-{kind}.tar'
        with tarfile.open(archives[kind], 'w') as tar:
            tar.add(ROOT / 'deploy', arcname='deploy',
                    filter=lambda t: None if kind == 'pregate' and '/caddy' in t.name else t)
            for name, body in [('tests/smoke.mjs', ''), ('hub/static/icon.svg', '<svg/>')]:
                entry = tarfile.TarInfo(name)
                entry.size = len(body)
                tar.addfile(entry, io.BytesIO(body.encode()))
    stub = tools / 'stub'
    stub.write_text('#!' + sys.executable + '\n' + r'''
import os, pathlib, shutil, sys
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
if name == 'git':
    if 'rev-parse' in args: print('a' * 40)
    elif 'archive' in args:
        if os.environ.get('FAIL') == 'archive': sys.exit(128)
        sys.stdout.buffer.write(pathlib.Path(os.environ['ARCHIVE']).read_bytes())
    elif 'log' in args and os.environ.get('MSG'): print(os.environ['MSG'])
    else: print('Test release')
elif name == 'timeout':
    if args and args[0] == '60':  # the evidence verifier's own bound: run it for real (the test suites below stay stubbed)
        import subprocess
        sys.exit(subprocess.run(args[1:]).returncode)
    with open(os.environ['CALLS'], 'a') as calls: calls.write('timeout ' + ' '.join(args) + '\n')
    if 'pytest' in args and os.environ.get('FAIL') == 'interrupt':  # the release is told to stop while the Python tests run
        import signal
        os.kill(int(os.environ['RUNNER_PID']), signal.SIGTERM)
    if 'node' in args and os.environ.get('FAIL') == 'js':
        print('ok 1 - one that passes\nnot ok 2 - the one that fails\n' + 'ok 3 - later ones\n' * 20)
        sys.exit(1)
    if 'node' in args and os.environ.get('FAIL') == 'js-stopped': sys.exit(124)  # what timeout returns when it stops a run
    if 'node' in args and os.environ.get('FAIL') == 'js-spec':  # node 23+'s default reporter
        print('\u2714 passes (0.3ms)\n\u2716 the one that fails (0.6ms)\n\u2139 fail 1\n\n\u2716 failing tests:\n\n'
              'test at tests/a.mjs:3:1\n\u2716 the one that fails (0.6ms)\n  AssertionError: 1 == 2\n\n'
              'test at tests/b.mjs:9:5\n\u2716 inner fails (0.1ms)\n  Error: token=abc123def456\n')
        sys.exit(1)
    if 'pytest' in args and os.environ.get('FAIL', '').startswith('py'):
        mode = os.environ['FAIL']
        if mode == 'py-many':
            print('\n'.join(f'FAILED tests/test_many.py::test_{i} - assert 0' for i in range(60)))
        elif mode == 'py-big':
            print('\n'.join(f'noise line {i} ' + 'x' * 80 for i in range(2000)))
            print('FAILED tests/test_big.py::test_last - assert 0')
        elif mode == 'py':
            print('....F.E\n=== short test summary info ===\n'
                  'FAILED tests/test_a.py::test_one - AssertionError: password=hunter2xyz\n'
                  'ERROR tests/test_b.py::test_two - RuntimeError: Authorization: Bearer abc123def456\n'
                  '1 failed, 5 passed, 1 error in 3.2s')
        else:  # py-unparsed: a run that failed without naming a test
            print('Fatal Python error: Segmentation fault')
        sys.exit(1)
    print('tests passed')
elif name == 'python3':
    if args == ['-c', 'import xdist']: sys.exit(0 if os.environ.get('XDIST') else 1)  # the release's xdist check
    if '--gate' in args:
        print('{"checks": []}')
        sys.exit(1 if os.environ.get('FAIL') == 'gate' else 0)
    os.execv(sys.executable, [sys.executable, *args])
elif name == 'mv':
    if args[0] == '-T': os.replace(args[1], args[2])
    else:
        args = [a for a in args if a != '-f']
        shutil.move(args[0], args[1])
elif name == 'readlink':
    p = pathlib.Path(args[-1])
    if not p.exists(): sys.exit(1)
    print(p.resolve())
''')
    stub.chmod(0o755)
    for name in TOOLS:
        (tools / name).symlink_to(stub)
    # A shell stub starts in a fraction of Python's time; the script calls these most (curl and sleep 30 times each
    # while a check waits for an address that never answers).
    sh = tools / 'shstub'
    sh.write_text(r'''#!/bin/sh
set -f
case "${0##*/}" in
systemctl)
  echo "$*" >> "$CALLS"
  if [ "$*" = daemon-reload ] && [ "$FAIL" = install ] && [ ! -e "$CALLS.failed" ]; then
    : > "$CALLS.failed"; exit 1
  fi
  if [ "$*" = "restart pi-hub pi-hub-helper x2d-camera-failover" ] && [ "$FAIL" = switch ] && [ ! -e "$CALLS.failed" ]; then
    : > "$CALLS.failed"; exit 1
  fi ;;
curl)
  for last; do :; done
  echo "curl $last" >> "$CALLS"
  [ -z "$HEALTHY" ] && exit 0
  for h in $HEALTHY; do [ "$h" = "$last" ] && exit 0; done
  exit 7 ;;
caddy)
  echo "caddy $*" >> "$CALLS" ;;
esac
# flock, sleep and rsvg-convert succeed without touching the host (flock -n refuses when another release holds the lock).
[ "${0##*/}" = flock ] && [ "$FAIL" = locked ] && exit 1
exit 0
''')
    sh.chmod(0o755)
    for name in SHELL_TOOLS:
        (tools / name).symlink_to(sh)
    return base, (ROOT / 'deploy/pi-hub-release').read_text(), archives


@pytest.fixture
def release(release_template, tmp_path):
    base, script, archives = release_template
    root = tmp_path / 'pi'
    shutil.copytree(base / 'pi', root, symlinks=True)
    (root / 'opt/pi-hub/current').symlink_to(root / 'opt/pi-hub/releases/previous')
    helper = root / 'usr/local/lib/pi-hub/pi-hub-helper.py'
    script = re.sub(r'/[a-z]+/(?:local/)?', lambda m: str(root) + m[0]
                    if m[0] in ['/srv/', '/opt/', '/var/', '/usr/local/', '/etc/'] else m[0], script)
    script = script.replace('/tmp/pi-hub-gate.json', str(tmp_path / 'gate.json'))
    script = script.replace('set -euo pipefail', 'set -euo pipefail\nexport RUNNER_PID=$$', 1)  # so a stub can signal the runner
    # The release times its tests with bash's $SECONDS (the JavaScript run first, then the Python one); each reset starts from JS_START / PY_START instead of 0,
    # so a test can say how long the tests "took" (plus the second or so they really take).
    script = script.replace('SECONDS=0', 'SECONDS=${JS_START:-0}', 1).replace('SECONDS=0', 'SECONDS=${PY_START:-0}', 1)
    runner = tmp_path / 'release'
    runner.write_text(script)
    tools = base / 'bin'

    def run(fail='', kind='gate', healthy='', msg='', py=0, js=0, xdist=False):
        env = {**os.environ, 'PATH': str(tools) + ':' + os.environ['PATH'], 'HEALTHY': healthy, 'MSG': msg,
               'PY_START': str(py), 'JS_START': str(js), 'XDIST': '1' if xdist else '',
               'ARCHIVE': str(archives[kind]), 'FAIL': fail, 'CALLS': str(tmp_path / 'calls')}
        return subprocess.run(['bash', str(runner), SHA], env=env, capture_output=True, text=True)
    return root, helper, run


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


def reports(root):
    inbox = root / 'var/lib/pi-hub-releases/inbox'
    return [json.loads(p.read_text()) for p in sorted(inbox.glob('pi-hub-*.json'))] if inbox.exists() else []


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
# The stubbed tests take a second or so, so each time may read one more than its start.
@pytest.mark.parametrize('py, js, said', [
    (412, 41, r'Tests passed in 41[23] s \(JS 4[12] s\)'),
    (598, 30, r'Tests passed in 59[89] s \(JS 3[01] s\)'),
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
    said = r'Tests passed in 60[01] s \(JS 4[12] s\), tests over budget \(600 s\)'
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
    said = r'Tests passed in 41[23] s on 3 workers \(JS 4[12] s\)'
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
    assert r['tests']['python_s'] in (412, 413) and r['tests']['js_s'] in (41, 42), r
    assert r['tests']['workers'] == 3 and set(r['tests']) == {'python_s', 'js_s', 'workers'}


def test_tests_run_in_one_process_without_xdist(release):
    root, _, run = release
    result = run(py=412, js=41)
    assert result.returncode == 0, result.stdout + result.stderr
    assert re.search(r'pi-hub: Tests passed in 41[23] s \(JS 4[12] s\)\n', result.stdout), result.stdout
    assert 'workers' not in result.stdout
    assert reports(root)[0]['tests']['workers'] == 1
    call = _pytest_call(root)
    assert '-n' not in call and '--dist' not in call
    assert call[-6:] == ['pytest', '-q', '-p', 'no:cacheprovider', '--durations=15', 'tests']


def test_parallel_tests_over_budget_still_say_so(release):
    root, _, run = release
    result = run(py=600, js=41, xdist=True)
    assert result.returncode == 0, result.stdout + result.stderr
    said = r'Tests passed in 60[01] s on 3 workers \(JS 4[12] s\), tests over budget \(600 s\)'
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
    assert int(m[2]) in (412, 413) and int(m[3]) in (41, 42), m[0]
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


# Shadow mode (docs/superpowers/specs/2026-12-01-release-validation-evidence.md): after the full validation passes the runner says
# what the off-Pi evidence verdict would have been. It never changes the release.
def _configure_evidence(root, verifier_body, staged_rc=0, staged_say='3 staged files match the commit (0 extra)'):
    v = root / 'usr/local/lib/pi-hub/pi-hub-evidence'
    v.write_text(f'#!/usr/bin/env python3\nimport sys\nif sys.argv[1] == "verify-staged":\n    print({staged_say!r}); sys.exit({staged_rc})\n' + verifier_body)
    v.chmod(0o755)
    (root / 'etc/pi-hub/validation').mkdir(parents=True, exist_ok=True)
    (root / 'etc/pi-hub/validation/policy.json').write_text('{}')
    (root / 'etc/pi-hub/validation/allowed_signers').write_text('')


def test_shadow_evidence_says_when_it_is_not_configured(release):
    root, _, run = release
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'pi-hub: evidence: not configured' in result.stdout, result.stdout


@pytest.mark.parametrize('body, verdict', [
    ('import sys\nprint(\'{"accepted": false, "reasons": ["signature does not verify"]}\')\nsys.exit(1)\n', 'rejected'),
    ('import sys\nprint("boom", file=sys.stderr)\nsys.exit(2)\n', 'rejected'),
    ('print(\'{"accepted": true, "runner": "mac-test", "reasons": []}\')\n', 'accepted'),
])
def test_shadow_evidence_never_changes_the_release(release, body, verdict):
    root, _, run = release
    _configure_evidence(root, body)
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert f'pi-hub: evidence: {verdict} (shadow; the full validation ran)' in result.stdout, result.stdout
    lines = (root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()
    assert json.loads(lines[-1])['verdict'] == verdict
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'live'


def test_a_failed_release_never_reaches_the_evidence_step(release):
    root, _, run = release
    _configure_evidence(root, 'pass\n')
    result = run('js', py=10, js=1)
    assert result.returncode != 0
    assert 'evidence:' not in result.stdout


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


def test_the_shadow_log_records_the_trust_files_it_judged_with(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    run(py=10, js=1)
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert len(entry['trust'].split()) == 2 and all(len(h) == 16 for h in entry['trust'].split()), entry


def test_the_timing_line_is_also_kept_on_the_pi(release):
    root, _, run = release
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    kept = (root / 'var/lib/pi-hub-releases/last-release-timing.txt').read_text().strip()
    assert kept.startswith('aaaaaaaaaa unpack ') and 'python tests 10s' in kept and kept.endswith('s'), kept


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


def test_evidence_written_by_a_failed_release_is_read_by_the_hub(release, tmp_path):
    root, _, run = release
    run('py')
    os.environ['HUB_NO_SAMPLER'] = '1'
    os.environ['HUB_DB'] = str(tmp_path / 'hub.db')
    from hub import records, releases
    records._reset_memory()
    assert releases.read_inbox(time.time(), str(root / 'var/lib/pi-hub-releases/inbox')) == 1
    ev = records.get('release:pi-hub')['detail']['last']['evidence']
    assert (ev['state'], ev['stage'], ev['failing_tests']) == ('read', 'tests', ['tests/test_a.py::test_one', 'tests/test_b.py::test_two'])
