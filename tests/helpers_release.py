"""The fake Pi the release tests share: the `release` fixture runs the real release script (deploy/pi-hub-release) in a temporary
filesystem with fake Pi commands. Used by test_release.py (the lifecycle), test_release_recovery.py (stops, concurrent runs, staged
files) and test_release_shadow.py (the evidence step and the trust manifest)."""
import functools
import io
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

import pytest

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 40


def _bash_major(path):
    try:
        out = subprocess.run([path, '-c', 'echo "${BASH_VERSINFO[0]}"'], capture_output=True, text=True, timeout=10)
        return int(out.stdout.strip()) if out.returncode == 0 else 0
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return 0


@functools.lru_cache(maxsize=None)
def release_bash():
    """The bash the release script runs under in these tests: the Pi's is 5.x, where a bare `local x` is unset under `set -u`
    (macOS's /bin/bash 3.2 treats it as empty and hides that defect). PI_HUB_TEST_BASH names one; otherwise the usual places.
    Refuses a bash older than 5 instead of running the release tests under different semantics."""
    named = os.environ.get('PI_HUB_TEST_BASH')
    found = [named] if named else [c for c in ('/opt/homebrew/bin/bash', '/usr/local/bin/bash', shutil.which('bash'), '/bin/bash') if c]
    for path in found:
        if _bash_major(path) >= 5:
            return path
    raise RuntimeError('the release tests need bash 5 or newer (the Pi runs 5.x; macOS ships 3.2): install one (brew install bash) '
                       f'and set PI_HUB_TEST_BASH if it is not on the usual path; looked at {found}')


PI_DIRS = ['srv', 'opt/pi-hub/releases/previous', 'var/lock',
           'usr/local/bin', 'usr/local/lib/pi-hub', 'etc/systemd/system', 'etc/caddy']
TOOLS = ['git', 'timeout', 'python3', 'mv', 'readlink']  # these need Python
REDACT = 'tools/home-mcp/src/home_mcp/redact.py'  # the redaction home-mcp uses, loaded by the runner from the live release
SHELL_TOOLS = ['systemctl', 'flock', 'sleep', 'curl', 'rsvg-convert', 'caddy', 'tail']  # these only log and answer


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
    shadow = os.environ.get('SHADOW', '')
    if shadow == 'no-ref' and any('refs/evidence' in a for a in args): sys.exit(1)  # no evidence was pushed for this commit
    if shadow == 'no-blob' and 'cat-file' in args and '-e' in args: sys.exit(1)  # the ref exists but holds no evidence.json
    if 'rev-parse' in args: print('a' * 40)
    elif 'archive' in args:
        if os.environ.get('FAIL') == 'archive': sys.exit(128)
        sys.stdout.buffer.write(pathlib.Path(os.environ['ARCHIVE']).read_bytes())
    elif 'log' in args and os.environ.get('GITLOG') == 'fail': sys.exit(128)  # the commit message can't be read
    elif 'log' in args and os.environ.get('MSG_FILE'):  # a message too big for an environment variable on Linux
        sys.stdout.write(pathlib.Path(os.environ['MSG_FILE']).read_text())
    elif 'log' in args and os.environ.get('MSG'): print(os.environ['MSG'])
    else: print('Test release')
elif name == 'timeout':
    if args and args[0] == '60':  # the evidence verifier's own bound: run it for real (the test suites below stay stubbed)
        import subprocess
        sys.exit(subprocess.run(args[1:]).returncode)
    with open(os.environ['CALLS'], 'a') as calls: calls.write('timeout ' + ' '.join(args) + '\n')
    if 'pytest' in args and os.environ.get('PYTEST_TAKES'):  # a busy machine: the Python tests' stub is slow to finish
        import time
        time.sleep(float(os.environ['PYTEST_TAKES']))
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
  fi
  # The release is told to stop while the new app starts, and again while it restores the old one.
  if [ "$*" = "restart pi-hub pi-hub-helper x2d-camera-failover" ] && [ "$FAIL" = term-twice ]; then
    kill -TERM "$RUNNER_PID"
  fi
  if [ "$*" = daemon-reload ] && [ "$FAIL" = term-in-recovery ] && [ ! -e "$CALLS.failed" ]; then
    : > "$CALLS.failed"; kill -TERM "$RUNNER_PID"; exit 1
  fi
  if [ "$*" = daemon-reload ] && [ "$FAIL" = term-in-recovery ] && [ -e "$CALLS.failed" ]; then
    kill -HUP "$RUNNER_PID"
  fi ;;
curl)
  for last; do :; done
  echo "curl $last" >> "$CALLS"
  [ -z "$HEALTHY" ] && exit 0
  for h in $HEALTHY; do [ "$h" = "$last" ] && exit 0; done
  exit 7 ;;
