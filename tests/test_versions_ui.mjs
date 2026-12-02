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
  assert.deepEqual([r.chip, r.tone, r.note], ["Behind", "", headline]);
});

test("an unknown main is Unknown, never Live, and still shows what runs", () => {
  const headline = "aaaaaaa is running; whether it is GitHub main's latest isn't known: couldn't fetch GitHub main";
  const [r] = versionRows([labRec("unknown", { state: "unknown", reason: "fetch_failed", github_main: null, live: A,
    fetched_at: null, behind: null }, headline)]);
  assert.deepEqual([r.chip, r.tone, r.unknown], ["Unknown", "unknown", false]);
  assert.equal(r.commit, "aaaaaaa");
  assert.match(r.line, /^deployed .+ by print-lab's lab pull$/);
  assert.equal(r.note, headline, "no last check to show: nothing about one is said");
});

test("an unknown main with an earlier comparison shows it as stale, with its age", () => {
  const main = { state: "unknown", reason: "fetch_failed", github_main: B, live: A, fetched_at: 900,
    behind: { commits: 3, prs: [12, 13], prs_more: 0 } };
  const [r] = versionRows([labRec("unknown", main, "aaaaaaa is running; whether it is GitHub main's latest isn't known: couldn't fetch GitHub main")]);
  assert.equal(r.chip, "Unknown");
  assert.match(r.note, /\. Last checked .+: 3 commits behind bbbbbbb\.$/);
  const [level] = versionRows([labRec("unknown", { ...main, github_main: A, behind: { commits: 0, prs: [], prs_more: 0 } }, "x")]);
  assert.match(level.note, /^x\. Last checked .+: at GitHub main\.$/);
  const [noTime] = versionRows([labRec("unknown", { ...main, fetched_at: null }, "x")]);
  assert.equal(noTime.note, "x", "a comparison with no time is not shown as a last check");
});

test("an unknown row with a commit is counted, but not as live", () => {
  const dom = install();
  try {
    const rows = versionRows([live(), labRec("unknown", { state: "unknown", reason: "fetch_failed" }, "x")]);
    assert.match(text(versionsPlate(rows)), /1 of 2 live/);
  } finally { dom.uninstall(); }
});
