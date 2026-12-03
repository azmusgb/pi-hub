"""Shadow mode and the attempt manifest (docs/superpowers/specs/2026-12-01-release-validation-evidence.md): what the runner says
about the off-Pi evidence verdict, and the trust-file hashes it keeps. The fake Pi is in helpers_release.py."""
import hashlib
import json
import re
import subprocess

import pytest

import helpers_release as fake_pi
from helpers_release import SHA, _configure_evidence

release_template, release = fake_pi.release_template, fake_pi.release  # the fake Pi's fixtures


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


def test_the_shadow_log_records_the_trust_files_it_judged_with(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    run(py=10, js=1)
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert len(entry['trust'].split()) == 2 and all(len(h) == 16 for h in entry['trust'].split()), entry


def test_the_timing_line_is_also_kept_on_the_pi(release):
    root, _, run = release
    result = run(py=10, js=1, pytest_takes=1.2)  # under load the stubbed Python tests cross a second boundary
    assert result.returncode == 0, result.stdout + result.stderr
    kept = (root / 'var/lib/pi-hub-releases/last-release-timing.txt').read_text().strip()
    assert kept.startswith('aaaaaaaaaa unpack ') and 'python tests 10s' in kept and kept.endswith('s'), kept


def test_the_release_keeps_full_hashes_of_the_trust_files_it_judged_with(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert entry['evidence_commit'] == SHA
    assert re.fullmatch(r'a{40}\.[A-Za-z0-9]{8}\.sha256', entry['manifest']), entry
    kept = root / 'var/lib/pi-hub-releases/manifests' / entry['manifest']
    lines = kept.read_text().splitlines()
    assert len(lines) == 6, lines
    assert all(re.fullmatch(r'[0-9a-f]{64}  \S+', l) for l in lines), lines
    names = [l.split('  ', 1)[1].rsplit('/', 1)[-1] for l in lines]
    assert names == ['pi-hub-evidence', 'release', 'policy.json', 'allowed_signers', 'evidence.json', 'evidence.json.sig'], names
    assert lines[1].split('  ', 1)[0] == hashlib.sha256((root.parent / 'release').read_bytes()).hexdigest()
    assert lines[4].split('  ', 1)[1] == 'evidence.json'
    assert lines[5].split('  ', 1)[1] == 'evidence.json.sig'
    assert not list(kept.parent.glob('*.new.*')), 'a half-written manifest was left'


def test_the_shadow_line_binds_the_observation_to_the_evidence_and_trust_inputs(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    (root / 'etc/pi-hub/validation/policy.json').write_text('{"version": 7}')
    assert run(py=10, js=1).returncode == 0
    base = root / 'var/lib/pi-hub-releases'
    entry = json.loads((base / 'evidence-shadow.jsonl').read_text().splitlines()[-1])
    b, raw = entry['binding'], (base / 'manifests' / entry['manifest']).read_bytes()
    lines = [l.split('  ')[0] for l in raw.decode().splitlines()]
    assert entry['verdict'] == 'accepted' and entry['trust'] and entry['evidence_commit'] == SHA  # the existing fields stay
    assert b == {'schema': 2, 'candidate_sha': SHA, 'candidate_tree': b['candidate_tree'], 'evidence_commit': SHA,
                 'evidence_sha256': lines[4], 'evidence_sig_sha256': lines[5], 'verifier_sha256': lines[0], 'runner_sha256': lines[1],
                 'policy_version': 7, 'policy_sha256': lines[2], 'signers_sha256': lines[3],
                 'manifest_sha256': hashlib.sha256(raw).hexdigest(), 'attempt_id': entry['manifest'][:-len('.sha256')],
                 'full_validation': 'passed'}
    assert re.fullmatch(r'[0-9a-f]{40}', b['candidate_tree'])
    assert b['policy_sha256'] == hashlib.sha256(b'{"version": 7}').hexdigest()


def test_a_shadow_line_without_a_manifest_carries_no_binding(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    (root / 'var/lib/pi-hub-releases').mkdir(parents=True, exist_ok=True)
    (root / 'var/lib/pi-hub-releases/manifests').write_text('in the way')
    assert run(py=10, js=1).returncode == 0
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert entry['manifest'] is None and 'binding' not in entry


def test_a_manifest_that_cannot_be_written_is_said_and_never_stops_the_release(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    (root / 'var/lib/pi-hub-releases/manifests').parent.mkdir(parents=True, exist_ok=True)
    (root / 'var/lib/pi-hub-releases/manifests').write_text('in the way')  # mkdir -p fails on a file
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "evidence: couldn't write the trust manifest" in result.stdout, result.stdout
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert entry['manifest'] is None


def test_changed_trust_inputs_are_not_attributed_to_the_verdict(release):
    root, _, run = release
    _configure_evidence(root, 'from pathlib import Path\nPath(sys.argv[sys.argv.index("--policy") + 1]).write_text("changed")\nprint("{}")\n')
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "evidence: couldn't write the trust manifest" in result.stdout
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert entry['manifest'] is None and entry['trust'] == '', entry
    assert not list((root / 'var/lib/pi-hub-releases/manifests').glob('*'))


def test_failed_manifest_publication_removes_partial_file(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n')
    # Force only manifest publication to fail; the release's other moves still work.
    runner = root.parent / 'release'
    script = runner.read_text()
    target = 'mv -T "$tmp" "$folder/$name"'
    assert target in script
    runner.write_text(script.replace(target, 'false', 1))
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "evidence: couldn't write the trust manifest" in result.stdout
    assert not list((root / 'var/lib/pi-hub-releases/manifests').glob('*'))


def test_retried_release_keeps_both_attempt_manifests(release):
    root, _, run = release
    _configure_evidence(root, 'print("{}")\n', staged_rc=1)
    first = run(py=10, js=1)
    assert first.returncode != 0
    _configure_evidence(root, 'print("{}")\n')
    second = run(py=10, js=1)
    assert second.returncode == 0, second.stdout + second.stderr
    entries = [json.loads(line) for line in (root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()]
    assert len(entries) == 2
    names = [e['manifest'] for e in entries]
    assert all(names) and len(set(names)) == 2
    assert all((root / 'var/lib/pi-hub-releases/manifests' / n).is_file() for n in names)


def test_missing_signature_does_not_create_a_manifest_of_an_empty_placeholder(release):
    root, _, run = release
    _configure_evidence(root, 'import sys\nsys.exit(1)\n')
    runner = root.parent / 'release'
    script = runner.read_text()
    target = 'git --git-dir="$REPO" cat-file blob "$ev_commit:evidence.json.sig"'
    assert target in script
    runner.write_text(script.replace(target, 'false', 1))
    result = run(py=10, js=1)
    assert result.returncode == 0, result.stdout + result.stderr
    entry = json.loads((root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').read_text().splitlines()[-1])
    assert entry['verdict'] == 'rejected' and entry['manifest'] is None, entry



def test_the_release_tests_run_under_the_shell_semantics_the_pi_has():
    """The release script is `set -euo pipefail`. On the Pi's bash 5 a bare `local x` is unset, and expanding it aborts the shell:
    macOS's bash 3.2 would not, which is how a release-aborting defect once passed every test. Refuse such a shell here."""
    shell = fake_pi.release_bash()
    major = subprocess.run([shell, '-c', 'echo "${BASH_VERSINFO[0]}"'], capture_output=True, text=True).stdout.strip()
    assert int(major) >= 5, (shell, major)
    probe = subprocess.run([shell, '-c', 'set -euo pipefail; f() { local x; : "$x"; }; f'], capture_output=True, text=True)
    assert probe.returncode != 0 and 'unbound variable' in probe.stderr, (shell, probe)


def _evidence_ref_missing(root, run):
    _configure_evidence(root, 'print("{}")\n')
    return run(py=10, js=1, shadow='no-ref'), 'evidence: none pushed'


def _evidence_blob_missing(root, run):
    _configure_evidence(root, 'print("{}")\n')
    return run(py=10, js=1, shadow='no-blob'), 'evidence: none pushed'


def _manifest_generation_fails(root, run):
    _configure_evidence(root, 'print("{}")\n', manifest_rc=1)
    return run(py=10, js=1), "evidence: couldn't write the trust manifest"


def _input_vanishes_after_verification(root, run):  # the signature is gone when the second hashing looks (not chmod 0: the Pi's tests run as root, which reads it anyway)
    _configure_evidence(root, 'import os\nos.unlink(sys.argv[sys.argv.index("--sig") + 1])\nprint("{}")\n')
    return run(py=10, js=1), "evidence: couldn't write the trust manifest"


def _trust_inputs_change_during_verification(root, run):
    _configure_evidence(root, 'from pathlib import Path\nPath(sys.argv[sys.argv.index("--signers") + 1]).write_text("changed")\nprint("{}")\n')
    return run(py=10, js=1), "evidence: couldn't write the trust manifest"


def _manifest_folder_blocked(root, run):
    _configure_evidence(root, 'print("{}")\n')
    (root / 'var/lib/pi-hub-releases').mkdir(parents=True, exist_ok=True)
    (root / 'var/lib/pi-hub-releases/manifests').write_text('in the way')
    return run(py=10, js=1), "evidence: couldn't write the trust manifest"


def _evidence_rejected(root, run):
    _configure_evidence(root, 'print(\'{"accepted": false, "reasons": ["no"]}\')\nsys.exit(1)\n')
    return run(py=10, js=1), 'evidence: rejected (shadow; the full validation ran)'


def _evidence_accepted(root, run):
    _configure_evidence(root, 'print(\'{"accepted": true, "reasons": []}\')\n')
    return run(py=10, js=1), 'evidence: accepted (shadow; the full validation ran)'


def _shadow_log_cannot_be_written(root, run):  # the observation cannot be recorded at all
    _configure_evidence(root, 'print("{}")\n')
    (root / 'var/lib/pi-hub-releases/evidence-shadow.jsonl').mkdir(parents=True)
    return run(py=10, js=1), 'evidence: accepted'


@pytest.mark.parametrize('scenario', [
    _evidence_ref_missing, _evidence_blob_missing, _manifest_generation_fails, _input_vanishes_after_verification,
    _trust_inputs_change_during_verification, _manifest_folder_blocked, _evidence_rejected, _evidence_accepted,
    _shadow_log_cannot_be_written])
def test_no_shadow_evidence_failure_can_stop_a_release_that_passed_its_full_validation(release, scenario):
    """Under the release's own `set -euo pipefail` on bash 5, whatever the shadow step meets, the release still switches and says live."""
    root, _, run = release
    result, said = scenario(root, run)
    assert result.returncode == 0, (scenario.__name__, result.stdout, result.stderr)
    assert said in result.stdout, (scenario.__name__, result.stdout)
    assert 'unbound variable' not in result.stderr, result.stderr
    assert json.loads((root / 'var/lib/pi-hub-releases/releases.json').read_text())[0]['status'] == 'live'
    assert (root / 'opt/pi-hub/current').resolve().name == SHA[:10]


def test_shadow_locals_read_on_every_path_are_initialised(release):
    """Supplementary to the behavioural runs above, which are the proof: the declaration itself."""
    root, _, _ = release
    script = (root.parent / 'release').read_text()
    declaration = next(line for line in script.splitlines() if 'local dir out live' in line)
    for name in ('trust', 'manifest_name', 'tmp', 'folder'):
        assert f'{name}=""' in declaration, (name, declaration)
