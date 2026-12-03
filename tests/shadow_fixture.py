"""Shadow-log fixtures shared by tests/test_release_evidence.py and tests/test_release_binding.py (not a test module)."""
import hashlib
import json

QUAL = "qualifies"  # the observation row's verdict key; one line to rename when the provisional_candidate branch lands
SHA = "a" * 40
EVC = "b" * 40
TREE = "c" * 40
NAMES = ("pi-hub-evidence", "pi-hub-release", "policy.json", "allowed_signers", "evidence.json", "evidence.json.sig")


def manifest_text(names=NAMES, digits="123456"):
    """Six manifest lines in the runner's order; each role's hash is its digit repeated."""
    return "".join(f"{c * 64}  /x/{n}\n" for c, n in zip(digits, names))


def binding(r, text=None, **kw):
    """The schema-2 binding that describes record r and its manifest text."""
    h = [l[:64] for l in (text or manifest_text()).splitlines()]
    b = {"schema": 2, "candidate_sha": r["sha"], "candidate_tree": TREE, "evidence_commit": r["evidence_commit"],
         "evidence_sha256": h[4], "evidence_sig_sha256": h[5], "verifier_sha256": h[0], "runner_sha256": h[1], "policy_version": 3,
         "policy_sha256": h[2], "signers_sha256": h[3], "manifest_sha256": hashlib.sha256((text or manifest_text()).encode()).hexdigest(),
         "attempt_id": (r.get("manifest") or "").removesuffix(".sha256"), "full_validation": "passed"}
    b.update(kw)
    return b


def record(text=None, **kw):
    """A complete, bound, accepted observation; keyword arguments override the line, and binding=None makes it a legacy line."""
    trust = " ".join(l[:16] for l in (text or manifest_text()).splitlines()[2:4])
    r = {"sha": SHA, "verdict": "accepted", "detail": "", "trust": trust, "evidence_commit": EVC,
         "manifest": f"{SHA}.AbCd1234.sha256", "ts": 1_800_000_000}
    r.update(kw)
    if "binding" not in kw:
        r["binding"] = binding(r, text)
    elif kw["binding"] is None:
        del r["binding"]
    return r
