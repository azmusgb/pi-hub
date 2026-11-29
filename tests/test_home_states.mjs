// Home's states after the 28 Nov review: the hub unreachable (A8 D6), the X2D row beside the plate (A37 R4, R6) and
// the collapsed lists' summaries (A36 D6).
import test from "node:test";
import assert from "node:assert/strict";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";
import { failed } from "../hub/static/js/now.js";

const START = 1_793_854_800;
const DAY = { day: "2026-11-05", start: START, end: START + 86_400, now: START + 15.5 * 3600,
  lanes: [{ id: "printer", label: "X2D", source: "Bambuddy", available: true, marks: [] }],
  counts: { finished: 2, failed: 0, power: 0, updates: 1 } };
const LIVE = { status: "live", source: "Bambuddy", observed_at: new Date().toISOString() };
const PRINTING = { state: "printing", percent: 45, progress: 45, minutes_left: 30, job_name: "Clip.gcode.3mf", layer_num: 12,
  total_layers: 40, nozzle_temp: 220, bed_temp: 60, filament_type: "PLA", ams_humidity: 21, actions: ["pause"], telemetry: LIVE };
const PRINTER_REC = { id: "printer", state: "printing", severity: "ok", headline: "Printing",
  detail: { progress: 45, layer: 12, total_layers: 40, job: "Clip.gcode.3mf" }, actions: [{ name: "pause" }] };

// Home as now.js mounts it: the dashboard, and the line and weather that close the page.
function home() {
  const env = install();
  const state = { summary: env.document.createElement("p"), outside: env.document.createElement("div") };
  state.hero = env.document.createElement("section");
  state.hero.append(state.summary, state.outside);
  mountDashboard(state, env.root());
  return { env, state, hd: state.hd, done: () => env.uninstall() };
}

// What every section must say once no read answered: its source's `source_down` words, in place.
function assertAllDown(k, when) {
  const { hd, state } = k;
  assert.equal(hd.root.querySelectorAll(".ui-skeleton").length, 0, `${when}: no skeleton is left waiting`);
  assert.equal(hd.root.querySelector(".hd-plate"), null, `${when}: no plate without a reading`);
  assert.match(text(hd.needs), /Needs you isn't answering\. Pi Hub's record list isn't answering\./, `${when}: Needs you`);
  assert.doesNotMatch(text(hd.needs), /Nothing needs you/, `${when}: never all clear`);
  assert.equal(text(hd.needsCount), "?", `${when}: the count is unknown, not none`);
  const rows = [...hd.rack.querySelectorAll("li[data-row]")];
  assert.deepEqual(rows.map((li) => li.dataset.row), ["printer", "pi", "network", "storage", "week"], `${when}: every row stays`);
  for (const li of rows) {
    assert.match(text(li), /isn't answering/, `${when}: the ${li.dataset.row} row says its source is down`);
    assert.equal(li.dataset.lamp, "unknown", `${when}: the ${li.dataset.row} row's lamp is unknown`);
  }
  assert.equal(hd.others.childNodes.length, 0, `${when}: no "other things are fine" without the records`);
  assert.equal(text(hd.plot), "Pi Hub isn't answering", `${when}: Today`);
  assert.deepEqual(hd.counts.querySelectorAll("b").map(text), ["—", "—", "—", "—"], `${when}: no count reads 0`);
  // One failure message: the page's notice (main.js, with Retry). Home's closing line adds no second one.
  assert.equal(state.summary.hidden, true, `${when}: the closing line is hidden`);
  assert.equal(text(state.summary), "", `${when}: and holds no second failure message`);
}

test("the hub unreachable on first load: every section says its source is down, and nothing is left loading", () => {
  const k = home();
  try {
    assert.ok(k.hd.root.querySelectorAll(".ui-skeleton").length > 10, "loading draws skeletons");
    failed(k.state);
    assertAllDown(k, "first load");
    assert.equal(k.state.hero.hidden, true, "nothing in the closing block, so it is not drawn");
  } finally { k.done(); }
});

test("the hub unreachable after a good load: each section goes to source down, as it does when its own read fails", () => {
  const k = home();
  try {
    const needs = { count: 1, unread: [], items: [{ id: "x", title: "E-026: Send it", tone: "warn", kind: "ask", source: "Print lab" }] };
    renderDashboard(k.state, { today: DAY, records: [PRINTER_REC, { id: "plex", state: "idle", severity: "ok", headline: "Nothing playing" }],
      needs, now: { printer: PRINTING }, pi: { storage: [] }, backups: { available: true, repos: [] }, workshop: { week: { finished: 4, hours: 9 } } }, () => {});
    assert.ok(k.hd.root.querySelector(".hd-plate"), "the plate was drawn");
    assert.match(text(k.hd.needs), /E-026: Send it/);
    assert.equal(k.hd.others.querySelectorAll("li").length, 1);
    k.state.outside.append(k.env.document.createElement("p"));  // the weather line from the good load
    failed(k.state);
    assertAllDown(k, "after a good load");
    assert.doesNotMatch(text(k.hd.root), /E-026|Clip|45%|4 finished/, "no earlier reading is left looking current");
    assert.equal(k.state.hero.hidden, false, "the weather line keeps its block");
  } finally { k.done(); }
});
