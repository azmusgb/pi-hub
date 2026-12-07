// Home as a dashboard (amendment A8, reshaped by A40; plan 2026-11-05-a8-home-dashboard, P2): Needs you's order and
// badge, the asks' words, the hub's own conditions, and what Home no longer carries. The ruler is tested in
// test_home_day.mjs, the fine line and All systems in test_home_rest.mjs, the head's sentence in test_a37_home_readout.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { needMark, needTitle, needsOrder } from "../hub/static/js/home-needs.js";
import * as controlRoom from "../hub/static/js/control-room.js";

const { mergeProblems, problemsBadge } = controlRoom;
const START = 1_793_854_800;  // a local midnight; the day's own bounds are what the ruler uses
const day = (over = {}) => ({
  day: "2026-11-05", start: START, end: START + 86_400, now: START + 15.5 * 3600,
  lanes: [
    { id: "printer", label: "X2D", source: "Bambuddy", available: true, marks: [] },
    { id: "workshop_display", label: "Workshop display", source: "The hub's history", available: true, marks: [] },
    { id: "pi", label: "Raspberry Pi", source: "The hub's history", available: true, marks: [] },
    { id: "backups", label: "Backups", source: "Backrest", available: true, marks: [] },
    { id: "updates", label: "Updates", source: "Pi Hub", available: true, marks: [] },
  ],
  counts: { finished: 0, failed: 0, power: 0, updates: 0 },
  ...over,
});
const kitInstall = () => {
  const env = install();
  return { env, done() { env.uninstall(); } };
};

test("Needs you lists bad first, then attention, then the rest, keeping order within each", () => {
  const order = needsOrder([
    { id: "a", tone: "warn" }, { id: "b", tone: "bad" }, { id: "c", kind: "record", tone: "warn" }, { id: "d", tone: "bad" },
  ]).map((p) => p.id);
  assert.deepEqual(order, ["b", "d", "c", "a"]);
});

test("Ad blocking paused is deliberate: it is not a Need, and the badge counts the list it shows", () => {
  const records = [
    { id: "adguard", state: "paused", severity: "attention", headline: "Ad blocking paused" },
    { id: "plex", state: "stopped", severity: "problem", headline: "Movies has stopped" },
  ];
  const needs = { count: 0, items: [], unread: [] };
  const probs = needsOrder(mergeProblems(records, needs));
  assert.deepEqual(probs.map((p) => p.recordId || p.id).filter((id) => /adguard/.test(id)), []);
  assert.equal(problemsBadge(needs, probs).count, probs.length);
  assert.ok(probs.length >= 1, "Movies still needs you");
});

test("the hub's own Ad blocking need is left out while the record says paused, and kept when records didn't answer", () => {
  const needs = { count: 2, unread: [], items: [
    { id: "pi:Ad blocking", source: "Pi Hub", tone: "warn", title: "Ad blocking", record: "adguard", link: "/network" },
    { id: "pi:Raspberry Pi", source: "Pi Hub", tone: "warn", title: "Raspberry Pi", record: "pi", link: "/system" }] };
  const paused = mergeProblems([{ id: "adguard", state: "paused", severity: "attention" }, { id: "pi", state: "power", severity: "attention" }], needs);
  assert.deepEqual(paused.map((p) => p.id), ["pi:Raspberry Pi"]);
  assert.equal(problemsBadge(needs, paused).count, 1, "the badge counts the list, not the hub's raw count");
  const off = mergeProblems([{ id: "adguard", state: "not_answering", severity: "problem" }], needs);
  assert.ok(off.some((p) => p.id === "pi:Ad blocking"), "ad blocking that failed still needs you");
  assert.equal(mergeProblems(null, needs).length, 2, "no records: nothing is hidden on a guess");
});

test("a hub need that stands for a record lights that record's lane", () => {
  const d = day();
  d.lanes[2].marks = [{ at: START + 100, kind: "warn", title: "Low voltage seen" }];
  assert.deepEqual(needMark({ kind: "need", record: "pi", about: "" }, d), { lane: "pi", index: 0 });
});

