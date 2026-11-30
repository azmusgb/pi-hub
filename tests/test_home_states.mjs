// Home's states after the 28 Nov review, as A40 reshapes them: the hub unreachable (A8 D6), the failed refresh (the lamps
// give up their last reading), the collapsed lists' summaries (A36 D6) and the contract the stylesheet keeps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";
import { failed } from "../hub/static/js/now.js";

const START = 1_793_854_800;
const DAY = { day: "2026-11-05", start: START, end: START + 86_400, now: START + 15.5 * 3600,
  lanes: [{ id: "printer", label: "X2D", source: "Bambuddy", available: true,
    marks: [{ start: START + 3600, end: START + 7200, kind: "ok", title: "Clip: Finished" }] }],
  counts: { finished: 2, failed: 0, power: 0, updates: 1 } };
const LIVE = { status: "live", source: "Bambuddy", observed_at: new Date().toISOString() };
const PRINTING = { state: "printing", percent: 45, progress: 45, minutes_left: 30, job_name: "Clip.gcode.3mf", layer_num: 12,
  total_layers: 40, nozzle_temp: 220, bed_temp: 60, filament_type: "PLA", ams_humidity: 21, actions: ["pause"], telemetry: LIVE };
const PRINTER_REC = { id: "printer", state: "printing", severity: "ok", headline: "Printing",
  detail: { progress: 45, layer: 12, total_layers: 40, job: "Clip.gcode.3mf" }, actions: [{ name: "pause" }] };

// Home as now.js mounts it: the dashboard alone (the summary line and the weather line closed the page before A40).
function home() {
  const env = install();
  const state = {};
  mountDashboard(state, env.root());
  return { env, state, hd: state.hd, done: () => env.uninstall() };
}

