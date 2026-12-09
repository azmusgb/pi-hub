import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PHRASES } from "./helpers/kit.mjs";
import { install, text } from "./helpers/fake_dom.mjs";
import { versionRows, historyRows, versionsPlate } from "../hub/static/js/versions.js";

const A = "a".repeat(40), B = "b".repeat(40);
const rec = (target, state, detail = {}, extra = {}) => ({
  id: `release:${target}`, state, severity: "ok", headline: "", cause: "",
  detail: { target, label: target.toUpperCase(), ...detail }, ...extra,
});
const live = (target = "pi-hub") => rec(target, "live",
  { commit: A, deployed_at: 1000, mechanism: "pi-hub-release", last: { commit: A, result: "deployed", at: 1000 } },
  { headline: "aaaaaaa is live" });

test("rows follow the records' order, and only release records count", () => {
  const rows = versionRows([{ id: "printer", state: "idle" }, live("pi-hub"), rec("localai", "unknown"), rec("firmware", "unknown")]);
  assert.deepEqual(rows.map((r) => r.target), ["pi-hub", "localai", "firmware"]);
});

test("unknown reads Not publishing yet, with no commit, and the chip says Not reported (hollow), not Unknown", () => {
  const [r] = versionRows([rec("netmon", "unknown")]);
  assert.equal(r.unknown, true);
  assert.equal(r.line, "Not publishing yet");
  assert.deepEqual([r.chip, r.tone], [PHRASES.unknown_release, "unknown"], "never reported: the kit's unknown_release");
  assert.equal(PHRASES.unknown_release, "Not reported");
  assert.equal(r.commit, undefined);
});

