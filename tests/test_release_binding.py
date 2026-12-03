"""Schema-2 shadow binding: qualify checks the observation against the complete evidence and trust inputs (read-only)."""
import hashlib
import json

import pytest

from tests import shadow_fixture as fx
from tests.shadow_fixture import QUAL, SHA, manifest_text, record
from tests.test_release_evidence import ev, sh

DAY = 86400


def run(tmp_path, recs, texts=None, gitdir=None):
    """qualify() over records; every record gets its manifest (default text or texts[i])."""
    mdir = tmp_path / "manifests"
    mdir.mkdir(exist_ok=True)
    for i, r in enumerate(recs):
        if r.get("manifest"):
            (mdir / r["manifest"]).write_text((texts or {}).get(i) or manifest_text())
    log = tmp_path / "log.jsonl"
    log.write_text("".join(json.dumps(r) + "\n" for r in recs))
    return ev.qualify(str(log), str(mdir), gitdir)


def one(tmp_path, rec, text=None, gitdir=None):
    return run(tmp_path, [rec], {0: text}, gitdir)["observations"][0]


def test_a_complete_binding_qualifies_but_is_not_independently_verified(tmp_path):
    out = run(tmp_path, [record()])
    o = out["observations"][0]
    assert o[QUAL] and o["binding"]["ok"] and o["independently_verified"] is False
    assert "not independently verified" in o["binding"]["reason"]
    assert out["readiness"]["measured"]["provisional_observations"] == 1
    assert out["readiness"]["measured"]["independently_verified_observations"] == 0


@pytest.mark.parametrize("key", sorted(ev.BINDING_KEYS))
def test_a_missing_binding_field_does_not_qualify_and_is_named(tmp_path, key):
    rec = record()
    del rec["binding"][key]
    o = one(tmp_path, rec)
    assert not o[QUAL] and key in o["binding"]["reason"], o


@pytest.mark.parametrize("key,value,why", [
    ("candidate_sha", "d" * 40, "different candidate"), ("evidence_commit", "d" * 40, "different candidate or evidence"),
    ("candidate_tree", "zz", "40 hex"), ("evidence_sha256", "0" * 64, "manifest line 5"), ("evidence_sig_sha256", "0" * 64, "manifest line 6"),
    ("verifier_sha256", "0" * 64, "manifest line 1"), ("runner_sha256", "0" * 64, "manifest line 2"),
    ("policy_sha256", "0" * 64, "manifest line 3"), ("signers_sha256", "0" * 64, "manifest line 4"),
    ("manifest_sha256", "0" * 64, "manifest on disk"), ("attempt_id", SHA + ".Other", "attempt id"),
    ("full_validation", "skipped", "full validation"), ("full_validation", True, "full validation"),
    ("policy_version", "3", "policy_version"), ("policy_version", True, "policy_version"), ("policy_sha256", "abc", "SHA-256"), ("schema", 1, "schema 2")])
def test_a_mismatched_binding_field_does_not_qualify_and_says_why(tmp_path, key, value, why):
    rec = record()
    rec["binding"][key] = value
    o = one(tmp_path, rec)
    assert not o[QUAL] and why in o["binding"]["reason"], o


def test_a_binding_that_is_not_an_object_does_not_qualify(tmp_path):
    assert not one(tmp_path, record(binding="x"))[QUAL]


def test_swapped_verifier_and_runner_lines_are_rejected(tmp_path):
    names = list(fx.NAMES)
    names[0], names[1] = names[1], names[0]
    swapped = manifest_text(names)  # the hashes stay in place, the roles (paths) swap
    o = one(tmp_path, record(text=swapped), text=swapped)
    assert not o[QUAL] and "manifest line 1" in o["binding"]["reason"], o
    lines = manifest_text().splitlines()
    lines[0], lines[1] = lines[1], lines[0]  # the whole lines swap: hashes no longer sit where the binding names them
    text = "\n".join(lines) + "\n"
    assert not one(tmp_path, record(text=manifest_text()), text=text)[QUAL]


