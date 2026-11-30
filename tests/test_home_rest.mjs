// Everything else on Home (amendment A40 D4, D6): the systems that are fine fold into one sentence with an "All systems"
// disclosure; a system that is not fine is a Need and is not repeated in the sentence; one that wasn't read is never fine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { coveredIds, drawRest, restSentence, systemRows } from "../hub/static/js/home-rest.js";
import { composeHome, homeReading, saidWeather, weatherClause } from "../hub/static/js/home-reading.js";
import { dashboardUnread, mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";
import { failed } from "../hub/static/js/now.js";

const sayMod = { exports: {} };
new Function("module", readFileSync(new URL("../hub/static/ui/say.js", import.meta.url), "utf8"))(sayMod);

const FINE = [
  { id: "internet", state: "ok", severity: "ok", headline: "Internet OK" },
  { id: "adguard", state: "blocking", severity: "ok", headline: "Blocking ads: 6383 of 20184 today" },
  { id: "backups", state: "ok", severity: "ok", headline: "Backed up: Pi 18 h ago, Mac 20 h ago" },
  { id: "pc", state: "on", severity: "ok", headline: "The PC is on" },
  { id: "local_ai", state: "ready", severity: "ok", headline: "Local AI is ready" },
  { id: "printer", state: "printing", severity: "ok", headline: "Printing Clip, 19%", detail: { progress: 19 } },
  { id: "weather", state: "ok", severity: "ok", headline: "53° Light rain, high 62°" },
  { id: "release:pi-hub", state: "live", severity: "ok", headline: "4bd26ad is live" },
];
const NEEDS = { count: 0, unread: [], items: [] };

test("the fine systems fold into one sentence, in the usual order, without the printer, the weather or the deploys", () => {
  const rows = systemRows([...FINE].reverse());
  assert.equal(restSentence(rows), "Everything else is fine: internet, ad blocking, backups, the Windows PC and Local AI.");
  assert.ok(!rows.some((r) => r.id.startsWith("release:")), "deploys are Today's marks and the Versions page");
  assert.equal(restSentence(systemRows([])), "", "no systems, nothing to say");
});

test("a long list names eight and counts the rest", () => {
  const many = ["internet", "adguard", "backups", "pc", "local_ai", "plex", "movies_drive", "movie_copy", "workshop_display", "paper_printer"].map((id) => ({ id, state: "ok", severity: "ok" }));
  assert.match(restSentence(systemRows(many)), /^Everything else is fine: internet, .*, the movie copy and 2 more\.$/);
});

// The A40 acceptance: a system that is not fine is in Needs you and is absent from the line.
test("a system that is not fine is a Need and is absent from the fine line; both are drawn", () => {
  const records = [...FINE, { id: "pi", state: "hot", severity: "attention", headline: "Pi 79 °C", cause: "Running hot at 79 °C." },
    { id: "plex", state: "stopped", severity: "problem", headline: "Movies has stopped" }];
  const needs = { count: 1, heads_up_count: 1, unread: [], items: [
    { id: "pi:Raspberry Pi", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Raspberry Pi", detail: "Pi 79 °C. Running hot at 79 °C.", record: "pi", link: "/system" }] };
  const env = install();
  try {
    const state = {}, parent = env.root();
    mountDashboard(state, parent);
    renderDashboard(state, { today: null, records, needs, now: {} }, () => {});
    const shown = text(state.hd.needs);
    assert.match(shown, /The Pi is running hot/, "the Pi is in Needs you, as a person says it");
    assert.match(shown, /Movies/, "so is Plex");
    const line = text(state.hd.rest.querySelector(".hd-rest__line"));
    assert.doesNotMatch(line, /Pi\b|Plex|Movies/, "neither is repeated in the line");
    assert.match(line, /^Everything else is fine: internet/);
    const rows = state.hd.rest.querySelectorAll(".hd-sys li");
    assert.deepEqual(rows.filter((li) => ["pi", "plex"].includes(li.dataset.row)).map((li) => text(li.querySelector(".hd-sys__detail"))), ["Under Needs you.", "Under Needs you."],
      "the list holds them with no figure repeated");
    assert.doesNotMatch(text(state.hd.rest), /79/, "the Pi's figure is said once, under Needs you");
  } finally { env.uninstall(); }
});

test("a record that wasn't read is never fine: not reported, in the sentence and the list", () => {
  const records = [{ id: "internet", state: "ok", severity: "ok" }, { id: "pc", state: "on" }, { id: "local_ai", state: "ready", severity: "fine" },
    { id: "backups", state: "ok", severity: "ok", stale: true, as_of: 1_793_858_400 }];
  const rows = systemRows(records);
  assert.deepEqual(rows.map((r) => [r.id, r.tone, r.word]), [["internet", "ok", "Fine"], ["pc", "unknown", "Not reported"], ["local_ai", "unknown", "Not reported"], ["backups", "unknown", "Not reported"]]);
  assert.match(rows[3].detail, /^Last read /, "a stale record says how old it is");
  assert.equal(restSentence(rows), "Fine: internet. Not reported: the Windows PC, Local AI and backups.");
});

test("a long unread list is capped, and the printer's family is Workshop's: its notice says it, the sentence does not", () => {
  const ids = ["internet", "adguard", "backups", "pc", "local_ai", "plex", "movies_drive", "movie_copy", "workshop_display", "paper_printer"];
  const lost = [...ids, "printer", "camera", "hms", "obico", "weather"].map((id) => ({ id, state: "ok", stale: true, as_of: 1_793_858_400 }));
  const said = restSentence(systemRows(lost));
  assert.equal(said, "Not reported: internet, ad blocking, backups, the Windows PC, Local AI, Plex, the movies drive, the movie copy and 2 more.");
  assert.doesNotMatch(said, /printer|camera|X2D|Weather/i);
  assert.equal(systemRows(lost).filter((r) => r.tone === "unknown").length, lost.length, "all of them stay unknown in the list");
});

test("a state chosen on purpose (ad blocking paused) is neither fine nor a Need: said as its own words", () => {
  const rows = systemRows([{ id: "internet", state: "ok", severity: "ok" }, { id: "adguard", state: "paused", severity: "attention", headline: "Ad blocking paused since 9:00 PM" }]);
  assert.equal(restSentence(rows), "Fine: internet. Ad blocking paused since 9:00 PM.");
  assert.equal(rows[1].word, "Paused");
});

test("the record list not answering says so in its own words, and no list is offered", () => {
  assert.equal(restSentence(systemRows(null)), "Pi Hub's record list isn't answering.");
  const env = install();
  try {
    const host = env.document.createElement("div");
    drawRest(host, null, new Set());
    assert.equal(text(host), "Pi Hub's record list isn't answering.");
    assert.equal(host.querySelector("details"), null);
  } finally { env.uninstall(); }
});

test("the printer's row says its state and no reading: Home says the print once, in the sentence", () => {
  const [row] = systemRows([FINE.find((r) => r.id === "printer")]);
  assert.deepEqual([row.word, row.detail, row.live], ["Printing", "", true]);
  assert.doesNotMatch(JSON.stringify(row), /19|Clip/);
  assert.equal(systemRows([{ id: "printer", state: "idle", severity: "ok" }])[0].live, false);
});

test("a record a Need covers is found by the hub item's record, its 'about' or the record's own id", () => {
  assert.deepEqual([...coveredIds([{ kind: "record", recordId: "plex" }, { kind: "need", record: "pi" }, { kind: "need", about: "printer" }, { kind: "need", source: "Print lab" }])].sort(), ["pi", "plex", "printer"]);
  assert.equal(coveredIds(null).size, 0);
});

test("the disclosure keeps the way the owner left it across a refresh, and each row is one link", () => {
  const env = install();
  try {
    const host = env.document.createElement("div");
    drawRest(host, FINE, new Set());
    const [first] = host.querySelectorAll(".hd-sys a");
    assert.equal(first.getAttribute("href"), "/network");
    assert.equal(host.querySelector("details > summary").className, "hd-summary");
    assert.equal(text(host.querySelector("details > summary")), "All systems");
    host.querySelector("details").open = true;
    drawRest(host, FINE, new Set());
    assert.equal(host.querySelector("details").open, true);
  } finally { env.uninstall(); }
});

// A40 D6: the weather once. A clause in the sentence's second line when notable, else a row in All systems.
test("the weather clause: freezing tonight, or raining now; a warning is a heads-up condition, so not said twice", () => {
  const w = (over) => ({ now: { raining: false, sky: "Clear", temp: 50 }, soon: "", freeze_tonight: false, tonight_low: 40, alerts: [], ...over });
  assert.equal(weatherClause(w({})), "", "nothing notable");
  assert.equal(weatherClause(w({ freeze_tonight: true, tonight_low: 28.4 })), "Freezing tonight, low 28°.");
  assert.equal(weatherClause(w({ now: { raining: true, sky: "Light rain" }, soon: "Rain should ease around 3 AM." })), "Rain should ease around 3 AM.");
  assert.equal(weatherClause(w({ now: { raining: true, sky: "Light rain" } })), "Light rain now.");
  assert.equal(weatherClause(w({ now: { raining: true, sky: "Light rain" }, alerts: [{ event: "Wind advisory" }] })), "", "the alert is a heads-up");
  assert.equal(weatherClause(w({ freeze_tonight: true, tonight_low: null })), "", "no low, no clause");
  for (const bad of [null, undefined, "x", {}]) assert.equal(weatherClause(bad), "");
});

test("the weather is in the sentence or in All systems, never both", () => {
  const out = { weather: { now: { raining: true, sky: "Light rain" }, soon: "Rain should ease around 3 AM.", alerts: [] } };
  const records = [...FINE];
  const env = install();
  globalThis.ApplianceSay = sayMod.exports;
  try {
    const state = {}, parent = env.root();
    mountDashboard(state, parent);
    // no print running: the second line is free, so the weather takes it and is not listed
    const idle = [{ id: "printer", state: "idle", severity: "ok" }, ...FINE.filter((r) => r.id !== "printer")];
    renderDashboard(state, { today: null, records: idle, needs: NEEDS, now: {}, outside: out }, () => {});
    assert.equal(state.hd.rest.querySelector('[data-row="weather"]'), null, "said in the sentence, so not listed");
    // a print running: the second line is the print's, so the weather is listed
    const printer = { state: "printing", percent: 45, progress: 45, minutes_left: 30, job_name: "Clip", telemetry: { status: "live", source: "Bambuddy", observed_at: new Date().toISOString() } };
    renderDashboard(state, { today: null, records, needs: NEEDS, now: { printer }, outside: out }, () => {});
    assert.ok(state.hd.rest.querySelector('[data-row="weather"]'), "not in the sentence, so listed");
    assert.match(text(state.hd.rest.querySelector('[data-row="weather"]')), /53° Light rain/);
  } finally { delete globalThis.ApplianceSay; env.uninstall(); }
});

test("the sentence carries the weather clause only when the kit has room for it", () => {
  let said;
  globalThis.ApplianceSay = sayMod.exports;
  try {
    const input = homeReading({ needs: NEEDS, records: [] }, { asks: [], headsUp: [], probs: [], weather: "Freezing tonight, low 28°." });
    said = composeHome(input, Date.now()).sentences;
    assert.equal(said.at(-1), "Freezing tonight, low 28°.", "the second line");
  } finally { delete globalThis.ApplianceSay; }
  assert.equal(saidWeather(said, "Freezing tonight, low 28°."), true);
  assert.equal(saidWeather(["All calm."], "Freezing tonight, low 28°."), false);
  assert.equal(saidWeather(said, ""), false, "no clause, nothing said");
});

// A failed refresh: the lamps give up their last reading. A lamp that said fine, or live, before the read failed says
// nothing of now.
test("a failed refresh after a good load: no lamp keeps its live look, and none says fine", () => {
  const env = install();
  try {
    const state = {}, parent = env.root();
    mountDashboard(state, parent);
    const printer = { state: "printing", percent: 45, progress: 45, minutes_left: 30, job_name: "Clip", telemetry: { status: "live", source: "Bambuddy", observed_at: new Date().toISOString() } };
    renderDashboard(state, { today: null, records: FINE, needs: NEEDS, now: { printer } }, () => {});
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--live").length, 1, "live while the read is good");
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--ok").length > 0, true);
    failed(state);
    assert.equal(state.hd.root.dataset.read, "failed");
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--live").length, 0, "no live halo");
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--ok").length, 0, "nothing says fine");
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--unknown").length, state.hd.rest.querySelectorAll(".hd-sys li").length, "every lamp is unknown");
    assert.match(text(state.hd.rest.querySelector(".hd-rest__line")), /^Couldn't refresh\. Fine when last read: internet/);
    assert.match(text(state.hd.rest.querySelector(".hd-sys li")), /Not current/);
    assert.match(text(state.hd.rest.querySelector(".hd-sys li")), /Last read: fine/);
    failed(state);  // a second miss changes nothing more
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--ok").length, 0);
    // the next good read gives them back
    renderDashboard(state, { today: null, records: FINE, needs: NEEDS, now: { printer } }, () => {});
    assert.equal(state.hd.root.dataset.read, undefined);
    assert.equal(state.hd.rest.querySelectorAll(".ui-chip--live").length, 1);
    assert.doesNotMatch(text(state.hd.rest), /Couldn't refresh/);
  } finally { env.uninstall(); }
});

test("a failed first load says every source is down and leaves no skeleton or list of fine systems", () => {
  const env = install();
  try {
    const state = {}, parent = env.root();
    mountDashboard(state, parent);
    failed(state);
    assert.equal(state.hd.root.querySelectorAll(".ui-skeleton").length, 0, "nothing is left waiting");
    assert.equal(text(state.hd.rest), "Pi Hub's record list isn't answering.");
    assert.equal(text(state.hd.plot), "Pi Hub isn't answering");
    assert.match(text(state.hd.needs), /Needs you isn't answering\. Pi Hub's record list isn't answering\./);
    assert.doesNotMatch(text(state.hd.needs), /Nothing needs you/, "never all clear");
    dashboardUnread(state, () => {});
    assert.equal(state.hd.root.dataset.read, undefined, "nothing was drawn to go stale");
  } finally { env.uninstall(); }
});

test("sentence case: nothing in Home's stylesheet or words draws capitals or an eyebrow", () => {
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /text-transform\s*:\s*uppercase|letter-spacing\s*:\s*\.\d+em/, "no all-caps labels");
  for (const file of ["dashboard", "day", "needs", "rest"]) {
    const src = readFileSync(new URL(`../hub/static/js/home-${file}.js`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /eyebrow/i, file);
    assert.equal((src.match(/toUpperCase/g) || []).length, (src.match(/charAt\(0\)\.toUpperCase/g) || []).length, `${file}: only a first letter is capitalised`);
  }
});

// UI review finding 6: a row says its state once ("Windows PC | On | The PC is on" said it twice). The record's own line
// stays only when it carries a figure the state word doesn't.
test("an All systems row says one state word, and the record's line only when it has a figure", () => {
  const rows = Object.fromEntries(systemRows(FINE).map((r) => [r.id, r]));
  assert.deepEqual([rows.pc.word, rows.pc.detail], ["On", ""], "'The PC is on' repeats 'On'");
  assert.deepEqual([rows.local_ai.word, rows.local_ai.detail], ["Ready", ""]);
  assert.deepEqual([rows.internet.word, rows.internet.detail], ["Fine", ""], "'Internet OK' has no figure");
  assert.equal(rows.adguard.detail, "Blocking ads: 6383 of 20184 today", "a figure stays");
  assert.equal(rows.backups.detail, "Backed up: Pi 18 h ago, Mac 20 h ago");
  assert.equal(rows.weather.detail, "53° Light rain, high 62°");
  const env = install();
  try {
    const host = env.document.createElement("div");
    drawRest(host, FINE, new Set());
    const pc = host.querySelector('[data-row="pc"]');
    assert.equal(pc.querySelector(".hd-sys__detail"), null);
    assert.equal(text(pc), "Windows PCOn");
  } finally { env.uninstall(); }
});

test("a state chosen on purpose is still said in the record's own words when its line has no figure", () => {
  const rows = systemRows([{ id: "internet", state: "ok", severity: "ok" }, { id: "adguard", state: "paused", severity: "attention", headline: "Ad blocking paused" }]);
  assert.equal(rows[1].detail, "", "the row says Paused once");
  assert.equal(restSentence(rows), "Fine: internet. Ad blocking paused.", "the sentence keeps the words");
});
