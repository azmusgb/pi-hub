"""Release records' named times and shas (docs/operations.md, Release records): a deployment, an observation, a report
and an upstream check apart. Split from test_releases.py, whose helpers and fixture it shares."""
import pytest

from hub import records, releases
from tests.helpers_records import T
from tests.test_releases import (A, B, BEHIND, C, fresh_db, lab, main, put,  # noqa: F401 (fresh_db: autouse fixture)
                                 release_dirs)


# ---- the record's named times and shas: a deployment, an observation, a report and an upstream check apart ----

NEW = ("deployed_sha", "deployed_at", "observed_at", "reported_at", "upstream_sha", "upstream_checked_at",
       "verified_at", "drift_state", "drift_reason")


def fields(r):
    return {k: r["detail"].get(k) for k in NEW}


def test_a_first_deploy_names_each_field():
    r = lab(main=main(), now=T + 10)
    assert fields(r) == {"deployed_sha": A, "deployed_at": T, "observed_at": T, "reported_at": T + 10,
                         "upstream_sha": A, "upstream_checked_at": T - 60, "verified_at": None,
                         "drift_state": "current", "drift_reason": None}
    assert (r["detail"]["commit"], r["detail"]["last"]["at"], r["detail"]["main"]["state"]) == (A, T, "current")


def test_a_same_commit_re_report_moves_observed_and_reported_not_deployed():
    lab(main=main())
    r = lab(main=main("behind", github_main=B, behind=BEHIND, fetched_at=T + 800), head=B, at=T + 900, now=T + 910)
    f = fields(r)
    assert (f["deployed_at"], f["observed_at"], f["reported_at"]) == (T, T + 900, T + 910)
    assert (f["upstream_sha"], f["upstream_checked_at"], f["drift_state"]) == (B, T + 800, "behind")


def test_a_new_commit_moves_deployed_sha_and_deployed_at():
    lab(main=main())
    r = lab(commit=B, main=main(github_main=B, live=B, fetched_at=T + 850), at=T + 900, now=T + 910)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"]) == (B, T + 900, T + 900)


def test_a_dirty_re_deploy_moves_deployed_at_and_is_drift():
    put(target="netmon", mechanism="netmon-deploy", dirty=True)
    r = put(target="netmon", mechanism="netmon-deploy", dirty=True, at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], fields(r)["drift_state"], fields(r)["drift_reason"]) == (T + 5, "drift", "dirty")


def test_an_unknown_check_keeps_the_last_good_upstream_and_says_why():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    r = lab(main=main("unknown", github_main=C, live=A, fetched_at=T + 500, reason="fetch_failed"), at=T + 900,
            now=T + 910)
    f = fields(r)
    assert (f["upstream_sha"], f["upstream_checked_at"]) == (B, T - 60), "the last good check, not the unknown one's"
    assert (f["drift_state"], f["drift_reason"]) == ("unknown", "fetch_failed")
    assert (f["deployed_at"], f["observed_at"]) == (T, T + 900)


def test_an_invalid_main_is_an_unknown_drift_state_with_its_reason():
    r = lab(main={**main(), "state": "ahead"})
    assert (fields(r)["drift_state"], fields(r)["drift_reason"], fields(r)["upstream_sha"]) == ("unknown", "invalid_main", None)


def test_without_main_head_is_the_upstream_comparison_for_drift_state():
    assert (fields(put(head=A))["drift_state"], fields(put(head=A))["upstream_sha"]) == ("current", None)
    r = put(head=B, at=T + 1, now=T + 11)
    assert fields(r)["drift_state"] == "behind"
    r = put(at=T + 2, now=T + 12)
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("unknown", "no_upstream")


def test_not_publishing_yet_is_unknown_with_no_times():
    releases.seed(T)
    f = fields(records.get("release:netmon"))
    assert f == {**{k: None for k in NEW}, "drift_state": "unknown", "drift_reason": "not_reported"}


def test_a_failed_deploy_is_not_an_observation():
    put()
    r = put(commit=B, result="failed", at=T + 5, now=T + 20)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"], fields(r)["reported_at"]) \
        == (A, T, T, T + 20)


def test_a_roll_back_is_a_transition_and_an_observation():
    put()
    put(commit=B, at=T + 5, now=T + 15)
    r = put(commit=C, result="rolled-back", running=A, at=T + 9, now=T + 19)
    assert (fields(r)["deployed_sha"], fields(r)["deployed_at"], fields(r)["observed_at"]) == (A, T + 9, T + 9)