// What every section must say once no read answered: its source's `source_down` words, in place.
function assertAllDown(k, when) {
  const { hd } = k;
  assert.equal(hd.root.querySelectorAll(".ui-skeleton").length, 0, `${when}: no skeleton is left waiting`);
  assert.equal(hd.root.querySelector(".hd-plate"), null, `${when}: no plate without a reading`);
  assert.match(text(hd.needs), /Needs you isn't answering\. Pi Hub's record list isn't answering\./, `${when}: Needs you`);
  assert.doesNotMatch(text(hd.needs), /Nothing needs you/, `${when}: never all clear`);
  assert.equal(text(hd.rest), "Pi Hub's record list isn't answering.", `${when}: no list of fine systems without the records`);
  assert.equal(text(hd.plot), "Pi Hub isn't answering", `${when}: Today`);
  assert.equal(hd.detail.hidden, true, `${when}: no "point at a mark" hint with nothing to point at`);
}

test("the hub unreachable on first load: every section says its source is down, and nothing is left loading", () => {
  const k = home();
  try {
    assert.ok(k.hd.root.querySelectorAll(".ui-skeleton").length >= 2, "loading draws skeletons");
    failed(k.state);
    assertAllDown(k, "first load");
  } finally { k.done(); }
});

// One missed refresh must not wipe a drawn page: the page's notice says "Earlier information is still shown", and it is.
test("the hub unreachable after a good load: the sections stay as drawn, the decisions are marked not current", () => {
  const k = home();
  try {
    const needs = { count: 1, unread: [], items: [{ id: "x", title: "E-026: Send it", tone: "warn", kind: "ask", source: "Print lab" }],
      decisions: { open: [{ id: "d1", kind: "yesno", question: "Ship it?", options: [], recommended: null, link: null, answered_at: null, answer: null }], answered: [] } };
    renderDashboard(k.state, { today: DAY, records: [PRINTER_REC, { id: "plex", state: "idle", severity: "ok", headline: "Nothing playing" }],
      needs, now: { printer: PRINTING } }, () => {});
    const before = { needs: text(k.hd.needs), plot: text(k.hd.plot) };
    assert.match(before.needs, /E-026: Send it/);
    assert.match(text(k.hd.rest), /Plex/);
    assert.equal(text(k.hd.decisions.querySelector(".ui-decisions__status")), "");
    failed(k.state);
    assert.deepEqual({ needs: text(k.hd.needs), plot: text(k.hd.plot) }, before, "Needs you and Today are the earlier reading");
    assert.ok(k.hd.root.querySelector(".hd-ruler"), "Today is not replaced");
    assert.doesNotMatch(text(k.hd.root), /isn't answering/, "nothing is redrawn as down");
    assert.equal(k.hd.decisions.querySelectorAll(".ui-decision").length, 1, "the decision stays");
    assert.equal(k.hd.decisions.querySelector(".ui-decisions__status").dataset.kind, "stale", "marked not current");
    assert.match(text(k.hd.rest), /Fine when last read.*Not current/s, "and the systems say they are not current (test_home_rest.mjs: no lamp keeps its look)");
    failed(k.state);  // a second miss changes nothing more
    assert.equal(text(k.hd.needs), before.needs);
  } finally { k.done(); }
});

test("the hub unreachable twice before any good load: still source down everywhere, never a skeleton", () => {
  const k = home();
  try {
    failed(k.state);
    failed(k.state);
    assertAllDown(k, "second failure");
  } finally { k.done(); }
});

// A36 D6: "2 heads up: Wind advisory, Pi warm". The line names each condition, in the words Home's sentence uses for
// it, never only the device it is about.
test("the Heads up line names the conditions, not the devices", () => {
  const k = home();
  try {
    const hub = (title, detail, record) => ({ id: `pi:${title}`, source: "Pi Hub", tone: "warn", kind: "heads_up", title, detail, record });
    const items = [hub("Weather", "Wind advisory", "weather"), hub("Raspberry Pi", "Pi 72 °C. Slowed by heat earlier.", "pi"),
      { id: "localai:watch", source: "Local AI", tone: "warn", kind: "heads_up", title: "Nightly check ran late", detail: "It started at 03:40." }];
    const summary = () => text(k.hd.needs.querySelector("details.hd-heads-up > summary"));
    const draw = (list) => renderDashboard(k.state, { today: null, records: [], needs: { count: 0, heads_up_count: list.length, unread: [], items: list } }, () => {});
    draw(items.slice(1, 2));
    assert.equal(summary(), "1 heads up: Pi 72 °C");
    draw(items);
    assert.equal(summary(), "3 heads up: Wind advisory, Pi 72 °C, Nightly check ran late", "another source's item keeps its title");
    draw([...items, hub("Backups", "Mac backup is 2 days old.", "backups")]);
    assert.equal(summary(), "4 heads up: Wind advisory, Pi 72 °C, Nightly check ran late…", "three are named, then an ellipsis");
    draw([hub("Camera", "", "camera")]);
    assert.equal(summary(), "1 heads up: Camera", "an item with no condition wording falls back to its title");
  } finally { k.done(); }
});

// A8 finding 5, A36 D6: a closed list has to look openable. Both lists share one summary rule, and it keeps the
// browser's own disclosure mark (the kit's two summaries, ui-disclosure__summary and ui-need__summary, hide theirs).
test("Heads up and All systems share one summary that keeps its disclosure mark", () => {
  const k = home();
  try {
    renderDashboard(k.state, { today: null, records: [{ id: "plex", state: "idle", severity: "ok", headline: "Nothing playing" }],
      needs: { count: 0, heads_up_count: 1, unread: [], items: [{ id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather", detail: "Wind advisory" }] } }, () => {});
    const summaries = [k.hd.needs.querySelector("details.hd-heads-up > summary"), k.hd.rest.querySelector("details > summary")];
    assert.deepEqual(summaries.map((s) => s.className), ["hd-summary", "hd-summary"]);
    assert.equal(text(summaries[1]), "All systems");
  } finally { k.done(); }
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\.hd-heads-up__summary|\.hd-others__summary/, "the two copies are gone");
  const rule = css.match(/\.hd-summary \{([^}]*)\}/)?.[1] || "";
  assert.match(rule, /display: list-item/, "a summary's mark is drawn only while it is a list item");
  assert.doesNotMatch(rule, /list-style|display: (inline-)?flex/, "nothing hides the mark");
  assert.match(rule, /min-height: var\(--ui-target\)/);
  assert.doesNotMatch(css, /\.hd-summary::(-webkit-details-)?marker[^{]*\{[^}]*(display: none|content: (""|none))/, "nor a marker rule");
});

// The contract (DESIGN.md, Colour and Type; A37 R7): the accent is for actions, selection and the focus ring; three
// weights; a panel's corners are r-2, as the plate's.
test("Home's stylesheet keeps the accent for focus and the contract's three weights, and draws no panel", () => {
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const accent = [...css.matchAll(/([^{}]+)\{([^{}]*--ui-accent[^{}]*)\}/g)].map((m) => m[1].trim());
  assert.ok(accent.length > 0 && accent.every((sel) => sel.includes(":focus-visible")), `accent outside a focus ring: ${accent.join(" | ")}`);
  const rule = (sel) => css.match(new RegExp(`(^|[\\n,])\\s*${sel.replace(/[.]/g, "\\.")}[^{}]*\\{([^}]*)\\}`))?.[2] || "";
  assert.match(rule(".hd-k-run"), /color: var\(--ui-ok\); fill: var\(--ui-ok\)/, "running is the ok colour");
  assert.match(rule(".hd-k-deployed"), /color: var\(--ui-text\); fill: var\(--ui-text\)/, "shipped is the text colour");
  const weights = [...css.matchAll(/font-weight:\s*(\d+)|font:\s*(\d+)\s/g)].map((m) => m[1] || m[2]);
  assert.ok(weights.length >= 5, "the weights were found");
  assert.deepEqual([...new Set(weights)].filter((w) => !["400", "600", "700"].includes(w)), []);
  const panels = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /background:\s*var\(--ui-(surface|surface-2|bar)\)/.test(m[2]) && /border/.test(m[2]));
  assert.deepEqual(panels.map((m) => m[1].trim()), [], "no panel: Home is hairlines and rows (A40 D2)");
});
