"""Shadow qualification (ENG-03), a read-only diagnostic (docs/superpowers/specs/2026-12-01-release-validation-evidence.md, Shadow mode):
the verifier's raw verdict is not the same as an observation being internally complete, and nothing here enables enforcement."""
import json

import pytest

from tests.test_release_evidence import ev

SHA, EVC = "a" * 40, "b" * 40


def _manifest_text():
    return "".join(f"{c * 64}  /f{i}\n" for i, c in enumerate("123456"))


def _shadow(tmp_path, records, manifests=None):
    """Write a log (dicts or raw strings) and manifest files (default: a good one per name; {} for none); run qualify()."""
    if manifests is None:
        manifests = {r["manifest"]: _manifest_text() for r in records if isinstance(r, dict) and r.get("manifest")}
    mdir = tmp_path / "manifests"
    mdir.mkdir(exist_ok=True)
    for name, text in manifests.items():
        (mdir / name).write_text(text)
    log = tmp_path / "evidence-shadow.jsonl"
    log.write_text("".join((r if isinstance(r, str) else json.dumps(r)) + "\n" for r in records))
    return ev.qualify(str(log), str(mdir))


def _rec(**kw):
    trust = " ".join(l[:16] for l in _manifest_text().splitlines()[2:4])
    r = {"sha": SHA, "verdict": "accepted", "detail": "", "trust": trust, "evidence_commit": EVC,
         "manifest": f"{SHA}.AbCd1234.sha256", "ts": 1_800_000_000}
    r.update(kw)
    return r


def _one(tmp_path, rec, manifests=None):
    return _shadow(tmp_path, [rec], manifests)["observations"][0]


@pytest.mark.parametrize("verdict", ["accepted", "rejected"])
def test_only_accepted_with_a_complete_manifest_is_a_candidate(tmp_path, verdict):
    o = _one(tmp_path, _rec(verdict=verdict))
    assert o["raw_verdict"] == verdict and o["manifest_complete"]["ok"] and o["observation_complete"]["ok"]
    assert o["provisional_candidate"] == (verdict == "accepted")


def test_accepted_with_no_manifest_recorded_does_not_qualify(tmp_path):
    o = _one(tmp_path, _rec(manifest=None, trust=""))
    assert o["raw_verdict"] == "accepted" and not o["manifest_complete"]["ok"] and not o["provisional_candidate"]
    assert not _one(tmp_path, _rec(manifest=""))["provisional_candidate"]


def test_accepted_with_the_manifest_file_absent_or_named_for_another_commit_is_not_a_candidate(tmp_path):
    o = _one(tmp_path, _rec(), manifests={})
    assert "absent" in o["manifest_complete"]["reason"] and not o["provisional_candidate"]
    other = f"{'c' * 40}.AbCd1234.sha256"
    assert not _one(tmp_path, _rec(manifest=other), manifests={other: _manifest_text()})["provisional_candidate"]


def test_a_truncated_or_short_hash_manifest_does_not_qualify(tmp_path):
    name = _rec()["manifest"]
    full = _manifest_text()
    for bad in (full[:-1], full[:-70], full[:-2 * 71], full.replace("3" * 64, "3" * 63, 1), "", full + full):
        o = _one(tmp_path, _rec(), manifests={name: bad})
        assert not o["manifest_complete"]["ok"] and not o["provisional_candidate"], bad


def test_trust_prefix_that_disagrees_with_the_manifest_does_not_qualify(tmp_path):
    o = _one(tmp_path, _rec(trust="0" * 16 + " " + "4" * 16))
    assert "trust" in o["manifest_complete"]["reason"] and not _one(tmp_path, _rec(trust=""))["provisional_candidate"]


def test_a_manifest_that_is_a_symlink_does_not_qualify(tmp_path):
    rec = _rec()
    (tmp_path / "real").write_text(_manifest_text())
    (tmp_path / "manifests").mkdir()
    (tmp_path / "manifests" / rec["manifest"]).symlink_to(tmp_path / "real")
    assert not _shadow(tmp_path, [rec])["observations"][0]["provisional_candidate"]


@pytest.mark.parametrize("field,value", [("sha", None), ("sha", "abc"), ("evidence_commit", None), ("evidence_commit", "z" * 40),
                                          ("ts", None), ("ts", "1800000000"), ("ts", True), ("ts", 10**30), ("ts", 1_500_000_000), ("ts", 4_200_000_000), ("verdict", None), ("verdict", "maybe")])