@pytest.mark.parametrize("i", range(6))
def test_a_wrong_basename_at_any_position_is_rejected(tmp_path, i):
    names = list(fx.NAMES)
    names[i] = "other"
    text = manifest_text(names)
    o = one(tmp_path, record(text=text), text=text)
    assert not o[QUAL] and f"manifest line {i + 1}" in o["binding"]["reason"], o


def test_the_incoming_copy_of_the_runner_is_an_accepted_runner_name(tmp_path):
    names = list(fx.NAMES)
    names[1] = "pi-hub-release-incoming"
    text = manifest_text(names)
    assert one(tmp_path, record(text=text), text=text)[QUAL]


def test_a_legacy_line_stays_visible_and_never_qualifies(tmp_path):
    out = run(tmp_path, [record(binding=None)])
    o = out["observations"][0]
    assert not o[QUAL] and o["raw_verdict"] == "accepted" and "legacy" in o["binding"]["reason"]
    assert o["manifest_complete"]["ok"] and out["summary"]["observations"] == 1
    bare = {"sha": SHA, "verdict": "accepted", "ts": 1_800_000_000, "evidence_commit": fx.EVC, "manifest": None, "trust": ""}
    o = one(tmp_path, bare)
    assert not o[QUAL] and o["raw_verdict"] == "accepted" and "legacy" in o["binding"]["reason"]


@pytest.fixture
def repo(tmp_path):
    """A bare repo holding a candidate commit and an evidence commit; returns (gitdir, candidate, tree, evidence commit, evidence, sig)."""
    bare, work = tmp_path / "bare.git", tmp_path / "work"
    sh("git", "init", "-q", "--bare", str(bare))
    sh("git", "init", "-q", str(work))
    for k, v in (("user.email", "t@t"), ("user.name", "t")):
        sh("git", "config", k, v, cwd=work)
    (work / "a.txt").write_text("candidate\n")
    sh("git", "add", "-A", cwd=work)
    sh("git", "commit", "-qm", "candidate", cwd=work)
    cand, tree = sh("git", "rev-parse", "HEAD", cwd=work), sh("git", "rev-parse", "HEAD^{tree}", cwd=work)
    (work / "evidence.json").write_text('{"e": 1}\n')
    (work / "evidence.json.sig").write_text("sig\n")
    sh("git", "add", "-A", cwd=work)
    sh("git", "commit", "-qm", "evidence", cwd=work)
    evc = sh("git", "rev-parse", "HEAD", cwd=work)
    sh("git", "push", "-q", str(bare), "HEAD:refs/heads/main", cwd=work)
    return str(bare), cand, tree, evc, (work / "evidence.json").read_bytes(), (work / "evidence.json.sig").read_bytes()


def real_record(repo, evidence=None, sig=None, tree=None, **kw):
    bare, cand, rtree, evc, e, s = repo
    h = lambda b: hashlib.sha256(b).hexdigest()
    digits = {4: h(evidence or e), 5: h(sig or s)}
    text = "".join(f"{(digits.get(i) or str(i + 1) * 64)}  /x/{n}\n" for i, n in enumerate(fx.NAMES))
    r = record(text=text, sha=cand, evidence_commit=evc, manifest=f"{cand}.AbCd1234.sha256", **kw)
    r["binding"]["candidate_tree"] = tree or rtree
    return r, text


def test_gitdir_re_derives_the_evidence_and_tree_and_counts_it_separately(tmp_path, repo):
    r, text = real_record(repo)
    out = run(tmp_path, [r], {0: text}, repo[0])
    o = out["observations"][0]
    assert o[QUAL] and o["independently_verified"] is True, o
    assert out["readiness"]["measured"]["independently_verified_observations"] == 1


