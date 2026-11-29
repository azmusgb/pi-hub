// Home's states after the 28 Nov review: the hub unreachable (A8 D6), the X2D row beside the plate (A37 R4, R6) and
// the collapsed lists' summaries (A36 D6).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { countItems, drawBand, drawDial, mountDashboard, rackRows, renderDashboard } from "../hub/static/js/home-dashboard.js";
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
  assert.equal(hd.detail.hidden, true, `${when}: no "tap anything on the band" hint with nothing to tap`);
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

// One missed refresh must not wipe a drawn page: the page's notice says "Earlier information is still shown", and it is.
test("the hub unreachable after a good load: the sections stay as drawn, the decisions are marked not current", () => {
  const k = home();
  try {
    const needs = { count: 1, unread: [], items: [{ id: "x", title: "E-026: Send it", tone: "warn", kind: "ask", source: "Print lab" }],
      decisions: { open: [{ id: "d1", kind: "yesno", question: "Ship it?", options: [], recommended: null, link: null, answered_at: null, answer: null }], answered: [] } };
    renderDashboard(k.state, { today: DAY, records: [PRINTER_REC, { id: "plex", state: "idle", severity: "ok", headline: "Nothing playing" }],
      needs, now: { printer: PRINTING }, pi: { storage: [] }, backups: { available: true, repos: [] }, workshop: { week: { finished: 4, hours: 9 } } }, () => {});
    k.state.outside.append(k.env.document.createElement("p"));  // the weather line from the good load
    k.state.summary.textContent = "All quiet at home.";
    k.state.summary.hidden = false;
    const before = { rack: text(k.hd.rack), needs: text(k.hd.needs), counts: text(k.hd.counts), others: text(k.hd.others) };
    assert.match(before.rack, /Clip/);
    assert.match(before.needs, /E-026: Send it/);
    assert.equal(text(k.hd.decisions.querySelector(".ui-decisions__status")), "");
    failed(k.state);
    assert.deepEqual({ rack: text(k.hd.rack), needs: text(k.hd.needs), counts: text(k.hd.counts), others: text(k.hd.others) }, before,
      "Systems, Needs you, the counts and the other-things list are the earlier reading");
    assert.ok(k.hd.root.querySelector(".hd-plate"), "the plate stays");
    assert.equal(k.hd.plot.querySelector(".hd-band__down"), null, "Today is not replaced");
    assert.doesNotMatch(text(k.hd.root), /isn't answering/, "nothing is redrawn as down");
    assert.equal(k.hd.decisions.querySelectorAll(".ui-decision").length, 1, "the decision stays");
    assert.equal(k.hd.decisions.querySelector(".ui-decisions__status").dataset.kind, "stale", "marked not current");
    assert.equal(k.state.summary.hidden, true, "the closing line is hidden");
    assert.equal(text(k.state.summary), "", "and holds no second failure message, nor the earlier all-quiet line");
    assert.equal(k.state.hero.hidden, false, "the weather line keeps its block");
    failed(k.state);  // a second miss changes nothing more
    assert.equal(text(k.hd.rack), before.rack);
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

// A37 R4, R6: the plate holds the print's readings, so the X2D row beside it says the job and nothing the plate says.
test("the X2D row beside the plate is the job name only; without the plate it keeps its readings", () => {
  const src = { now: { printer: PRINTING }, records: [PRINTER_REC], nowTs: START + 3600 };
  const row = (over) => rackRows({ ...src, ...over }).find((r) => r.id === "printer");
  const beside = row({ plateShown: true });
  assert.equal(beside.detail, "Clip");
  assert.deepEqual(beside.readings, [], "no reading the plate already shows");
  assert.equal(beside.figure, null);
  assert.deepEqual([beside.lamp, beside.chip], ["run", "Printing"], "its lamp and state stay");
  assert.equal(row({}).detail, "Clip", "the plate's own rule decides when nothing is passed");

  const alone = row({ plateShown: false });
  assert.equal(alone.detail, "Clip, Layer 12/40, Nozzle 220°, Bed 60°, PLA, AMS 21%");
  assert.deepEqual(alone.readings.map((r) => r.label || r.kind), ["ring", "Layer", "Nozzle", "Bed", "Filament", "AMS humidity"]);
  assert.equal(alone.figure.value, "45%");

  // Idle, and a print whose source went quiet: no plate, so the row is as it was.
  const idle = rackRows({ now: { printer: { ...PRINTING, state: "idle", percent: null } }, nowTs: START + 3600,
    records: [{ id: "printer", state: "idle", severity: "ok", detail: {} }] }).find((r) => r.id === "printer");
  assert.equal(idle.detail, "Nozzle 220°, Bed 60°, PLA, AMS 21%");
  assert.equal(idle.readings.length, 4);
  const stale = rackRows({ now: { printer: PRINTING }, nowTs: START + 3600,
    records: [{ ...PRINTER_REC, stale: true, as_of: START + 60 }] }).find((r) => r.id === "printer");
  assert.match(stale.detail, /^Last seen .*Bambuddy isn't answering$/);
  assert.equal(stale.readings.length, 6);
});

test("drawn: with the plate up, the X2D row shows the job and none of the plate's readings", () => {
  const k = home();
  try {
    renderDashboard(k.state, { today: null, records: [PRINTER_REC], needs: { count: 0, unread: [], items: [] }, now: { printer: PRINTING } }, () => {});
    assert.ok(k.hd.root.querySelector(".hd-plate"));
    const row = k.hd.rack.querySelector('[data-row="printer"]');
    assert.equal(text(row.querySelector(".ui-row__detail")), "Clip");
    assert.doesNotMatch(text(row), /Layer|Nozzle|Bed|PLA|AMS|45%/);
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
test("Heads up and the other-things list share one summary that keeps its disclosure mark", () => {
  const k = home();
  try {
    renderDashboard(k.state, { today: null, records: [{ id: "plex", state: "idle", severity: "ok", headline: "Nothing playing" }],
      needs: { count: 0, heads_up_count: 1, unread: [], items: [{ id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather", detail: "Wind advisory" }] } }, () => {});
    const summaries = [k.hd.needs.querySelector("details.hd-heads-up > summary"), k.hd.others.querySelector("details > summary")];
    assert.deepEqual(summaries.map((s) => s.className), ["hd-summary", "hd-summary"]);
    assert.equal(text(summaries[1]), "1 other thing is fine");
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
test("Home's stylesheet keeps the accent for focus, the contract's three weights and the plate's radius", () => {
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const accent = [...css.matchAll(/([^{}]+)\{([^{}]*--ui-accent[^{}]*)\}/g)].map((m) => m[1].trim());
  assert.ok(accent.length > 0 && accent.every((sel) => sel.includes(":focus-visible")), `accent outside a focus ring: ${accent.join(" | ")}`);
  const rule = (sel) => css.match(new RegExp(`(^|[\\n,])\\s*${sel.replace(/[.]/g, "\\.")}[^{}]*\\{([^}]*)\\}`))?.[2] || "";
  assert.match(rule(".hd-k-run"), /color: var\(--ui-ok\); fill: var\(--ui-ok\)/, "running is the ok colour");
  assert.match(rule(".hd-k-deployed"), /color: var\(--ui-text\); fill: var\(--ui-text\)/, "shipped is the text colour");
  for (const ghost of [".hd-band__ghost", ".hd-dial__ghost"]) assert.match(rule(ghost), /stroke: var\(--ui-ok\)/, `${ghost}: the running print's time to go`);
  const weights = [...css.matchAll(/font-weight:\s*(\d+)|font:\s*(\d+)\s/g)].map((m) => m[1] || m[2]);
  assert.ok(weights.length >= 8, "the weights were found");
  assert.deepEqual([...new Set(weights)].filter((w) => !["400", "600", "700"].includes(w)), []);
  assert.match(rule(".hd-band"), /border-radius: var\(--ui-r-2\)/);
  assert.match(readFileSync(new URL("../hub/static/ui/components.css", import.meta.url), "utf8"), /\.ui-faceplate\{[^}]*border-radius:var\(--ui-r-2\)/, "the plate's");
});

test("the updates-shipped count is drawn as shipped (text), not as something running", () => {
  const kinds = Object.fromEntries(countItems({ finished: 2, failed: 1, power: 3, updates: 1 }).map((c) => [c.key, c.kind]));
  assert.deepEqual(kinds, { finished: "ok", failed: "bad", power: "warn", updates: "deployed" });
  assert.equal(countItems({ updates: 0 }).find((c) => c.key === "updates").kind, "none", "a zero stays plain");
});

// Running and finished are both the ok colour, so the running mark carries the kit's live treatment (ui-chip--live: a
// halo in 28% of its own colour), still, on the band and on the dial. The pulse is extra and only where motion is allowed.
test("a running print is told from a finished one by a still halo, on the band and on the dial", () => {
  const H = 3600, now = START + 18 * H;
  const d = { ...DAY, now, lanes: [{ id: "printer", label: "X2D", source: "Bambuddy", available: true, marks: [
    { start: START + 2 * H, end: START + 9 * H, kind: "ok", title: "Clip: Finished" },
    { start: START + 17 * H, end: now, until: now + 3 * H, kind: "run", title: "E-026: Printing" }] }] };
  const env = install();
  try {
    const band = env.document.createElement("div");
    drawBand(band, d, 1200);
    assert.deepEqual(band.querySelectorAll(".hd-band__fill").map((r) => r.getAttribute("class")),
      ["hd-band__fill hd-k-ok", "hd-band__fill hd-k-run"], "the band's halo is CSS on the running fill");

    const dial = env.document.createElement("div");
    drawDial(dial, d, 390, 16);
    const [done, running] = dial.querySelectorAll(".hd-dial__mark");
    assert.equal(done.querySelector(".hd-dial__live"), null, "a finished print has no halo");
    const kids = running.childNodes.map((n) => n.getAttribute("class"));
    assert.deepEqual(kids, ["hd-dial__hit", "hd-dial__live", "hd-dial__halo", "hd-dial__ghost", "hd-dial__fill hd-k-run"],
      "under the lit halo and the fill");
    const live = running.querySelector(".hd-dial__live"), fill = running.querySelector(".hd-dial__fill");
    assert.equal(live.getAttribute("d"), fill.getAttribute("d"), "the same arc");
    assert.equal(Number(live.getAttribute("stroke-width")), Number(fill.getAttribute("stroke-width")) + 6, "3 px either side, as the kit's halo");
    assert.equal(dial.querySelectorAll(".hd-dial__live").length, 1, "the running mark only");
  } finally { env.uninstall(); }

  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const still = css.slice(0, css.indexOf("@media (prefers-reduced-motion"));
  const HALO = /stroke: color-mix\(in srgb, currentColor 28%, transparent\)/;
  assert.match(still.match(/\.hd-band__fill\.hd-k-run \{([^}]*)\}/)?.[1] || "", HALO, "the band's, outside the motion block");
  assert.match(still.match(/\.hd-band__fill\.hd-k-run \{([^}]*)\}/)?.[1] || "", /paint-order: stroke/, "outside the bar, not over it");
  assert.match(still.match(/\.hd-dial__live \{([^}]*)\}/)?.[1] || "", HALO, "the dial's, outside the motion block");
  assert.match(readFileSync(new URL("../hub/static/ui/components.css", import.meta.url), "utf8"),
    /\.ui-chip--live::before\{box-shadow:0 0 0 3px color-mix\(in srgb,currentColor 28%,transparent\)\}/, "the kit's live halo it copies");
  const pulsing = [...css.matchAll(/([^{}]+)\{[^{}]*animation:\s*hd-pulse/g)].map((m) => m[1].trim().split(/,\s*/)).flat();
  assert.deepEqual(pulsing, [".hd-band__fill.hd-k-run", ".hd-dial__fill.hd-k-run"], "the pulse covers both, and nothing else");
  assert.ok(css.indexOf("animation: hd-pulse") > css.indexOf("@media (prefers-reduced-motion: no-preference)"), "only where motion is allowed");
});

// The line under Today invites a tap on the band or dial and says what a mark was: with Today down there is neither.
test("the hint under Today is hidden while Today is down, and returns when Today draws", () => {
  const k = home();
  try {
    const draw = (today) => renderDashboard(k.state, { today, records: [], needs: { count: 0, unread: [], items: [] } }, () => {});
    assert.equal(k.hd.detail.hidden, false, "loading: the line keeps its place under the skeleton");
    draw(null);
    assert.equal(text(k.hd.plot), "Pi Hub isn't answering");
    assert.equal(k.hd.detail.hidden, true);
    draw(DAY);
    assert.equal(k.hd.detail.hidden, false, "Today is back, and so is its line");
    k.hd.detail.textContent = "X2D: Clip, 9:00 AM";  // what a tapped mark said
    draw(null);
    assert.equal(k.hd.detail.hidden, true, "nor does an earlier mark's line stay under a band that is down");
    draw(DAY);
    failed(k.state);  // a failed refresh keeps Today as drawn, and its line with it
    assert.equal(k.hd.detail.hidden, false);
  } finally { k.done(); }
});