test("a clean live row: short commit linked to its repo, who deployed it, no note", () => {
  const [r] = versionRows([live()]);
  assert.equal(r.commit, "aaaaaaa");
  assert.equal(r.href, `https://github.com/azmusgb/pi-hub/commit/${A}`);
  assert.match(r.line, /^deployed .+ by Pi Hub's release runner$/);
  assert.equal(r.note, "");
  assert.deepEqual([r.chip, r.tone], ["Live", "ok"]);
});

test("a failed last deploy shows a second line and a warn tone", () => {
  const [r] = versionRows([rec("pi-hub", "behind",
    { commit: A, head: B, mechanism: "pi-hub-release", last: { commit: B, result: "failed", at: 2000 } },
    { headline: "Pi Hub deploy failed: aaaaaaa is still running", cause: "Tests failed; nothing changed." })]);
  assert.equal(r.tone, "warn");
  assert.equal(r.note, "Pi Hub deploy failed: aaaaaaa is still running. Tests failed; nothing changed.");
});

test("a failed or rolled-back deploy's chip says Deploy failed (warn), never Live or Unknown in amber", () => {
  for (const [state, result] of [["live", "failed"], ["unknown", "failed"], ["behind", "rolled-back"], ["unknown", "rolled-back"]]) {
    const [r] = versionRows([rec("pi-hub", state, { commit: A, last: { commit: B, result, at: 2000 } })]);
    assert.deepEqual([r.chip, r.tone], ["Deploy failed", "warn"], `${state} after ${result}`);
  }
  const [drift] = versionRows([rec("pi-hub", "drifted", { commit: A, last: { commit: B, result: "failed", at: 2000 } })]);
  assert.deepEqual([drift.chip, drift.tone], ["Drifted", "warn"], "drift outranks it, as in the record's headline");
  const [standing] = versionRows([rec("print-lab", "unknown", { commit: A, main: { state: "unknown" },
    last: { commit: A, result: "deployed", at: 2000 } })]);
  assert.deepEqual([standing.chip, standing.tone], ["Unknown", "unknown"], "a deploy that didn't fail keeps Unknown");
});

test("drift is a warning in the record's words", () => {
  const [r] = versionRows([rec("pi-hub", "drifted",
    { commit: A, mechanism: "pi-hub-release", last: { commit: A, result: "deployed", at: 1 } },
    { headline: "Pi Hub is running bbbbbbb, not the recorded aaaaaaa" })]);
  assert.deepEqual([r.chip, r.tone, r.note], ["Drifted", "warn", "Pi Hub is running bbbbbbb, not the recorded aaaaaaa"]);
});

test("no records or a bad answer gives no rows, never a throw", () => {
  assert.deepEqual(versionRows(undefined), []);
  assert.deepEqual(versionRows(null), []);
});

test("only Pi Hub's retained, earlier live versions can be gone back to", () => {
  const rows = historyRows({ current: "c", on_pi: ["a", "b", "c"], log: [
    { sha: "c", status: "live" }, { sha: "b", status: "failed" }, { sha: "a", status: "live" }, { sha: "z", status: "live" }] });
  assert.deepEqual(rows.map((r) => [r.sha, r.canGoBack, r.running]), [["c", false, true], ["b", false, false], ["a", true, false], ["z", false, false]]);
  assert.deepEqual(historyRows(null), []);
});

test("Settings has no Versions card: System's strip opens Versions (step 7, PR 7.3)", () => {
  const src = readFileSync(new URL("../hub/static/js/settings.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /versionsCard|"Versions"/);
  assert.doesNotMatch(src, /"Go back to this"\)/);
});

test("a deploy from uncommitted changes says so after its commit", () => {
  const [r] = versionRows([rec("netmon", "live",
    { commit: A, dirty: true, deployed_at: 1000, mechanism: "netmon-deploy", last: { commit: A, result: "deployed", at: 1000 } })]);
  assert.equal(r.dirty, true);
  assert.equal(versionRows([live()])[0].dirty, false);
  const src = readFileSync(new URL("../hub/static/js/versions.js", import.meta.url), "utf8");
  assert.match(src, /v\.dirty \? " \+ local changes"/);
});

test("Atlas-kept repos link to Architecture at this commit, in the shell (A4); targets with no snapshot don't", () => {
  const rows = versionRows([live("pi-hub"), live("mac-watch"), live("firmware"), rec("print-lab", "unknown")]);
  assert.equal(rows[0].atlas, `/assistant?to=${encodeURIComponent(`architecture?repo=pi-hub&commit=${A}`)}`);
  assert.equal(rows[1].atlas, `/assistant?to=${encodeURIComponent(`architecture?repo=localai&commit=${A}`)}`);
  assert.equal(rows[2].atlas, `/assistant?to=${encodeURIComponent(`architecture?repo=bambuhelper-smart-display&commit=${A}`)}`);
  assert.equal(rows[3].atlas, undefined);
  const [bad] = versionRows([rec("localai", "live", { commit: "not-a-sha" })]);
  assert.equal(bad.atlas, "");
  assert.equal(versionRows([live("netmon")])[0].atlas, "");
});


// print-lab's report says where its checkout stands against GitHub main (detail.main).
const labRec = (state, main, headline) => rec("print-lab", state,
  { commit: A, deployed_at: 1000, mechanism: "lab-pull", last: { commit: A, result: "deployed", at: 1000 }, main },
  { headline, severity: state === "live" ? "ok" : "info" });

test("a checkout at GitHub main is a quiet live row", () => {
  const [r] = versionRows([labRec("live", { state: "current", github_main: A, live: A, fetched_at: 900,
    behind: { commits: 0, prs: [], prs_more: 0 } }, "aaaaaaa is live")]);
  assert.deepEqual([r.chip, r.tone, r.note, r.unknown], ["Live", "ok", "", false]);
});

test("behind GitHub main is Behind, saying by how much in the record's words", () => {
  const headline = "aaaaaaa is running; 3 commits behind GitHub main bbbbbbb (#12, #13)";
  const [r] = versionRows([labRec("behind", { state: "behind", github_main: B, live: A, fetched_at: 900,
    behind: { commits: 3, prs: [12, 13], prs_more: 0 } }, headline)]);
  assert.deepEqual([r.chip, r.tone, r.note], ["Behind", "", "3 commits behind GitHub main bbbbbbb (#12, #13)"],
    "the running sha is on the row's line: the note doesn't repeat it");
});

test("a head-only Behind row's note leaves out the running sha too (A21's words)", () => {
  const [r] = versionRows([rec("pi-hub", "behind", { commit: A, head: B, mechanism: "pi-hub-release",
    last: { commit: A, result: "deployed", at: 1000 } }, { headline: "aaaaaaa is live; bbbbbbb is not deployed" })]);
  assert.equal(r.note, "bbbbbbb is not deployed");
});

test("an unknown main is Unknown, never Live, and still shows what runs", () => {
  const headline = "aaaaaaa is running; whether it is GitHub main's latest isn't known: couldn't fetch GitHub main";
  const [r] = versionRows([labRec("unknown", { state: "unknown", reason: "fetch_failed", github_main: null, live: A,
    fetched_at: null, behind: null }, headline)]);
  assert.deepEqual([r.chip, r.tone, r.unknown], ["Unknown", "unknown", false]);
  assert.equal(r.commit, "aaaaaaa");
  assert.match(r.line, /^deployed .+ by print-lab's lab pull$/);
  assert.equal(r.note, "Couldn't fetch GitHub main", "the reason, without the sha the line above shows; no last check");
});

// The last good check comes from the hub's own upstream_* (and upstream_behind), never the unknown main's numbers.
const NOW = 1_000_000;
const staleRec = (upstream, main = { state: "unknown", reason: "fetch_failed", github_main: B, live: A, fetched_at: NOW - 60,
  behind: { commits: 9, prs: [], prs_more: 0 } }) => ({
  ...labRec("unknown", main, "aaaaaaa is running; whether it is GitHub main's latest isn't known: couldn't fetch GitHub main"),
  detail: { ...labRec("unknown", main).detail, ...upstream } });

test("a stale last check: the reason first, then its age in days, behind GitHub main, from the hub's upstream", () => {
  const C7 = "4b5a6c7d".padEnd(40, "0");
  const [r] = versionRows([staleRec({ upstream_sha: C7, upstream_checked_at: NOW - 3 * 86400 - 5, upstream_behind: 112 })], NOW);
  assert.equal(r.chip, "Unknown");
  assert.equal(r.note, "Couldn't fetch GitHub main. Last checked 3 days ago: 112 commits behind GitHub main 4b5a6c7.");
  assert.doesNotMatch(r.note, /aaaaaaa/, "the running sha is on the line above");
  const [level] = versionRows([staleRec({ upstream_sha: C7, upstream_checked_at: NOW - 7200, upstream_behind: 0 })], NOW);
  assert.equal(level.note, "Couldn't fetch GitHub main. Last checked 2 hours ago: at GitHub main 4b5a6c7.");
  const [one] = versionRows([staleRec({ upstream_sha: C7, upstream_checked_at: NOW - 120, upstream_behind: 1 })], NOW);
  assert.match(one.note, /Last checked 2 minutes ago: 1 commit behind GitHub main 4b5a6c7\.$/);
  const [noCount] = versionRows([staleRec({ upstream_sha: C7, upstream_checked_at: NOW - 120, upstream_behind: null })], NOW);
  assert.match(noCount.note, /Last checked 2 minutes ago: GitHub main was 4b5a6c7\.$/, "no count for this commit: none is made up");
});

test("with no good check kept by the hub, no last check is shown, whatever the unknown main says", () => {
  const [none] = versionRows([staleRec({ upstream_sha: null, upstream_checked_at: null, upstream_behind: null })], NOW);
  assert.equal(none.note, "Couldn't fetch GitHub main");
  const [old] = versionRows([staleRec({})], NOW);
  assert.equal(old.note, "Couldn't fetch GitHub main", "a record from before upstream_* has none");
  const [noTime] = versionRows([staleRec({ upstream_sha: B, upstream_checked_at: null, upstream_behind: 3 })], NOW);
  assert.equal(noTime.note, "Couldn't fetch GitHub main", "a sha with no time is not a last check");
});

test("an unknown row with a commit is counted, but not as live", () => {
  const dom = install();
  try {
    const rows = versionRows([live(), labRec("unknown", { state: "unknown", reason: "fetch_failed" }, "x")]);
    assert.match(text(versionsPlate(rows)), /1 of 2 live/);
  } finally { dom.uninstall(); }
});

// The faceplate's lamp: never green while a counted row is Unknown.
const lampOf = (plate) => {
  const chip = plate.querySelector(".ui-chip");
  return [chip.className, text(chip)];
};

test("the lamp is unknown, saying how many, when a counted row is Unknown and none needs a look", () => {
  const dom = install();
  try {
    const unk = labRec("unknown", { state: "unknown", reason: "fetch_failed" }, "x");
    const two = versionRows([live(), unk, { ...unk, id: "release:mac-watch", detail: { ...unk.detail, target: "mac-watch" } }]);
    assert.deepEqual(lampOf(versionsPlate(two)), ["ui-chip ui-chip--unknown", "2 not known"]);
    assert.deepEqual(lampOf(versionsPlate(versionRows([live(), unk]))), ["ui-chip ui-chip--unknown", "1 not known"]);
    assert.deepEqual(lampOf(versionsPlate(versionRows([live(), rec("netmon", "unknown")]))), ["ui-chip ui-chip--ok", "No problems"],
      "a part that never reported isn't counted, so it doesn't turn the lamp");
    const failed = rec("localai", "live", { commit: A, last: { commit: B, result: "failed", at: 2000 } });
    assert.deepEqual(lampOf(versionsPlate(versionRows([unk, failed]))), ["ui-chip ui-chip--warn", "1 needs a look"],
      "a problem outranks not knowing");
  } finally { dom.uninstall(); }
});

// A48 (one repo): a row names the monorepo commit its running commit came from, when the record has one; otherwise the
// row is as before.
const M = "0123456789abcdef0123456789abcdef01234567";

test("a row carries the monorepo commit, short, only when the record has a well-formed one", () => {
  const withIt = live();
  withIt.detail.monorepo_commit = M;
  assert.equal(versionRows([withIt])[0].monorepo, "0123456");
  assert.equal(versionRows([live()])[0].monorepo, "");
  const bad = live();
  bad.detail.monorepo_commit = "not-a-sha";
  assert.equal(versionRows([bad])[0].monorepo, "");
});

test("Versions shows the monorepo commit when present (test_versions_shows_monorepo_commit_when_present)", async () => {
  const records = { records: [
    { id: "release:pi-hub", state: "live", detail: { target: "pi-hub", label: "Pi Hub", commit: A, monorepo_commit: M, last: { result: "deployed" } } },
    { id: "release:localai", state: "live", detail: { target: "localai", label: "Local AI", commit: B, last: { result: "deployed" } } },
  ] };
  const dom = install({ fetch: { "/api/records": records, "/api/whoami": { role: "household" } } });
  dom.document.createElementNS ||= (ns, tag) => dom.document.createElement(tag);
  try {
    const m = await import("../hub/static/js/versions.js");
    const state = { root: dom.root(), context: new URLSearchParams(""), path: "/versions" };
    m.mount(state);
    await m.load(state);
    const [hub, ai] = state.root.querySelectorAll("[data-target]").map(text);
    assert.match(hub, /monorepo 0123456/);
    assert.doesNotMatch(ai, /monorepo/);
    assert.doesNotMatch(text(state.root), /\bnull\b|undefined/);
  } finally { dom.uninstall(); }
});

test("a row whose commit message couldn't be read says its source commit is unknown, never with a commit", async () => {
  const unread = live();
  unread.detail.monorepo_commit_unread = true;
  assert.equal(versionRows([unread])[0].monorepo, "unread");
  const both = live();
  Object.assign(both.detail, { monorepo_commit_unread: true, monorepo_commit: M });
  assert.equal(versionRows([both])[0].monorepo, "unread", "unread outranks a commit, never both");
  const dom = install({ fetch: { "/api/records": { records: [unread, live("localai")] }, "/api/whoami": { role: "household" } } });
  dom.document.createElementNS ||= (ns, tag) => dom.document.createElement(tag);
  try {
    const m = await import("../hub/static/js/versions.js");
    const state = { root: dom.root(), context: new URLSearchParams(""), path: "/versions" };
    m.mount(state);
    await m.load(state);
    const [hub, ai] = state.root.querySelectorAll("[data-target]").map(text);
    assert.match(hub, /\(source commit unknown\)/);
    assert.doesNotMatch(ai, /monorepo/);
  } finally { dom.uninstall(); }
});
