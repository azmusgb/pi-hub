import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { buildView, minutesWord } = createRequire(import.meta.url)("./PiHubNow.js");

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