@pytest.mark.parametrize("kw", [{"evidence": b"tampered"}, {"sig": b"tampered"}, {"tree": "f" * 40}], ids=["evidence", "sig", "tree"])
def test_a_tampered_blob_or_tree_fails_independent_verification(tmp_path, repo, kw):
    r, text = real_record(repo, **kw)
    assert one(tmp_path, r, text)[QUAL]  # self-consistent: only the git objects can tell
    o = one(tmp_path, r, text, repo[0])
    assert not o[QUAL] and not o["independently_verified"] and "does not match" in o["binding"]["reason"], o


def test_an_unknown_gitdir_object_is_a_failure_not_a_pass(tmp_path, repo):
    r, text = real_record(repo)
    r["binding"]["evidence_commit"] = r["evidence_commit"] = "9" * 40
    o = one(tmp_path, r, text, repo[0])
    assert not o[QUAL] and "independent check failed" in o["binding"]["reason"]


def test_a_changed_trust_tuple_is_counted_and_listed(tmp_path):
    a, b = manifest_text(), manifest_text(digits="1789ab")  # a new policy hash and a new signers hash
    recs = [record(text=a, manifest=f"{SHA}.T0.sha256", ts=1_800_000_000), record(text=b, manifest=f"{SHA}.T1.sha256", ts=1_800_000_100),
            record(text=b, manifest=f"{SHA}.T2.sha256", ts=1_800_000_200)]
    out = run(tmp_path, recs, {0: a, 1: b, 2: b})
    m = out["readiness"]["measured"]
    assert m["trust_inputs_changed"] == 1 and len(out["readiness"]["trust_tuples"]) == 2
    assert [t["observations"] for t in out["readiness"]["trust_tuples"]] == [1, 2]
    assert out["readiness"]["meets_minimums"] is False


def test_the_summary_reports_measurable_facts_against_the_minimums(tmp_path):
    good = [(1_800_000_000 + i * DAY, ("v", "p", "s"), True) for i in range(15)]
    r = ev.readiness(good, 0, 20)
    assert r["meets_minimums"] is True and r["measured"]["span_days"] == 14 and r["minimums"]["distinct_provisional_revisions"] == 20
    assert "human evidence" in r["note"] and "enforc" not in json.dumps({k: v for k, v in r.items() if k != "note"}).lower()
    for bad in (ev.readiness(good, 0, 19), ev.readiness(good[:14], 0, 20), ev.readiness(good, 1, 20), ev.readiness([], 0, 0),
                ev.readiness(good + [(1_800_000_000 + 16 * DAY, ("v", "p2", "s"), True)], 0, 20),
                ev.readiness(good[:-1] + [(good[-1][0], good[-1][1], False)], 0, 20)):
        assert bad["meets_minimums"] is False


def test_repeated_attempts_do_not_add_revisions_and_a_rejection_is_excluded(tmp_path):
    recs = [record(manifest=f"{SHA}.T{i}.sha256", ts=1_800_000_000 + i) for i in range(3)]
    recs.append(record(sha="d" * 40, manifest=f"{'d' * 40}.Zz1.sha256", verdict="rejected"))
    out = run(tmp_path, recs)  # run() writes the manifest for each; the "d" record's default text trust still matches
    assert out["readiness"]["measured"]["distinct_provisional_revisions"] == 1
    assert out["readiness"]["measured"]["provisional_observations"] == 3


def test_the_cli_takes_gitdir_and_never_emits_an_enforcement_switch(tmp_path, repo, capsys):
    r, text = real_record(repo)
    (tmp_path / "m").mkdir()
    (tmp_path / "m" / r["manifest"]).write_text(text)
    (tmp_path / "log").write_text(json.dumps(r) + "\n")
    assert ev.main(["qualify", "--log", str(tmp_path / "log"), "--manifests", str(tmp_path / "m"), "--gitdir", repo[0]]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["observations"][0]["independently_verified"] is True and out["readiness"]["meets_minimums"] is False
    assert "enforce" not in out and "enforce" not in out["readiness"]
