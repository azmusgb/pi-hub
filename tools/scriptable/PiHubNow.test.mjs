import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { buildView, minutesWord, rowText, visibleRows, printFacts } = createRequire(import.meta.url)("./PiHubNow.js");

const NOW = 1_800_000_000_000;
const printer = (o = {}) => ({ state: "printing", percent: 91, minutes_left: 34, job_name: "Reindeer", layer_num: 486,
  total_layers: 633, filament_color: "2850E0FF", actions: ["pause"], stale: false, as_of: NOW / 1000 - 10, ...o });
const read = (data, o = {}) => ({ data, fetchedAt: NOW - 30_000, fromCache: false, ...o });
const base = (o = {}) => ({ status_available: true, summary: "Everything looks fine", issues: [], printer: printer({ state: "idle", actions: [] }), ...o });

test("no reading at all is unreachable, never clear", () => {
  for (const r of [null, undefined, { data: null }, { data: "x" }]) {
    const v = buildView(r, NOW);
    assert.equal(v.kind, "unavailable"); assert.equal(v.tone, "bad");
  }
});
test("a fresh reading with no issues is clear", () => assert.equal(buildView(read(base()), NOW).kind, "clear"));
test("a cached reading is never clear", () => {
  const v = buildView(read(base(), { fromCache: true, fetchedAt: NOW - 3 * 60_000 }), NOW);
  assert.equal(v.kind, "stale"); assert.match(v.badge, /^Updated 3 min ago$/);
});
test("a very old live reading is never clear either", () => assert.equal(buildView(read(base(), { fetchedAt: NOW - 25 * 60_000 }), NOW).kind, "stale"));
test("status_available false is unavailable, not clear", () => assert.equal(buildView(read(base({ status_available: false })), NOW).kind, "unavailable"));
test("a missing or unknown printer reading is never clear", () => {
  for (const d of [{ status_available: true }, base({ printer: { state: "none" } })]) {
    const v = buildView(read(d), NOW);
    assert.equal(v.kind, "attention"); assert.equal(v.title, "Printer status unknown");
  }
});
test("a running print shows progress, ETA and the filament colour", () => {
  const v = buildView(read(base({ printer: printer() })), NOW);
  assert.equal(v.kind, "print"); assert.equal(v.pct, 91); assert.equal(v.layer, "486 / 633");
  assert.equal(v.etaMs, NOW - 30_000 + 34 * 60_000); assert.equal(v.filament, "#2850E0");
});
test("paused print is warn", () => assert.equal(buildView(read(base({ printer: printer({ state: "paused" }) })), NOW).tone, "warn"));
test("a stale printer record is not shown as a running print", () => {
  for (const p of [printer({ stale: true }), printer({ as_of: NOW / 1000 - 900 })]) {
    assert.notEqual(buildView(read(base({ printer: p })), NOW).kind, "print");
  }
});
test("unknown progress and time left are kept unknown, not zero", () => {
  const v = buildView(read(base({ printer: printer({ percent: null, minutes_left: null, layer_num: null }) })), NOW);
  assert.equal(v.pct, null); assert.equal(v.etaMs, null); assert.equal(v.layer, "");
});
test("a black or missing filament colour field does not break", () => {
  assert.equal(buildView(read(base({ printer: printer({ filament_color: null }) })), NOW).filament, null);
});
test("issues rank bad over warn and the finished-print prompt is surfaced", () => {
  const p = printer({ state: "idle", actions: ["clear"], headline: "Print done — clear the plate" });
  const v = buildView(read(base({ printer: p, issues: [{ tone: "bad", what: "Pi", say: "down", href: "/system" }] })), NOW);
  assert.equal(v.kind, "attention"); assert.equal(v.tone, "bad"); assert.equal(v.issues[0].say, "Print done — clear the plate");
});
test("minutesWord", () => { assert.equal(minutesWord(34), "34 min"); assert.equal(minutesWord(90), "1 h 30 min"); assert.equal(minutesWord(120), "2 h"); assert.equal(minutesWord(NaN), ""); });

const issue = (n, tone = "warn") => ({ tone, what: `Area ${n}`, say: `Sentence ${n}`, href: "/x" });
test("attention rows exclude the headline issue and overflow is counted", () => {
  const v = buildView(read(base({ issues: [1, 2, 3, 4].map(issue) })), NOW);
  assert.equal(v.sub, "Sentence 1"); assert.equal(v.rows.length, 3);
  assert.deepEqual(visibleRows(v, 2).more, 1); assert.equal(visibleRows(v, 2).rows[0].say, "Sentence 2");
  assert.deepEqual(visibleRows(v, 0), { rows: [], more: 3 });
  assert.deepEqual(visibleRows(v, 9).more, 0);
});
test("a stale reading does not repeat its headline in the rows", () => {
  const v = buildView(read(base({ issues: [1, 2].map(issue) }), { fromCache: true }), NOW);
  assert.equal(v.title, "Sentence 1"); assert.equal(v.rows.length, 1); assert.equal(v.rows[0].say, "Sentence 2");
});
test("a running print lists every issue as a row", () => {
  assert.equal(buildView(read(base({ printer: printer(), issues: [1, 2].map(issue) })), NOW).rows.length, 2);
});
test("row text is the sentence alone, and survives junk", () => {
  assert.equal(rowText({ what: "Raspberry Pi", say: "Pi 53 °C." }), "Pi 53 °C.");
  assert.equal(rowText({ what: "Printer" }), "Printer");
  for (const j of [null, undefined, "x", 5, {}]) assert.equal(rowText(j), "");
  assert.deepEqual(visibleRows({ rows: [{}, null, issue(1)] }, 5), { rows: [issue(1)], more: 0 });
  assert.deepEqual(visibleRows(null, 3), { rows: [], more: 0 });
});
test("unavailable, clear and unknown-printer views have no rows", () => {
  for (const r of [null, read(base()), read(base({ printer: { state: "none" } })), read(base({ status_available: false }))])
    assert.deepEqual(buildView(r, NOW).rows, []);
});

test("print facts: layers and temperatures, with missing readings left out", () => {
  assert.deepEqual(printFacts(printer({ nozzle_temp: 222.4, bed_temp: 55 })), ["Layer 486 / 633", "Nozzle 222°", "Bed 55°"]);
  assert.deepEqual(printFacts(printer({ layer_num: null, nozzle_temp: null, bed_temp: undefined })), []);
  assert.deepEqual(printFacts(printer({ nozzle_temp: 0, bed_temp: "55" })), ["Layer 486 / 633", "Nozzle 0°"]);
  assert.deepEqual(buildView(read(base({ printer: printer({ bed_temp: 60 }) })), NOW).facts, ["Layer 486 / 633", "Bed 60°"]);
});
