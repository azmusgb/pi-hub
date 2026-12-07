// Home's Today as one ruler (amendment A40 D3): only lanes whose records carry real times are drawn, a lane with nothing
// to draw is absent, one that couldn't be read is said in words, and nothing is placed at a time the record doesn't give.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { dayRuler, downWords, drawRuler, markWhen, nextEvent, noDay, resetSweep, sweepOnce } from "../hub/static/js/home-day.js";
import { failed } from "../hub/static/js/now.js";
import { leaveDashboard, mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";

const START = 1_793_854_800, H = 3600;  // a local midnight
const lanes = () => [
  { id: "printer", label: "X2D", source: "Bambuddy", available: true, marks: [] },
  { id: "workshop_display", label: "Workshop display", source: "The hub's history", available: true, marks: [] },
  { id: "pi", label: "Raspberry Pi", source: "The hub's history", available: true, marks: [] },
  { id: "backups", label: "Backups", source: "Backrest", available: true, marks: [] },
  { id: "updates", label: "Updates", source: "Pi Hub", available: true, marks: [] },
];
const day = (over = {}) => ({ day: "2026-11-05", start: START, end: START + 24 * H, now: START + 15.5 * H, lanes: lanes(),
  counts: { finished: 0, failed: 0, power: 0, updates: 0 }, ...over });
const RUN = { start: START + 12 * H, end: START + 15.5 * H, until: START + 18 * H, kind: "run", title: "Clip: Printing, 40%" };
const withMarks = (printer, updates = []) => { const d = day(); d.lanes[0].marks = printer; d.lanes[4].marks = updates; return d; };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || ""} ${a} vs ${b}`);

test("only the print and the releases are drawn, and only when they have something dated", () => {
  const d = withMarks([RUN], [{ at: START + 9 * H, kind: "deployed", title: "Pi Hub updated" }]);
  d.lanes[2].marks = [{ at: START + H, kind: "warn", title: "Low voltage seen" }];  // power dips: not drawn
  d.lanes[3].marks = [{ at: START + 2 * H, kind: "ok", title: "Pi backed up" }];
  const m = dayRuler(d);
  assert.deepEqual(m.lanes.map((l) => l.id), ["printer", "updates"], "lanes that carry real times, and nothing else");
  assert.equal(dayRuler(withMarks([], [])).lanes.length, 0, "a lane with no data is absent, not an empty row");
  assert.deepEqual(dayRuler(withMarks([RUN], [])).lanes.map((l) => l.id), ["printer"]);
  assert.equal(noDay(dayRuler(withMarks([], []))), "Nothing dated yet today.");
  assert.equal(noDay(m), "");
});

test("a lane whose source didn't answer is named, never drawn as an empty quiet row", () => {
  const d = withMarks([RUN]);
  d.lanes[4] = { ...d.lanes[4], available: false, marks: [] };
  const m = dayRuler(d);
  assert.deepEqual(m.lanes.map((l) => l.id), ["printer"]);
  assert.equal(downWords(m), "Updates: Pi Hub isn't answering.");
  assert.equal(noDay(m), "", "something is said, so not 'nothing dated'");
  d.lanes[0] = { ...d.lanes[0], available: false, marks: [] };
  const both = dayRuler(d);
  assert.equal(both.lanes.length, 0);
  assert.equal(downWords(both), "X2D: Bambuddy isn't answering. Updates: Pi Hub isn't answering.");
  assert.equal(noDay(both), "", "unread is not the same as nothing dated");
});

test("the print is a bar from its start, solid to Now, dashed past it and running off the end; a release is a point", () => {
  const m = dayRuler(withMarks([RUN, { start: START + 2 * H, end: START + 3 * H, kind: "ok", title: "A: Finished" }],
    [{ at: START + 6 * H, kind: "deployed", title: "Pi Hub updated" }]));
  near(m.now, 15.5 / 24 * 100, "Now");
  const run = m.lanes[0].marks[0];
  near(run.from, 12 / 24 * 100, "starts at its start");
  near(run.solid, 3.5 / 24 * 100, "solid to Now");
  near(run.ghost.from, m.now, "dashed from Now");
  near(run.ghost.from + run.ghost.width, 18 / 24 * 100, "to its finish");
  assert.equal(m.lanes[0].marks[1].ghost, null, "a finished print has no dashed part");
  const dot = m.lanes[1].marks[0];
  assert.deepEqual([dot.solid, dot.ghost], [0, null]);
  near(dot.from, 25, "a release at its time");
  // finishing tomorrow: the dashed part runs off the ruler's end and stops at it
  const off = dayRuler(withMarks([{ ...RUN, until: START + 40 * H }])).lanes[0].marks[0];
  near(off.ghost.from + off.ghost.width, 100, "stops at the end");
  assert.equal(off.ghost.open, true, "and says it did not stop there: the print runs on past the ruler");
  assert.equal(dayRuler(withMarks([RUN])).lanes[0].marks[0].ghost.open, false, "a finish inside the day is a closed end");
  // a held print projects no finish
  assert.equal(dayRuler(withMarks([{ ...RUN, kind: "other", until: undefined }])).lanes[0].marks[0].ghost, null);
});

test("no time is invented: a mark without one is left out, and a day without bounds draws nothing", () => {
  const m = dayRuler(withMarks([{ kind: "ok", title: "No times" }, { start: START + H, kind: "ok", title: "No end" }, { start: START + 2 * H, end: START + 3 * H, kind: "ok", title: "Real" }]));
  assert.deepEqual(m.lanes[0].marks.map((x) => x.src.title), ["Real"]);
  assert.equal(m.lanes[0].marks[0].index, 2, "it keeps its place in the day's own list, so an ask can light it");
  for (const bad of [null, undefined, {}, day({ start: null }), day({ now: "x" }), day({ end: START })]) assert.equal(dayRuler(bad), null);
});

test("the ruler is placed by the day's real length: a 25-hour day, and a mark across the whole day", () => {
  const d = withMarks([{ start: START - H, end: START + 26 * H, kind: "other", title: "All day" }]);
  d.end = START + 25 * H; d.now = START + 24.5 * H;
  const m = dayRuler(d);
  const all = m.lanes[0].marks[0];
  assert.deepEqual([all.from, all.solid], [0, 100], "clipped to the day");
  near(m.hours[1].left, 6 / 25 * 100, "6a is 6 hours in");
  assert.equal(m.hours.at(-1).left, 100);
  assert.deepEqual(m.hours.map((x) => x.word), ["12a", "6a", "12p", "6p", "12a"]);
});

test("a mark's time in words: a point, a range, one from before midnight and one still going", () => {
  const d = day();
  assert.match(markWhen({ start: START - 600, end: START + 3600 }, d), /^until /);
  assert.equal(markWhen({ start: START - 600, end: d.now }, d), "since before midnight");
  assert.match(markWhen({ start: START + 3600, end: d.now }, d), /^since /);
  assert.match(markWhen({ start: START + 3600, end: START + 7200 }, d), / to /);
  assert.match(markWhen({ start: START + 3600, end: d.now, until: d.now + 1800 }, d), /done /);
  assert.match(markWhen({ at: START + 3600 }, d), /\d/);
});

test("the next calendar item is named, an all-day one by its title, and a past one not at all", () => {
  const now = START * 1000 + 10 * H * 1000;
  assert.equal(nextEvent([{ title: "Dentist", start: START + 11 * H }], now).endsWith("Dentist"), true);
  assert.match(nextEvent([{ title: "Dentist", start: START + 11 * H }], now), /^\d/);
  assert.equal(nextEvent([{ title: "Trash day", all_day: true, start: START }], now), "Trash day");
  assert.equal(nextEvent([{ title: "Old", start: START + 5 * H }], now), "");
  assert.equal(nextEvent(null, now), "");
  assert.equal(nextEvent([{ start: START + 11 * H }], now), "", "no title, nothing said");
});

const drawn = (d, onMark) => {
  const env = install();
  const host = env.document.createElement("div");
  const model = dayRuler(d);
  return { env, host, model, out: drawRuler(host, model, d, onMark) };
};

test("every mark is a 44 px target however thin it is drawn, in time order for the keyboard, with its words", () => {
  const d = withMarks([{ start: START + 7200, end: START + 7210, kind: "ok", title: "Clip: Finished" }, RUN], [{ at: START + 3600, kind: "deployed", title: "Pi Hub updated" }]);
  const k = drawn(d);
  try {
    const hits = k.host.querySelectorAll(".hd-ruler__hit");
    assert.equal(hits.length, 3);
    for (const hit of hits) {
      assert.equal(hit.tagName, "BUTTON", "keyboard reachable");
      assert.match(hit.style.width, /^max\(.*%, var\(--ui-target\)\)$/, "never under the kit's target, whatever it draws");
      assert.match(hit.style.left, /^clamp\(0px, calc\(.*% - max\(.*\/ 2\), calc\(100% - max\(/, "centred except when constrained by the track ends");
    }
    assert.deepEqual(hits.map((x) => x.getAttribute("aria-label").split(", ")[0]), ["X2D: Clip: Finished", "X2D: Clip: Printing", "Updates: Pi Hub updated"]);
    assert.match(hits[1].getAttribute("aria-label"), /done /);
    assert.deepEqual(Object.keys(k.out.marks), ["printer", "updates"]);
    assert.equal(k.out.marks.printer.length, 2);
    assert.equal(k.host.querySelectorAll(".hd-ruler__name").map(text).join(), "X2D,Updates");
    assert.equal(k.host.querySelector(".hd-ruler").getAttribute("aria-label"), "Today from midnight");
  } finally { k.env.uninstall(); }
});

test("pointing at, focusing or tapping a mark names it; the callback gets the day's own lane and mark", () => {
  const d = withMarks([RUN]);
  const heard = [];
  const k = drawn(d, (lane, m) => heard.push([lane.id, m.title]));
  try {
    const hit = k.host.querySelector(".hd-ruler__hit");
    for (const ev of ["mouseenter", "focus", "click"]) hit.dispatchEvent({ type: ev });
    assert.deepEqual(heard, [["printer", RUN.title], ["printer", RUN.title], ["printer", RUN.title]]);
  } finally { k.env.uninstall(); }
});

test("a mark's words that wrap above the ruler don't move the mark: the page scrolls by what they pushed it", () => {
  // Focus scrolls a mark clear of the tab bar, then its words fill the line above the ruler; a long print name wraps
  // there and pushed the focused mark down under the bar (shell-nav at 320 to 430 px).
  let grow = 48, top = 700;
  const k = drawn(withMarks([RUN]), () => { top += grow; });
  const root = globalThis.document.documentElement;
  const scrolled = [];
  globalThis.window.scrollBy = (x, y) => scrolled.push({ x, y, anchor: root.style.overflowAnchor });
  try {
    const hit = k.host.querySelector(".hd-ruler__hit");
    hit.getBoundingClientRect = () => ({ top });
    for (const ev of ["focus", "mouseenter", "click"]) hit.dispatchEvent({ type: ev });
    assert.deepEqual(scrolled, [1, 2, 3].map(() => ({ x: 0, y: 48, anchor: "none" })),
      "back by what the words pushed it, with the browser's own anchoring held off so the move isn't made twice");
    assert.equal(root.style.overflowAnchor, "", "anchoring is the browser's again after");
    scrolled.length = 0;
    grow = 0;
    hit.dispatchEvent({ type: "focus" });
    assert.deepEqual(scrolled, [], "words that fit move nothing");
  } finally { k.env.uninstall(); }
});

// Review of 222a229: a mouse leaving the ruler held the ruler, so what the pointer went to slid out from under it (the
// Today heading or a Needs summary above, +25 to +45 px; All systems below in two columns, +25 px). It holds what the
// pointer entered (relatedTarget, else what is under it), by the keyboard's rules. And at a phone page's end, giving the
// words their height back made the page shorter, so the browser clamped the scroll and moved the control Shift+Tab was
// going to (busy_long 390: 85 to 130 px): the page keeps its window's height through the shrink.
test("leaving the ruler holds what the pointer or focus went to, at the page's end too", () => {
  const held = (k, y) => { k.detail.style.minHeight = "75px"; k.page.style.minHeight = ""; k.win.scrollY = y; };
  let k = heldHome(() => 2000);
  try {
    const { win, page, above, below, mouse, top } = k;
    held(k, 300);
    let was = top(above);
    mouse("pointerleave", { relatedTarget: above });
    assert.equal(top(above), was, "up to the heading: it stays under the pointer");
    assert.equal(k.detail.style.minHeight, "", "and the words have their own height");
    held(k, 300);
    was = top(below);
    mouse("pointerleave", { relatedTarget: below });
    assert.equal(top(below), was, "down to the next section: it stays under the pointer");
    held(k, 300);
    globalThis.document.elementFromPoint = (x, y) => (x === 12 && y === 34 ? above : null);
    was = top(above);
    mouse("pointerleave", { clientX: 12, clientY: 34 });
    assert.equal(top(above), was, "no relatedTarget: what is under the pointer");
    assert.equal(win.scrollY, 300);
    assert.equal(page.style.minHeight, "1200px");
    // A pointer moved in steps crosses the gap between sections, and enters Home's own box (QA, 6b0831b): a box that holds
    // the ruler starts above the words, so holding it moved All systems up 45 px; holding the ruler instead moved the Today
    // heading 45 px when the steps went up, and All systems 25 px in two columns. So the words are let go only when the
    // pointer reaches something that isn't such a box, and that is what is held; back in the ruler, nothing happened.
    const { fire, detail } = k;
    globalThis.document.elementFromPoint = () => null;
    for (const [to, label] of [[below, "down"], [above, "up"]]) {
      held(k, 300);
      was = top(to);
      mouse("pointerleave", { relatedTarget: k.hd.root, clientX: 5, clientY: 400 });
      assert.equal(detail.style.minHeight, "75px", `${label}, in the gap: nothing let go yet`);
      fire("document", { type: "pointerover", target: k.hd.root });
      fire("document", { type: "pointerover", target: globalThis.document.body });
      assert.equal(detail.style.minHeight, "75px", `${label}: still over boxes that hold the ruler`);
      fire("document", { type: "pointerover", target: to });
      assert.equal(detail.style.minHeight, "", `${label}: reached a control, the words have their own height`);
      assert.equal(top(to), was, `${label}: and the control the pointer reached stayed under it`);
    }
    held(k, 300);
    globalThis.document.elementFromPoint = () => globalThis.document.body;
    mouse("pointerleave", { clientX: 5, clientY: 400 });
    fire("document", { type: "pointerover", target: k.short });
    assert.equal(detail.style.minHeight, "75px", "back in the ruler: nothing to let go");
    fire("document", { type: "pointerover", target: below });
    assert.equal(detail.style.minHeight, "75px", "and a later move elsewhere is not this leave's (the next pointerleave is)");
  } finally { k.done(); }

  k = heldHome((words) => 1500 + words);  // a phone's page, ending under the words' extra line
  try {
    const { win, page, above, plot, long, top } = k;
    held(k, 675);
    assert.equal(win.scrollY, 675, "scrolled to the page's end");
    long.focus();
    const was = top(above);
    long.blur();
    above.focus();
    plot.dispatchEvent({ type: "focusout", relatedTarget: above });
    assert.equal(top(above), was, "Shift+Tab's control didn't move: the scroll wasn't clamped");
    assert.equal(win.scrollY, 675);
    assert.equal(page.style.minHeight, "1575px", "the page kept its window's height through the shrink");
    assert.equal(k.detail.style.minHeight, "");
  } finally { k.done(); }
});

test("the print's dashed part and a running print's halo are drawn from the kinds; a held or stale print is neutral", () => {
  const k = drawn(withMarks([RUN, { start: START + H, end: START + 2 * H, kind: "other", title: "Tile: reading out of date" },
    { start: START + 3 * H, end: START + 4 * H, kind: "bad", title: "X: Failed" }], [{ at: START + 9 * H, kind: "deployed", title: "Updated" }]));
  try {
    assert.equal(k.host.querySelectorAll(".hd-ruler__bar.hd-k-run").length, 1);
    assert.equal(k.host.querySelectorAll(".hd-ruler__ghost").length, 1, "the dashed part belongs to the running print alone");
    assert.equal(k.host.querySelectorAll(".hd-k-other").length, 1);
    assert.equal(k.host.querySelectorAll(".hd-ruler__bar.hd-k-bad").length, 1);
    assert.equal(k.host.querySelectorAll(".hd-ruler__dot.hd-k-deployed").length, 1);
    assert.match(k.host.querySelectorAll(".hd-ruler__hit")[1].getAttribute("aria-label"), /reading out of date/);
  } finally { k.env.uninstall(); }
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css.match(/\.hd-ruler__bar\.hd-k-run \{([^}]*)\}/)?.[1] || "", /outline: 3px solid color-mix\(in srgb, currentColor 28%, transparent\)/, "the kit's live halo, still");
  assert.match(readFileSync(new URL("../hub/static/ui/components.css", import.meta.url), "utf8"),
    /\.ui-chip--live::before\{box-shadow:0 0 0 3px color-mix\(in srgb,currentColor 28%,transparent\)\}/, "the kit's live halo it copies");
  assert.doesNotMatch(css, /animation|@keyframes/, "no pulse: the one motion is Now's sweep, in script");
});

test("the hours to come are hatched from Now, and Now's label moves off an edge", () => {
  const at = (hours) => { const d = withMarks([RUN]); d.now = START + hours * H; return drawn(d); };
  for (const [hours, edge] of [[15.5, ""], [23, " hd-ruler__now--end"], [1, " hd-ruler__now--start"]]) {
    const k = at(hours);
    try {
      assert.equal(k.host.querySelector(".hd-ruler__now").className, `hd-ruler__now${edge}`, `${hours}h`);
      assert.equal(k.host.querySelector(".hd-ruler__future").style.left, `${k.model.now}%`, "hatched from Now to the end");
      assert.equal(text(k.host.querySelector(".hd-ruler__now")), "Now");
      assert.equal(k.host.querySelector(".hd-ruler__over").getAttribute("aria-hidden"), "true");
    } finally { k.env.uninstall(); }
  }
});

test("the Now line sweeps once per page load, and not with reduced motion", () => {
  const env = install();
  try {
    const node = () => { const el = env.document.createElement("span"); el.animate = () => ({}); return el; };
    const sweeps = (reduce) => {
      globalThis.matchMedia = (q) => ({ matches: /no-preference/.test(q) ? !reduce : false });
      const el = node();
      sweepOnce(el, 60);
      return el.classList.contains("is-sweeping");
    };
    resetSweep();
    assert.equal(sweeps(true), false, "reduced motion: no sweep");
    resetSweep();
    assert.equal(sweeps(false), true, "first draw sweeps");
    assert.equal(sweeps(false), false, "a refresh doesn't, nor does coming back to Home in the same page load");
  } finally { delete globalThis.matchMedia; env.uninstall(); }
});

test("the Now line sweep moves by transform, never by left: a layout property would shift the page's boxes (D3)", () => {
  const env = install();
  try {
    resetSweep();
    globalThis.matchMedia = (q) => ({ matches: /no-preference/.test(q) });
    let frames = null;
    const el = env.document.createElement("span");
    el.parentElement = { offsetWidth: 1000 };
    el.animate = (f) => { frames = f; return {}; };
    sweepOnce(el, 60);
    assert.ok(frames, "it animates");
    for (const f of frames) assert.deepEqual(Object.keys(f), ["transform"], "only a transform: no left, no width");
    assert.equal(frames.at(-1).transform, "translateX(-50%)", "it ends where the stylesheet puts the line");
    assert.match(frames[0].transform, /^translateX\(calc\(-50% - 600px\)\)$/, "it starts at the day's left edge");
  } finally { delete globalThis.matchMedia; env.uninstall(); }
});

function home() {
  const env = install();
  const state = {};
  mountDashboard(state, env.root());
  return { env, state, hd: state.hd, done: () => env.uninstall() };
}
const NEEDS = { count: 0, unread: [], items: [] };

test("Today as drawn: the ruler, a note for a lane that couldn't be read, and 'nothing dated' with an empty day", () => {
  const k = home();
  try {
    resetSweep();
    renderDashboard(k.state, { today: withMarks([RUN]), records: [], needs: NEEDS }, () => {});
    assert.ok(k.hd.root.querySelector(".hd-ruler"));
    assert.equal(k.hd.detail.hidden, false);
    assert.equal(k.hd.note.hidden, true);
    const d = withMarks([RUN]);
    d.lanes[4] = { ...d.lanes[4], available: false, marks: [] };
    renderDashboard(k.state, { today: d, records: [], needs: NEEDS }, () => {});
    assert.equal(text(k.hd.note), "Updates: Pi Hub isn't answering.");
    renderDashboard(k.state, { today: withMarks([], []), records: [], needs: NEEDS }, () => {});
    assert.equal(k.hd.root.querySelector(".hd-ruler"), null, "no empty ruler");
    assert.equal(text(k.hd.note), "Nothing dated yet today.");
    assert.equal(k.hd.detail.hidden, true, "nothing to point at");
  } finally { k.done(); }
});

// The line under Today invites a point at a mark and says what it was: with Today down there is nothing to point at.
test("the hint under Today is hidden while Today is down, and returns when Today draws", () => {
  const k = home();
  try {
    const draw = (today) => renderDashboard(k.state, { today, records: [], needs: NEEDS }, () => {});
    assert.equal(k.hd.detail.hidden, false, "loading: the line keeps its place under the skeleton");
    draw(null);
    assert.equal(text(k.hd.plot), "Pi Hub isn't answering");
    assert.equal(k.hd.detail.hidden, true);
    draw(withMarks([RUN]));
    assert.equal(k.hd.detail.hidden, false, "Today is back, and so is its line");
    k.hd.detail.textContent = "X2D: Clip, 9:00 AM";  // what a pointed mark said
    draw(null);
    assert.equal(k.hd.detail.hidden, true, "nor does an earlier mark's line stay under a ruler that is down");
    assert.match(text(k.hd.detail), /^Select a mark/, "and it asks again");
    draw(withMarks([RUN]));
    failed(k.state);  // a failed refresh keeps Today as drawn, and its line with it
    assert.equal(k.hd.detail.hidden, false);
    assert.ok(k.hd.root.querySelector(".hd-ruler"));
  } finally { k.done(); }
});

// Home with Today laid out as a page would be, for the hold tests below: three lines for the long name's words, two for
// the rest (the stylesheet keeps two); the ruler and a control under the words, the Needs heading above them. `tall(words)`
// is the page's own height (by default it fits the 900 px window, whose shell keeps it 900 tall). The browser's scroll
// stays within the page.
function heldHome(tall = () => 900) {
  const env = install();
  const on = { window: {}, document: {} };
  const listen = (where) => (type, fn) => { (on[where][type] ||= []).push(fn); };
  const unlisten = (where) => (type, fn) => { on[where][type] = (on[where][type] || []).filter((f) => f !== fn); };
  const fire = (where, ev) => { for (const fn of on[where][ev.type] || []) fn(ev); };
  const win = globalThis.window, page = globalThis.document.documentElement;
  let y = 0;
  Object.defineProperty(win, "scrollY", { configurable: true, get: () => (y = Math.max(0, Math.min(y, page.scrollHeight - page.clientHeight))), set: (v) => { y = v; } });
  Object.assign(win, { innerWidth: 1024, scrollBy(x, by) { win.scrollY = win.scrollY + by; }, addEventListener: listen("window"), removeEventListener: unlisten("window") });
  Object.assign(globalThis.document, { addEventListener: listen("document"), removeEventListener: unlisten("document"), elementFromPoint: () => null });
  const state = {};
  mountDashboard(state, env.root());
  const LONG = { ...RUN, title: "RIFT10_PAIR70_CLEAN_X2D_WITH_HBS_plate_3.gcode.3mf: Printing, 98%" };
  const SHORT = { start: START + 2 * H, end: START + 3 * H, kind: "ok", title: "Clip: Finished" };
  renderDashboard(state, { today: withMarks([SHORT, LONG]), records: [], needs: NEEDS }, () => {});
  const { detail, plot, needsHeading: above } = state.hd;
  const words = () => Math.max(text(detail).length > 60 ? 75 : 50, parseFloat(detail.style.minHeight) || 0);
  Object.defineProperty(page, "scrollHeight", { configurable: true, get: () => Math.max(tall(words()), parseFloat(page.style.minHeight) || 0) });
  page.clientHeight = 900;
  detail.getBoundingClientRect = () => ({ top: 150 - win.scrollY, height: words() });
  plot.getBoundingClientRect = () => ({ top: 150 + words() - win.scrollY });
  above.getBoundingClientRect = () => ({ top: 50 - win.scrollY });
  const below = globalThis.document.createElement("button");
  below.getBoundingClientRect = () => ({ top: 450 + words() - win.scrollY });
  state.hd.rest.append(below);
  const [short, long] = plot.querySelectorAll(".hd-ruler__hit");
  for (const hit of [short, long]) hit.getBoundingClientRect = () => ({ top: plot.getBoundingClientRect().top + 10 });
  return { env, state, hd: state.hd, on, fire, win, page, detail, plot, above, below, short, long,
    mouse: (type, over = {}) => plot.dispatchEvent({ type, pointerType: "mouse", relatedTarget: null, ...over }),
    top: (el) => el.getBoundingClientRect().top, done: () => { delete win.scrollY; env.uninstall(); } };
}

// A41 D3, UI review finding 1: a mark's words that take fewer lines than the last pulled the ruler up under the pointer,
// and at the page's top nothing can scroll to make up for it; a page too short to scroll couldn't make up for words that
// took more. The words keep the tallest room seen, and a page that can't scroll far enough is given the room at its end.
// Review of 4948792: taking the room away when the pointer or focus left moved what the reader went to (Shift+Tab: 25 px),
// and room in px outlived a rotation (an iPad: 367 px under the foot). Review of 1ad7a80: words kept at their tallest after
// leaving left ~3 empty lines above the ruler (A41 D1). So leaving gives the words back their own height and scrolls by
// what that moved the reader's mark (the control focus went to, what was pressed, else the ruler); where the page can't
// scroll that far the words keep their room until the window's width changes. The page's room is trimmed to its window.
test("the mark's words never take less room in the ruler, and leaving gives it back without moving the reader's mark", () => {
  const k = heldHome();
  const { on, fire, win, page, detail, plot, above, below, short, long, mouse, top } = k;
  try {
    // Pointing: the long name's third line pushes the ruler down, and the page (given the room) scrolls back by it.
    mouse("pointerenter");
    short.dispatchEvent({ type: "mouseenter" });
    long.dispatchEvent({ type: "mouseenter" });
    assert.equal(page.style.minHeight, "925px", "the page can scroll back by what the third line pushed the ruler");
    assert.equal(win.scrollY, 25);
    short.dispatchEvent({ type: "mouseenter" });
    assert.equal(detail.style.minHeight, "75px", "two lines' words keep the three lines' room");
    // The mouse leaves: the words go back to two lines and the page scrolls up by as much, so the ruler stays put.
    const ruler = top(plot);
    mouse("pointerleave");
    assert.equal(detail.style.minHeight, "", "the words have their own height again");
    assert.equal(top(plot), ruler, "and the ruler didn't move on screen");
    assert.equal(win.scrollY, 0);
    assert.equal(page.style.minHeight, "900px", "the room below the window goes");

    // Focus leaves to a control under the ruler, on a page scrolled far enough: that control stays put.
    long.focus();
    long.dispatchEvent({ type: "focus" });
    plot.dispatchEvent({ type: "focusout", relatedTarget: short });
    short.focus();
    short.dispatchEvent({ type: "focus" });
    assert.equal(detail.style.minHeight, "75px", "focus moved to another mark: held");
    const was = top(below);
    below.focus();
    plot.dispatchEvent({ type: "focusout", relatedTarget: below });
    assert.equal(detail.style.minHeight, "");
    assert.equal(top(below), was, "the control focus went to stays where it was");

    // The same at the page's top: nothing can scroll up, so the words keep their room until the width changes.
    long.focus();
    long.dispatchEvent({ type: "focus" });
    short.dispatchEvent({ type: "focus" });
    win.scrollY = 0;  // the reader scrolled to the top
    const atTop = top(below);
    below.focus();
    plot.dispatchEvent({ type: "focusout", relatedTarget: below });
    assert.equal(detail.style.minHeight, "75px", "can't scroll to make up for it: the room stays");
    assert.equal(top(below), atTop);

    // The pointer leaves while focus is still on a mark: still in the ruler, so nothing is let go.
    detail.style.minHeight = "75px";
    page.style.minHeight = "1300px";
    win.scrollY = 300;
    long.focus();
    mouse("pointerenter");
    mouse("pointerleave");
    assert.equal(page.style.minHeight, "1300px", "the pointer left, focus is still on a mark: held");
    assert.equal(detail.style.minHeight, "75px");
    long.blur();
    const aboveTop = top(above);
    plot.dispatchEvent({ type: "focusout", relatedTarget: above });
    assert.equal(detail.style.minHeight, "", "then focus left too, to a control above the words: they shrink");
    assert.equal(top(above), aboveTop, "and it didn't move");
    assert.equal(page.style.minHeight, "1200px", "the page's room trimmed to its window");

    // A touch: the finger lifts as it taps (pointerleave), and a tap may not focus the mark. That lift is not leaving.
    detail.style.minHeight = "75px";
    page.style.minHeight = "1300px";
    plot.dispatchEvent({ type: "pointerenter", pointerType: "touch" });
    short.dispatchEvent({ type: "click" });
    plot.dispatchEvent({ type: "pointerleave", pointerType: "touch" });
    assert.equal(page.style.minHeight, "1300px", "a touch's lift keeps the room");
    assert.equal(detail.style.minHeight, "75px", "and the words' room");

    // A tap that doesn't focus (iOS): a press anywhere outside the ruler is leaving it; what was pressed stays put.
    fire("document", { type: "pointerdown", target: short });
    assert.equal(detail.style.minHeight, "75px", "a press inside the ruler is not leaving it");
    const pressed = top(below);
    fire("document", { type: "pointerdown", target: below });
    assert.equal(detail.style.minHeight, "");
    assert.equal(top(below), pressed, "the pressed control didn't move under the finger");
    assert.equal(page.style.minHeight, `${win.scrollY + 900}px`, "and the page's room trimmed to its window");

    // Turning the window: everything measured in px was for the old width.
    detail.style.minHeight = "75px";
    page.style.minHeight = "1300px";
    fire("window", { type: "resize" });
    assert.equal(detail.style.minHeight, "75px", "a height-only resize (a phone's toolbar) is not a turn");
    win.innerWidth = 1366;
    fire("window", { type: "resize" });
    assert.equal(detail.style.minHeight, "", "turned: the words' room goes");
    assert.equal(page.style.minHeight, "", "and the page's");

    detail.style.minHeight = "75px";
    page.style.minHeight = "925px";
    leaveDashboard(k.state);
    assert.equal(detail.style.minHeight, "");
    assert.equal(page.style.minHeight, "", "the next page doesn't keep Home's room");
    assert.deepEqual([on.window.resize, on.document.pointerdown].map((l) => l?.length || 0), [0, 0], "nor Home's listeners");
  } finally { k.done(); }
});

test("an ask lights the print it is about, and gives the mark back when left", () => {
  const k = home();
  try {
    const needs = { count: 1, unread: [], items: [{ id: "pi:lab:x:E-1", source: "Print lab", tone: "warn", kind: "ask", title: "E-1: Fix the plan", detail: "Why.", link: "/lab?e=E-1" }] };
    renderDashboard(k.state, { today: withMarks([RUN]), records: [], needs }, () => {});
    const li = k.hd.needs.querySelector(".ui-need"), mark = () => k.hd.root.querySelector(".hd-ruler__mark");
    li.dispatchEvent({ type: "mouseenter" });
    assert.equal(mark().classList.contains("is-lit"), true);
    li.dispatchEvent({ type: "mouseleave" });
    assert.equal(mark().classList.contains("is-lit"), false);
  } finally { k.done(); }
});

// A print that finishes after the day's end (UI review finding 3): the bar runs off the ruler's right end, and the
// words say another day.
test("a finish on another day is said as tomorrow, or the weekday after that", () => {
  const d = withMarks([{ ...RUN, until: START + 26.25 * H }]);
  const when = markWhen(d.lanes[0].marks[0], d);
  assert.match(when, /^since .*, done tomorrow \d/, when);
  assert.doesNotMatch(markWhen(withMarks([RUN]).lanes[0].marks[0], withMarks([RUN])), /tomorrow/);
  const later = withMarks([{ ...RUN, until: START + 52 * H }]);
  assert.match(markWhen(later.lanes[0].marks[0], later), /done (Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]* \d/);
  const k = drawn(d);
  try { assert.match(k.host.querySelector(".hd-ruler__hit").getAttribute("aria-label"), /done tomorrow/); } finally { k.env.uninstall(); }
});

test("the dashed part of a print that runs past midnight has no right cap and a fading end", () => {
  const k = drawn(withMarks([{ ...RUN, until: START + 30 * H }]));
  try {
    assert.equal(k.host.querySelectorAll(".hd-ruler__ghost--open").length, 1);
  } finally { k.env.uninstall(); }
  const closed = drawn(withMarks([RUN]));
  try { assert.equal(closed.host.querySelectorAll(".hd-ruler__ghost--open").length, 0); } finally { closed.env.uninstall(); }
  const css = readFileSync(new URL("../hub/static/home-dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const open = css.match(/\.hd-ruler__ghost--open \{([^}]*)\}/)?.[1] || "";
  assert.match(open, /border-right: 0/, "no closed right cap");
  assert.match(open, /mask-image: linear-gradient\(to right/, "an open-end cue");
});