test("a Print lab need still lights the print when it is held or stale (drawn other, not run)", () => {
  for (const title of ["B: Paused, 40%", "B: reading out of date"]) {
    const d = day();
    d.lanes[0].marks = [{ start: START, end: START + 50, kind: "other", title: "Odd: Aborted" },
      { start: START + 60, end: d.now, kind: "other", title }];
    assert.deepEqual(needMark({ kind: "need", source: "Print lab" }, d), { lane: "printer", index: 1 }, title);
  }
  const d = day();
  d.lanes[0].marks = [{ start: START, end: START + 50, kind: "other", title: "Odd: Aborted" }];
  assert.equal(needMark({ kind: "need", source: "Print lab" }, d), null, "an ended print is not the one asking");
});

test("a need lights its lane's newest mark today; a Print lab need lights the running print", () => {
  const d = day();
  d.lanes[2].marks = [{ at: START + 100, kind: "warn", title: "Low voltage seen" }, { at: START + 900, kind: "warn", title: "Low voltage seen" }];
  d.lanes[0].marks = [{ start: START, end: START + 50, kind: "ok", title: "A" }, { start: START + 60, end: d.now, kind: "run", title: "B" }];
  assert.deepEqual(needMark({ kind: "record", recordId: "pi" }, d), { lane: "pi", index: 1 });
  assert.deepEqual(needMark({ kind: "need", source: "Print lab" }, d), { lane: "printer", index: 1 });
  assert.equal(needMark({ kind: "record", recordId: "pc" }, d), null);
  d.lanes[2] = { ...d.lanes[2], available: false };
  assert.equal(needMark({ kind: "record", recordId: "pi" }, d), null, "a lane that didn't answer lights nothing");
});

test("a stale paused print's Needs you row is worded as its last reading, and stays an ask", () => {
  const rec = { id: "printer", state: "paused", severity: "attention", headline: "Bambu X2D: paused", stale: true,
    cause: "Bambuddy not answering since 14:00; last read 12 min ago." };
  const [row] = mergeProblems([rec], null);
  assert.equal(row.itemKind, "ask");
  assert.doesNotMatch(row.title, /: paused$/);
  assert.match(row.title, /^Bambu X2D was paused when last read$/);
  assert.match(row.detail, /last read 12 min ago/);
  const [fresh] = mergeProblems([{ ...rec, stale: false }], null);
  assert.equal(fresh.title, "Bambu X2D: paused", "a fresh reading keeps the present tense");
});