caddy)
  echo "caddy $*" >> "$CALLS" ;;
tail)  # the commit message pipeline's second stage: it can fail after git log succeeded
  if [ "$GITLOG" = tail-fail ] && [ "$1" = -c ]; then cat > /dev/null; exit 1; fi
  PATH=/usr/bin:/bin exec tail "$@" ;;
esac
# flock, sleep and rsvg-convert succeed without touching the host (flock -n refuses when another release holds the lock).
[ "${0##*/}" = flock ] && [ "$FAIL" = locked ] && exit 1
exit 0
''')
    sh.chmod(0o755)
    for name in SHELL_TOOLS:
        (tools / name).symlink_to(sh)
    return base, (ROOT / 'deploy/pi-hub-release').read_text(), archives


def _freeze_test_clock(script):
    """The release times its tests with bash's $SECONDS (the JavaScript run first, then the Python one); each reset
    starts from JS_START / PY_START instead of 0, so a test can say how long the tests "took". Unset first, $SECONDS is a
    plain variable: the clock stands still, so a busy machine (the stubs crossing a second boundary) cannot add a second
    to what the release reads back. Any other number of resets, or one written differently, stops the fixture."""
    resets = re.findall(r'\bSECONDS=\S*', script)
    if resets != ['SECONDS=0', 'SECONDS=0']:
        raise AssertionError(f'the release resets $SECONDS as {resets}, not twice to 0; update this fixture')
    script = (script.replace('SECONDS=0', 'unset SECONDS; SECONDS=${JS_START:-0}', 1)
              .replace('SECONDS=0', 'unset SECONDS; SECONDS=${PY_START:-0}', 1))
    if re.findall(r'\bSECONDS=\S*', script) != ['SECONDS=${JS_START:-0}', 'SECONDS=${PY_START:-0}']:
        raise AssertionError('a $SECONDS reset was left unfrozen; update this fixture')
    return script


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
    script = _freeze_test_clock(script)
    runner = tmp_path / 'release'
    runner.write_text(script)
    tools = base / 'bin'

    def run(fail='', kind='gate', healthy='', msg='', py=0, js=0, xdist=False, pytest_takes=0, shadow='', gitlog='',
            msg_file=''):
        env = {**os.environ, 'PATH': str(tools) + ':' + os.environ['PATH'], 'HEALTHY': healthy, 'MSG': msg,
               'GITLOG': gitlog, 'MSG_FILE': str(msg_file),
               'PY_START': str(py), 'JS_START': str(js), 'XDIST': '1' if xdist else '',
               'PYTEST_TAKES': str(pytest_takes or ''),
               'ARCHIVE': str(archives[kind]), 'FAIL': fail, 'SHADOW': shadow, 'CALLS': str(tmp_path / 'calls')}
        return subprocess.run([release_bash(), str(runner), SHA], env=env, capture_output=True, text=True)
    return root, helper, run


def reports(root):
    inbox = root / 'var/lib/pi-hub-releases/inbox'
    return [json.loads(p.read_text()) for p in sorted(inbox.glob('pi-hub-*.json'))] if inbox.exists() else []



# Shadow mode (docs/superpowers/specs/2026-12-01-release-validation-evidence.md): after the full validation passes the runner says
# what the off-Pi evidence verdict would have been. It never changes the release.
def _configure_evidence(root, verifier_body, staged_rc=0, staged_say='3 staged files match the commit (0 extra)', manifest_rc=None):
    v = root / 'usr/local/lib/pi-hub/pi-hub-evidence'
    real = ROOT / 'deploy/pi-hub-evidence'  # the manifest subcommand is the real one: it only hashes files
    manifest = (f'sys.exit({manifest_rc})' if manifest_rc is not None  # a manifest that cannot be made
                else f'sys.exit(subprocess.call([sys.executable, {str(real)!r}] + sys.argv[1:]))')
    v.write_text('#!/usr/bin/env python3\nimport subprocess, sys\n'
                 f'if sys.argv[1] == "manifest": {manifest}\n'
                 f'if sys.argv[1] == "verify-staged":\n    print({staged_say!r}); sys.exit({staged_rc})\n' + verifier_body)
    v.chmod(0o755)
    (v.parent / 'pi-hub-release-incoming').write_text('#!/bin/bash\n')  # the installed runner, which the manifest lists
    (root / 'etc/pi-hub/validation').mkdir(parents=True, exist_ok=True)
    (root / 'etc/pi-hub/validation/policy.json').write_text('{}')
    (root / 'etc/pi-hub/validation/allowed_signers').write_text('')