def test_probe_drift_is_drift_state_drift(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    r = releases.verify_pi_hub(T + 20 + releases.PROBE_LAG, release_dirs(tmp_path, B))
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("drift", "drifted")
    assert fields(r)["verified_at"] is None, "a commit probe is not a live check of behaviour"


def test_firmware_ahead_is_drift_and_behind_is_behind():
    put(target="firmware", mechanism="ota-hook", version="12.7.0")
    assert fields(records.get("release:firmware"))["drift_state"] == "behind"
    r = releases.verify_firmware(T + 20, {"sourceSha": C, "version": "12.8.0"})
    assert (fields(r)["drift_state"], fields(r)["drift_reason"]) == ("drift", "ahead")


# ---- review fixes: a deploy that ends a drift, an unstated version, an upstream that never goes back ----

def test_a_clean_deploy_that_ends_a_drift_moves_deployed_at(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    assert releases.verify_pi_hub(T + 20 + releases.PROBE_LAG, release_dirs(tmp_path, B))["state"] == "drifted"
    r = put(at=T + 900, now=T + 910)
    assert (r["state"], fields(r)["deployed_at"], fields(r)["observed_at"]) == ("live", T + 900, T + 900), \
        "something else ran in between: putting A back is a deployment"


def test_a_mismatch_shorter_than_the_probe_lag_is_not_a_transition(tmp_path):
    put()
    releases.verify_pi_hub(T + 20, release_dirs(tmp_path, B))
    assert fields(put(at=T + 30, now=T + 40))["deployed_at"] == T


def test_a_re_report_that_leaves_out_the_version_keeps_deployed_at_and_the_version():
    put(version="1.0.0")
    r = put(at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T, "1.0.0"), "an absent version is not stated"
    r = put(version="1.0.0", at=T + 6, now=T + 21)
    assert fields(r)["deployed_at"] == T


def test_a_first_stated_version_of_the_running_commit_keeps_deployed_at():
    put()
    r = put(version="1.0.0", at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T, "1.0.0")


def test_a_new_commit_without_a_version_drops_the_old_version():
    put(version="1.0.0")
    r = put(commit=B, at=T + 5, now=T + 20)
    assert (fields(r)["deployed_at"], r["detail"]["version"]) == (T + 5, None)


def test_version_case_still_counts_as_a_change():
    # Owner decision, not settled here: v1.0.0 and V1.0.0 compare strictly, so the second moves deployed_at.
    put(version="v1.0.0")
    assert fields(put(version="V1.0.0", at=T + 5, now=T + 20))["deployed_at"] == T + 5


def test_an_older_upstream_reading_never_replaces_a_newer_one():
    lab(main=main(fetched_at=T + 500), now=T + 600)
    r = lab(main=main(fetched_at=T + 100), at=T + 700, now=T + 710)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (A, T + 500)
    r = lab(main=main(fetched_at=T + 500), at=T + 800, now=T + 810)
    assert fields(r)["upstream_checked_at"] == T + 500


@pytest.mark.parametrize("state,github_main,behind", [("current", A, None), ("behind", B, BEHIND)])
def test_a_main_without_fetched_at_leaves_upstream_alone(state, github_main, behind):
    r = lab(main=main(state, github_main=github_main, behind=behind, fetched_at=None), head=github_main)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (None, None), \
        "never an upstream sha without the time it was checked"
    lab(main=main(fetched_at=T + 5), at=T + 6, now=T + 20)
    r = lab(main=main(state, github_main=github_main, behind=behind, fetched_at=None), head=github_main, at=T + 7,
            now=T + 30)
    assert (fields(r)["upstream_sha"], fields(r)["upstream_checked_at"]) == (A, T + 5), "the last good values stay"


@pytest.mark.parametrize("target,mechanism", [("mac-watch", "mac-install"), ("localai", "safe-deploy"),
                                              ("pi-hub", "pi-hub-release")])
def test_any_target_may_send_main(target, mechanism):
    r = put(target=target, mechanism=mechanism, main=main("behind", github_main=B, behind=BEHIND), head=B)
    assert (r["state"], r["detail"]["main"]["state"], fields(r)["upstream_sha"]) == ("behind", "behind", B)


# ---- the last good check's behind count, for Versions' "Last checked …" (one source: the hub's upstream_*) ----

def test_the_last_good_check_keeps_its_behind_count_through_an_unknown_one():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    assert records.get("release:print-lab")["detail"]["upstream_behind"] == 3
    r = lab(main=main("unknown", github_main=C, live=A, behind={"commits": 99, "prs": [], "prs_more": 0},
                      reason="fetch_failed"), at=T + 900, now=T + 910)
    assert (r["detail"]["upstream_sha"], r["detail"]["upstream_behind"]) == (B, 3), "never the unknown main's numbers"
    assert lab(main=main(fetched_at=T + 950), at=T + 960, now=T + 970)["detail"]["upstream_behind"] == 0


def test_a_new_commit_forgets_the_behind_count_of_the_old_one():
    lab(main=main("behind", github_main=B, behind=BEHIND), head=B)
    r = lab(commit=C, main=main("unknown", github_main=None, live=C, fetched_at=None, reason="fetch_failed"),
            at=T + 900, now=T + 910)
    assert (r["detail"]["upstream_sha"], r["detail"]["upstream_behind"]) == (B, None), \
        "the count was about the commit that ran then"


def test_a_record_with_no_check_has_no_behind_count():
    assert put()["detail"]["upstream_behind"] is None


# ---- an older check of GitHub main than the one kept changes nothing derived from it ----

def test_an_older_check_leaves_main_state_and_headline_with_the_kept_one():
    lab(main=main(fetched_at=T - 5))
    r = lab(main=main("behind", github_main=B, behind={"commits": 2, "prs": [], "prs_more": 0}, fetched_at=T - 500),
            head=B, at=T + 100, now=T + 110)
    d = r["detail"]
    assert (r["state"], r["headline"], d["main"]["github_main"], d["main"]["fetched_at"]) == \
        ("live", "aaaaaaa is live", A, T - 5)
    assert (d["drift_state"], d["head"], d["upstream_sha"], d["upstream_checked_at"]) == ("current", None, A, T - 5)
    assert (d["observed_at"], d["reported_at"], d["deployed_at"]) == (T + 100, T + 110, T), "the report still counts"


def test_an_older_behind_check_doesn_t_replace_the_kept_count():
    lab(main=main("behind", github_main=C, behind={"commits": 5, "prs": [], "prs_more": 0}, fetched_at=T - 5), head=C)
    r = lab(main=main("behind", github_main=B, behind={"commits": 3, "prs": [], "prs_more": 0}, fetched_at=T - 500),
            head=B, at=T + 100, now=T + 110)
    assert r["headline"] == "aaaaaaa is running; 5 commits behind GitHub main ccccccc"
    assert (r["detail"]["upstream_behind"], r["detail"]["head"]) == (5, C)


def test_an_older_check_for_a_new_commit_is_unknown_not_the_old_commit_s():
    lab(main=main(fetched_at=T - 5))
    r = lab(commit=B, main=main(github_main=B, live=B, fetched_at=T - 500), at=T + 100, now=T + 110)
    assert (r["state"], r["detail"]["main"]["reason"], r["detail"]["drift_reason"]) == \
        ("unknown", "older_check", "older_check")
    assert r["headline"].endswith("isn't known: the report's check of GitHub main was older than the one kept")
    assert (r["detail"]["upstream_sha"], r["detail"]["upstream_checked_at"]) == (A, T - 5)


def test_a_check_as_new_as_the_kept_one_is_taken():
    lab(main=main(fetched_at=T - 5))
    r = lab(main=main("behind", github_main=B, behind=BEHIND, fetched_at=T - 5), head=B, at=T + 100, now=T + 110)
    assert (r["state"], r["detail"]["upstream_sha"]) == ("behind", B)


# ---- a check of GitHub main that doesn't say when it was made decides nothing either ----

@pytest.mark.parametrize("state,github_main,behind", [("current", A, None), ("behind", B, BEHIND)])
def test_a_first_main_without_fetched_at_is_unknown(state, github_main, behind):
    r = lab(main=main(state, github_main=github_main, behind=behind, fetched_at=None), head=github_main)
    d = r["detail"]
    assert (r["state"], d["main"]["state"], d["main"]["reason"], d["drift_state"], d["drift_reason"]) == \
        ("unknown", "unknown", "no_check_time", "unknown", "no_check_time")
    assert r["headline"] == "aaaaaaa is running; whether it is GitHub main's latest isn't known: " \
                            "the report didn't say when it checked GitHub main"


def test_a_main_without_fetched_at_keeps_the_stored_main_for_the_same_commit():
    lab(main=main(fetched_at=T - 5))
    r = lab(main=main("behind", github_main=B, behind=BEHIND, fetched_at=None), head=B, at=T + 100, now=T + 110)
    d = r["detail"]
    assert (r["state"], r["headline"], d["main"]["fetched_at"], d["head"], d["drift_state"]) == \
        ("live", "aaaaaaa is live", T - 5, None, "current")
    assert (d["observed_at"], d["reported_at"]) == (T + 100, T + 110), "the report still counts"


def test_a_main_without_fetched_at_for_a_new_commit_is_unknown():
    lab(main=main(fetched_at=T - 5))
    r = lab(commit=B, main=main(github_main=B, live=B, fetched_at=None), at=T + 100, now=T + 110)
    assert (r["state"], r["detail"]["main"]["reason"], r["detail"]["upstream_sha"]) == ("unknown", "no_check_time", A)