// A40: the page is Needs you, Today and what is fine, with no camera, no plate and no Ask block of its own.
test("Home renders Needs you, Today and the fine line, with no camera, no plate and no Ask block", async () => {
  const env = install();
  try {
    const { mountDashboard, renderDashboard, leaveDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {};
    const parent = env.root();
    mountDashboard(state, parent);
    assert.deepEqual(state.hd.root.children.map((c) => c.className), ["hd-needs", "hd-day", "hd-rest"], "Today follows Needs you, then the rest");
    const d = day();
    d.lanes[0].marks = [{ start: START + 3600, end: START + 7200, kind: "ok", title: "Clip: Finished" }];
    renderDashboard(state, { today: d, records: [{ id: "pc", state: "off", severity: "problem", headline: "The PC is off" }],
      needs: { count: 0, items: [], unread: [] }, now: {} }, () => {});
    assert.ok(parent.querySelector(".hd-ruler"));
    assert.ok(parent.querySelector(".hd-needs"));
    assert.equal(parent.querySelectorAll("img").length, 0, "no camera on Home (A8)");
    assert.equal(parent.querySelector(".hd-plate"), null, "no plate: the printer's faceplate and Pause are Workshop's (A39 D1)");
    assert.equal(parent.querySelector("[data-ask-assistant]"), null, "the head's Ask button is the way in (A40 D6)");
    assert.equal(state.probs.length, 1);
    leaveDashboard(state);
    assert.equal(state.hd, null);
    renderDashboard(state, { today: d }, () => {});  // a read that lands after leaving draws nothing
  } finally { env.uninstall(); }
});

test("Needs you never says all clear when its sources didn't answer, and has no list to count when neither answered", async () => {
  const k = kitInstall();
  try {
    const { mountDashboard, renderDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {}, parent = k.env.root();
    mountDashboard(state, parent);
    renderDashboard(state, { today: null, records: null, needs: null }, () => {});
    assert.equal(state.probs, null);
    assert.doesNotMatch(text(state.hd.needs), /Nothing needs you/);
    assert.match(text(state.hd.needs), /Needs you isn't answering/);
    renderDashboard(state, { today: null, records: [], needs: null }, () => {});
    assert.deepEqual(state.probs, []);
    assert.doesNotMatch(text(state.hd.needs), /Nothing needs you/);
    assert.match(text(state.hd.needs), /Needs you isn't answering/);
    renderDashboard(state, { today: null, records: null, needs: { count: 1, unread: [], items: [{ id: "x", title: "E-026: Send it", tone: "warn", source: "Print lab" }] } }, () => {});
    assert.match(text(state.hd.needs), /E-026: Send it/);
    assert.match(text(state.hd.needs), /Pi Hub's record list isn't answering/);
    renderDashboard(state, { today: null, records: [], needs: { count: 0, unread: [], items: [] } }, () => {});
    assert.equal(text(state.hd.needs), "", "it answers with nothing: the sentence says so, the column draws nothing");
    assert.equal(state.hd.needsSection.hidden, true);
  } finally { k.done(); }
});

// /api/needs answers, but says a source of its own couldn't be read (`unread`, hub/needs.py): the list is not known
// to be empty, so Home names that source, as the wall does (wallNeeds), with or without items.
test("Needs you names a source the hub couldn't read, and never says nothing needs you without it", async () => {
  const k = kitInstall();
  try {
    const { mountDashboard, renderDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {}, parent = k.env.root();
    mountDashboard(state, parent);
    renderDashboard(state, { today: null, records: [], needs: { count: 0, items: [], unread: ["Local AI"] } }, () => {});
    assert.deepEqual(state.probs, []);
    assert.doesNotMatch(text(state.hd.needs), /Nothing needs you/);
    assert.match(text(state.hd.needs), /Couldn't check Local AI\. It will keep trying\./);
    const item = { id: "x", title: "E-026: Send it", tone: "warn", source: "Print lab" };
    renderDashboard(state, { today: null, records: [], needs: { count: 1, items: [item], unread: ["Local AI"] } }, () => {});
    assert.match(text(state.hd.needs), /E-026: Send it/);
    assert.match(text(state.hd.needs), /Couldn't check Local AI\./, "the list it has, and what is missing from it");
    assert.equal(problemsBadge({ count: 1, items: [item], unread: ["Local AI"] }, state.probs).count, 1, "the one ask is counted");
    renderDashboard(state, { today: null, records: null, needs: { count: 0, items: [], unread: ["Local AI", "Print lab"] } }, () => {});
    assert.doesNotMatch(text(state.hd.needs), /Nothing needs you/);
    assert.match(text(state.hd.needs), /Couldn't check Local AI or Print lab\. Pi Hub's record list isn't answering\. It will keep trying\./);
    for (const unread of [[], undefined, "Local AI"]) {  // nothing unread, or not a list: the hub read all it has
      renderDashboard(state, { today: null, records: [], needs: { count: 0, items: [], unread } }, () => {});
      assert.equal(text(state.hd.needs), "");
      assert.equal(state.hd.needsSection.hidden, true);
    }
  } finally { k.done(); }
});

// A36 D6 & D7: Home draws asks under Needs you (with the count and badge counting asks only) and collapses
// heads-up conditions to one summary line ("2 heads up: Wind advisory, Pi 72 °C") that opens on tap.
test("A36 D6/D7: Home counts asks only, collapses Heads up by default, and shows Nothing needs you when only heads up exist", async () => {
  const k = kitInstall();
  try {
    const { mountDashboard, renderDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {}, parent = k.env.root();
    mountDashboard(state, parent);
    const items = [
      { id: "pi:lab:hex:E-028", source: "Print lab", tone: "warn", kind: "ask", title: "E-028: Fix the plan",
        detail: "Missing wall thickness.", more: "outer_wall_mm: required", link: "/lab?p=hex&e=E-028",
        action: { key: "fix_plan", link: "/lab?p=hex&e=E-028" } },
      { id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather",
        detail: "Wind advisory", until: "2026-11-25T18:00:00-05:00", link: "/weather", record: "weather" },
      { id: "pi:Raspberry Pi", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Raspberry Pi",
        detail: "Pi 72 °C. Slowed by heat earlier.", link: "/system", record: "pi" },
    ];
    const needs = { count: 1, heads_up_count: 2, unread: [], items };
    renderDashboard(state, { today: null, records: [], needs }, () => {});
    assert.equal(state.probs.filter((p) => p.itemKind !== "heads_up").length, 1, "only the 1 ask is an ask");
    assert.equal(problemsBadge(needs, state.probs).count, 1, "nav badge counts only asks");
    const box = state.hd.needs.querySelector("details.hd-heads-up");
    assert.ok(box, "Heads up disclosure is drawn");
    assert.equal(box.open, false, "collapsed by default (A36 Call 1)");
    assert.equal(text(box.querySelector("summary")), "2 heads up: Wind advisory, Pi 72 °C");
    assert.equal(box.querySelectorAll('.ui-need[data-kind="heads_up"]').length, 2);
    // The ask row carries its Details disclosure for `more` (A37 R5)
    assert.equal(text(state.hd.needs.querySelector(".ui-need__more")), "outer_wall_mm: required");

    // No asks and 2 heads up: the collapsed Heads up line stands alone; the sentence says nothing needs you (A36 D7, A40 calm)
    const onlyHeadsUp = { count: 0, heads_up_count: 2, unread: [], items: items.slice(1) };
    renderDashboard(state, { today: null, records: [], needs: onlyHeadsUp }, () => {});
    assert.equal(problemsBadge(onlyHeadsUp, state.probs).count, 0);
    assert.equal(state.hd.needs.querySelector(".ui-needs__empty"), null, "no calm line above it: the sentence says it");
    assert.ok(state.hd.needs.querySelector("details.hd-heads-up"));
  } finally { k.done(); }
});

test("a refresh puts keyboard focus back where it was", async () => {
  const k = kitInstall();
  try {
    const { mountDashboard, renderDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {}, parent = k.env.root();
    mountDashboard(state, parent);
    const src = { today: null, records: [{ id: "internet", state: "ok", severity: "ok" }, { id: "pc", state: "on", severity: "ok" }], needs: { count: 0, unread: [], items: [] }, now: {} };
    renderDashboard(state, src, () => {});
    const links = () => [...parent.querySelectorAll(".hd-sys a")];
    links()[1].focus();
    renderDashboard(state, src, () => {});
    assert.equal(document.activeElement, links()[1], "the second system's link has focus again");
  } finally { k.done(); }
});

// The hub titles its items by the thing ("Raspberry Pi"); Home says them as a person would (A40 D2), from the record's own state.
test("a hub condition is titled in a person's words from its record; an unread or foreign one keeps its own title", () => {
  const pi = { kind: "need", source: "Pi Hub", record: "pi", title: "Raspberry Pi" };
  assert.equal(needTitle(pi, [{ id: "pi", state: "hot", severity: "attention" }]), "The Pi is running hot");
  assert.equal(needTitle(pi, [{ id: "pi", state: "power", severity: "attention" }]), "Check the Pi’s power or temperature");
  for (const [power, title] of [["Slowed by heat earlier", "Heat slowed the Pi"], ["Under-voltage", "The Pi had low voltage"]]) {
    assert.equal(needTitle(pi, [{ id: "pi", state: "power", detail: { power } }]), title);
  }
  assert.equal(needTitle(pi, [{ id: "pi", state: "hot", severity: "attention", stale: true }]), "Raspberry Pi", "a stale record isn't said as now");
  assert.equal(needTitle(pi, [{ id: "pi", state: "ok", severity: "ok" }]), "Raspberry Pi", "a state with no words of its own");
  assert.equal(needTitle(pi, null), "Raspberry Pi", "no records: nothing is guessed");
  assert.equal(needTitle({ ...pi, source: "Print lab" }, [{ id: "pi", state: "hot" }]), "Raspberry Pi", "another source's item is its own");
  assert.equal(needTitle({ kind: "need", source: "Print lab", title: "E-028: Fix the plan" }, []), "E-028: Fix the plan");
  assert.equal(needTitle({ kind: "record", recordId: "printer", title: "Bambu X2D: Failed" }, [{ id: "printer", state: "failed", severity: "problem" }]), "The X2D stopped the print");
  assert.equal(needTitle({ kind: "record", recordId: "internet", title: "Internet: down" }, [{ id: "internet", state: "down", severity: "problem" }]), "The internet is down");
});

test("the asks are drawn with their titles in a person's words and the source's own reason", async () => {
  const k = kitInstall();
  try {
    const { mountDashboard, renderDashboard } = await import("../hub/static/js/home-dashboard.js");
    const state = {}, parent = k.env.root();
    mountDashboard(state, parent);
    const needs = { count: 2, heads_up_count: 0, unread: [], items: [
      { id: "pi:Raspberry Pi", source: "Pi Hub", tone: "warn", kind: "ask", title: "Raspberry Pi", detail: "Pi 79 °C. Running hot at 79 °C.", link: "/system", record: "pi" },
      { id: "pi:lab:hex:E-028", source: "Print lab", tone: "warn", kind: "ask", title: "E-028: Fix the plan", detail: "Geometry differs from the baseline.", link: "/lab?p=hex&e=E-028",
        action: { key: "fix_plan", link: "/lab?p=hex&e=E-028" } }] };
    renderDashboard(state, { today: null, records: [{ id: "pi", state: "hot", severity: "attention", headline: "Pi 79 °C" }], needs, now: {} }, () => {});
    const titles = state.hd.needs.querySelectorAll(".ui-need__title").map(text);
    assert.deepEqual(titles, ["The Pi is running hot", "E-028: Fix the plan"]);
    assert.deepEqual(state.hd.needs.querySelectorAll(".ui-need__detail").map(text), ["Pi 79 °C. Running hot at 79 °C.", "Geometry differs from the baseline."], "the reasons are the sources' own");
    assert.equal(state.probs[0].title, "Raspberry Pi", "the badge and the Assistant's facts keep the item's own title");
  } finally { k.done(); }
});

test("the control room's page code is gone: nothing mounts it, and Home's camera timer doesn't look for it", () => {
  for (const name of ["mountControlRoom", "loadControlRoom", "leaveControlRoom", "setControlNeeds", "renderControlRoom", "calmSummaryText"]) {
    assert.equal(controlRoom[name], undefined, name);
  }
  const now = readFileSync(new URL("../hub/static/js/now.js", import.meta.url), "utf8");
  assert.doesNotMatch(now, /cr-hero|ControlRoom|openCamera\b|cameraOk/);
  assert.match(now, /mountDashboard\(state, state\.dash\)/);
});

test("Home's stylesheet and modules are linked and cached, and the stylesheet uses no tokens of its own", () => {
  const index = readFileSync(new URL("../hub/static/index.html", import.meta.url), "utf8");
  const sw = readFileSync(new URL("../hub/static/sw.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8");
  assert.match(index, /href="\/static\/home-dashboard\.css"/);
  assert.match(sw, /"\/static\/home-dashboard\.css"/);
  for (const file of ["dashboard", "day", "needs", "rest", "reading", "decisions"]) assert.match(sw, new RegExp(`"/static/js/home-${file}\\.js"`), file);
  assert.doesNotMatch(css, /^\s*--[a-z]/m, "no new custom properties (plan decision 9)");
  assert.doesNotMatch(css, /var\(--(?!ui-)/, "only the kit's --ui-* tokens");
  // A10 D4: the fluid root scales Home on the TV; no zoom
  assert.doesNotMatch(css, /zoom\s*:/);
});

// appliance-ui kit audit row 8 (design-system audit, 27 Nov 2026): the empty Needs-you line is the kit's word
// (ui/needs.js EMPTY). Home takes it from the kit and keeps no copy.
test("Home keeps no copy of the kit's empty line", () => {
  const kitEmpty = globalThis.ApplianceNeeds.renderList([], { doc: { createElement: () => ({}) } }).textContent;
  assert.ok(kitEmpty && kitEmpty.length > 10, "the kit draws an empty line");
  for (const file of ["dashboard", "needs", "rest", "day"]) {
    const src = readFileSync(new URL(`../hub/static/js/home-${file}.js`, import.meta.url), "utf8");
    assert.ok(!src.includes(kitEmpty), `home-${file}.js holds its own copy of the kit's empty line`);
  }
});