def test_an_observation_with_a_missing_or_malformed_field_does_not_qualify(tmp_path, field, value):
    rec = _rec()
    rec[field] = value
    o = _one(tmp_path, rec)
    assert not o["observation_complete"]["ok"] and not o["provisional_candidate"]
    rec = _rec()
    del rec[field]
    assert not _one(tmp_path, rec)["provisional_candidate"]


def test_an_unparseable_log_line_is_kept_and_does_not_qualify(tmp_path):
    out = _shadow(tmp_path, ["{not json", "[1]", _rec()])
    assert [o["provisional_candidate"] for o in out["observations"]] == [False, False, True]
    assert out["observations"][0]["raw_verdict"] is None
    assert out["summary"]["observations"] == 3 and out["summary"]["provisional_observations"] == 1


def test_a_missing_log_is_an_error_and_qualifies_nothing(tmp_path):
    absent = str(tmp_path / "absent.jsonl")
    out = ev.qualify(absent, str(tmp_path))
    assert "error" in out and out["observations"] == [] and out["summary"]["provisional_commits"] == 0
    assert ev.main(["qualify", "--log", absent, "--manifests", str(tmp_path)]) == 1


ZERO = {"observations": 0, "provisional_observations": 0, "distinct_commits": 0, "provisional_commits": 0,
        "disagreeing_commits": 0, "unattributed_observations": 0}


def test_an_empty_log_has_an_empty_summary(tmp_path):
    out = _shadow(tmp_path, [])
    assert out["observations"] == [] and out["summary"] == ZERO and "provisional" in out["note"]


def test_repeated_attempts_for_one_commit_count_once(tmp_path):
    recs = [_rec(manifest=f"{SHA}.Try{i}.sha256", verdict=v) for i, v in enumerate(("rejected", "accepted", "accepted"))]
    recs.append(_rec(sha="d" * 40, manifest=f"{'d' * 40}.Zz1.sha256", verdict="rejected"))
    assert _shadow(tmp_path, recs)["summary"] == dict(ZERO, observations=4, distinct_commits=2, disagreeing_commits=1)


def test_qualify_cli_prints_json_with_a_provisional_note_and_leaves_inputs_alone(tmp_path, capsys):
    rec = _rec()
    log = tmp_path / "log.jsonl"
    log.write_text(json.dumps(rec) + "\n")
    (tmp_path / "m").mkdir()
    (tmp_path / "m" / rec["manifest"]).write_text(_manifest_text())
    before = log.read_bytes()
    assert ev.main(["qualify", "--log", str(log), "--manifests", str(tmp_path / "m")]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["summary"]["provisional_commits"] == 1 and out["note"].startswith("provisional:")
    assert log.read_bytes() == before


def test_one_manifest_name_backs_only_one_observation(tmp_path):
    rec = _rec()
    out = _shadow(tmp_path, [rec, rec])
    first, second = out["observations"]
    assert first["provisional_candidate"] and not second["provisional_candidate"]
    assert second["manifest_complete"] == {"ok": False, "reason": "manifest shared by another observation"}
    assert out["summary"]["provisional_observations"] == 0  # its commit has a non-candidate attempt


@pytest.mark.parametrize("order", [("rejected", "accepted"), ("accepted", "rejected")])
def test_a_flip_flopping_commit_is_a_discrepancy_not_a_pass(tmp_path, order):
    recs = [_rec(manifest=f"{SHA}.Try{i}.sha256", verdict=v) for i, v in enumerate(order)]
    assert _shadow(tmp_path, recs)["summary"] == dict(ZERO, observations=2, distinct_commits=1, disagreeing_commits=1)


def test_a_commit_whose_every_attempt_is_a_candidate_counts(tmp_path):
    out = _shadow(tmp_path, [_rec(manifest=f"{SHA}.Try{i}.sha256") for i in range(2)])
    assert out["summary"] == dict(ZERO, observations=2, provisional_observations=2, distinct_commits=1, provisional_commits=1)


def test_a_line_the_manifest_is_not_named_for_cannot_claim_it(tmp_path):
    thief = _rec(sha="c" * 40)  # names the owner's file, but the file is named for another commit
    out = _shadow(tmp_path, [thief, _rec()])
    assert not out["observations"][0]["provisional_candidate"] and out["observations"][1]["provisional_candidate"]
    assert out["summary"]["provisional_commits"] == 1 and out["summary"]["distinct_commits"] == 2 and out["summary"]["disagreeing_commits"] == 0


def test_lines_without_a_valid_sha_are_counted_so_they_cannot_hide_a_flip_flop(tmp_path):
    out = _shadow(tmp_path, [_rec(), "{not json", _rec(sha="zz")])
    assert out["summary"]["unattributed_observations"] == 2 and out["summary"]["provisional_commits"] == 1
