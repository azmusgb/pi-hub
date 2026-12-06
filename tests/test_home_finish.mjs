// Amendment A41, the finish standard for Home, as far as a stylesheet and the modules can be held to it without a browser
// (tests/browser/home-finish.mjs measures the computed values): D1 one rhythm and one type scale, D2 the closed list of
// motion, D3 the no-shift gates, D4 the head's font, D5 what must fail.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../hub/static/${p}`, import.meta.url), "utf8");
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const CSS = strip(read("home-dashboard.css"));
const rule = (sel) => CSS.match(new RegExp(`(^|[\\n,])\\s*${sel.replace(/[.\[\]="()*:+|]/g, "\\$&")}[^{}]*\\{([^}]*)\\}`))?.[2] || "";
const HOME_JS = readdirSync(new URL("../hub/static/js/", import.meta.url)).filter((f) => /^home-.*\.js$/.test(f));

test("D1: Home's distances are the kit's steps: no hand-built multiple of the unit, and the sections are --ui-s-6 apart", () => {
  assert.doesNotMatch(CSS, /--ui-space/, "a value between two steps is snapped to a step, never built from the unit");
  assert.match(rule(".hd"), /gap: var\(--ui-s-6\)/, "section gap");
  assert.match(rule(".hd"), /grid-template-columns: minmax\(0, 1fr\)/, "A44: one section column");
  assert.doesNotMatch(CSS, /@container[^{}]*\{\s*\.hd\s*\{[^}]*grid-template-columns/, "A44: no second section column at larger widths");
  assert.match(rule(".hd-needs__list"), /gap: var\(--ui-s-4\)/, "rows");
  assert.match(rule(".hd-needs .ui-need__link"), /padding: var\(--ui-s-4\) var\(--ui-s-3\); margin-inline: calc\(var\(--ui-s-3\) \* -1\)/, "a row is --ui-s-4 above and below its text; the inset is cancelled, so the text keeps the edge and the tint reaches past it");
  assert.match(CSS, /\.hd-rest \{[^}]*border-top: 1px solid var\(--ui-line\)/, "hairlines are 1 px in --ui-line");
  assert.doesNotMatch(CSS, /border(?:-(?:top|right|bottom|left))?:\s*(?!1px|0|2px|none)\d/, "no other border width");
  assert.match(rule(".hd-ruler__track"), /height: calc\(var\(--ui-s-4\) \* 3\)/, "the ruler's rows are whole steps (48 px at the smallest root: a full target)");
});

test("D1: the type scale: sentence --ui-fs-7 (the kit's), second line and headings --ui-fs-5, body --ui-fs-4, notes --ui-fs-3", () => {
  assert.match(rule(".hd h2"), /font: 700 var\(--ui-fs-5\)[^;]*;\s*font-stretch: var\(--ui-stretch-heading\)/);
  assert.match(rule('#page-title[data-page="now"] .ui-say__s + .ui-say__s'), /font: 400 var\(--ui-fs-5\)/);
  assert.match(rule('#page-title[data-page="now"] .ui-say__s + .ui-say__s'), /font-variant-numeric: tabular-nums/);
  assert.match(rule(".hd :is(.hd-rest__line, .hd-sys__name)"), /font-size: var\(--ui-fs-4\)/);
  assert.match(rule(".hd-needs .ui-need__title"), /font-size: var\(--ui-fs-4\)/);
  for (const sel of [".hd-summary", ".hd-day__detail", ".hd-needs__down", ".hd-sys__detail"]) assert.match(rule(sel), /font-size: var\(--ui-fs-3\)/, sel);
  const sizes = [...new Set([...CSS.matchAll(/font(?:-size)?:\s*(?:\d+\s+)?var\(--ui-fs-(\d)\)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(sizes.filter((n) => !["1", "2", "3", "4", "5"].includes(n)), [], "fs-6 and fs-7 are the kit's sentence, not Home's rules");
});

test("D1: a figure that is the point of a row is in the readout face with tabular numerals", () => {
  for (const sel of [".hd-sys__detail", ".hd-ruler__hours"]) {
    assert.match(rule(sel), /font-stretch: var\(--ui-stretch-readout\)/, sel);
    assert.match(rule(sel), /font-variant-numeric: tabular-nums/, sel);
  }
});

test("D1: one left edge, and the lamp is centred on the title's first line", () => {
  const lamp = rule(".hd-needs .ui-need::before");
  assert.match(lamp, /inset-inline-start: calc\(var\(--ui-s-3\) \* -1\)/, "the lamp hangs in the gutter, so the text keeps the heading's edge");
  assert.doesNotMatch(rule(".hd-needs .ui-need"), /padding-inline-start/, "no inset for the lamp");
  assert.match(lamp, /top: calc\(var\(--ui-s-4\) \+ var\(--ui-fs-4\) \* 0\.7 - var\(--ui-s-1\)\)/, "row padding plus half the title's line, less half the lamp");
  assert.match(lamp, /width: var\(--ui-s-2\);\s*height: var\(--ui-s-2\)/);
});

// ---- D3 no layout shift, D4 the font before first paint ----
import { install } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";

test("D3: the page under the head is not painted until the first read is drawn, and the footer with it", () => {
  assert.match(CSS, /\.ui-shell-main:has\(\.hd:not\(\[data-loaded\]\)\) \{ visibility: hidden; \}/);
  assert.match(CSS, /\.ui-shell-stage:has\(\.hd:not\(\[data-loaded\]\)\) \.foot \{ visibility: hidden; \}/);
  const env = install();
  try {
    const state = {};
    mountDashboard(state, env.root());
    assert.equal(state.hd.root.dataset.loaded, undefined, "loading: not yet");
    renderDashboard(state, { today: null, records: [], needs: { count: 0, unread: [], items: [] }, now: {} }, () => {});
    assert.equal(state.hd.root.dataset.loaded, "", "the first read is drawn (no font API here: at once)");
    const failed = {};
    mountDashboard(failed, env.root());
    renderDashboard(failed, { today: null, records: null, needs: null, now: null }, () => {});
    assert.equal(failed.hd.root.dataset.loaded, "", "a read that failed is drawn too: the page is never left hidden");
  } finally { env.uninstall(); }
});

test("D3: the rail's width is held in the markup until navigation.js draws the rail", () => {
  const index = read("index.html"), nav = read("js/navigation.js");
  assert.match(index, /<div class="ui-rail rail-hold" data-rail-hold aria-hidden="true">/);
  assert.ok(index.indexOf("data-rail-hold") < index.indexOf('class="ui-shell-stage'), "before the stage, where the rail goes");
  assert.match(read("app.css"), /\.rail-hold \{ visibility: hidden; pointer-events: none; \}/);
  assert.match(read("app.css"), /\[data-wall\] \.ui-rail,\n\[data-wall\] \.foot,\n\[data-wall\] \.skip \{ display: none !important; \}/, "the wall's hide list stays whole: the hold is a .ui-rail and goes with it");
  assert.match(nav, /querySelector\("\[data-rail-hold\]"\)\?\.remove\(\);[^\n]*\n\s*shell\.prepend\(nav\)/, "the hold goes when the rail arrives");
});

test("D4: the vendored Archivo is fetched with the page, before the stylesheets that name it", () => {
  const index = read("index.html");
  const preload = index.indexOf('<link rel="preload" href="/static/ui/archivo-latin-ui.woff2" as="font" type="font/woff2" crossorigin>');
  assert.ok(preload > 0, "a font preload (crossorigin, as fonts always are)");
  assert.ok(preload < index.indexOf('href="/static/ui/tokens.css"'));
  assert.match(read("sw.js"), /"\/static\/ui\/archivo-latin-ui\.woff2"/, "and it is cached with the shell");
});

// ---- D2 the closed list of motion ----
test("D2: Home has no entrance: the staggered reveal skips its page", () => {
  assert.match(read("js/enhance.js"), /if \(el\.classList\.contains\("page-now"\)\) return;/);
});

// What may move, and how (D2). Motion is played from script in two places (the sentence, a changed value), so it is tested
// there: with a stub for the browser's animation, under "motion allowed" and "reduced".
import { withHead } from "./helpers/home_head.mjs";
import { fade, moves, playOnce, tint, collapseRow } from "../hub/static/js/home-motion.js";
import { ackNeed } from "../hub/static/js/control-room.js";
import { answerDecision, decisionsState } from "../hub/static/js/home-decisions.js";

const TOKENS = { "--ui-dur-1": "120ms", "--ui-dur-2": "220ms", "--ui-ease": "cubic-bezier(.2, 0, 0, 1)" };
function motion(allowed) {
  const saved = [globalThis.matchMedia, globalThis.getComputedStyle];
  globalThis.matchMedia = (q) => ({ matches: allowed && /no-preference/.test(q) });
  globalThis.getComputedStyle = () => ({ getPropertyValue: (n) => TOKENS[n] ?? "" });
  return () => { [globalThis.matchMedia, globalThis.getComputedStyle] = saved; };
}
const animating = (el, log) => { el.animate = (frames, timing) => { log.push({ frames, timing }); return { finished: Promise.resolve() }; }; return el; };

test("D2: a played motion takes the kit's duration and easing, runs once, and not at all under reduced motion", () => {
  const log = [], el = animating({}, log);
  let off = motion(true);
  try {
    assert.equal(moves(), true);
    fade(el); tint(el);
    assert.deepEqual(log.map((l) => [l.timing.duration, l.timing.easing, l.timing.iterations]), [[120, TOKENS["--ui-ease"], 1], [120, TOKENS["--ui-ease"], 1]]);
    assert.ok(playOnce(el, [{ opacity: 0 }], "--ui-dur-2"), "the second kit duration is available");
    assert.equal(log.at(-1).timing.duration, 220);
    assert.equal(playOnce(el, [{ opacity: 0 }], "--ui-nope"), null, "an unreadable token plays nothing, never a guessed time");
  } finally { off(); }
  off = motion(false);
  try {
    log.length = 0;
    assert.equal(moves(), false);
    assert.equal(fade(el), null);
    assert.equal(tint(el), null);
    assert.equal(log.length, 0, "instant: nothing is animated");
  } finally { off(); }
  assert.equal(playOnce(el, [{ opacity: 0 }]), null, "no matchMedia, no motion");
});

test("D2: the sentence fades in once when it is written and not when a refresh says the same", async () => {
  const off = motion(true);
  const h = withHead();
  try {
    const log = [];
    animating(h.h1, log);
    const read = (n) => ({ today: null, records: [], needs: { count: n, unread: [], items: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, kind: "ask", tone: "warn", title: `Ask ${i}` })) }, now: {} });
    renderDashboard(h.state, read(1), () => {});
    assert.equal(log.length, 1, "the first sentence");
    renderDashboard(h.state, read(1), () => {});
    assert.equal(log.length, 1, "the same words are not written again, so not faded again, and a live region doesn't repeat them");
    renderDashboard(h.state, read(2), () => {});
    assert.equal(log.length, 2, "new words");
    assert.deepEqual(log[1].frames, [{ opacity: 0 }, { opacity: 1 }]);
  } finally { h.done(); off(); }
});

test("D2: the head is a polite live region while Home is open, and only then", async () => {
  const { leaveDashboard } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  try {
    assert.equal(h.h1.getAttribute("aria-live"), "polite");
    assert.equal(h.h1.getAttribute("aria-atomic"), "true", "the whole sentence, once");
    leaveDashboard(h.state);
    assert.equal(h.h1.getAttribute("aria-live"), null, "another page's head doesn't announce");
  } finally { h.done(); }
});

test("D2: a value that changed on a refresh is tinted once; the first draw and a failed read tint nothing", async () => {
  const { dashboardUnread } = await import("../hub/static/js/home-dashboard.js");
  const off = motion(true);
  const h = withHead();
  const proto = Object.getPrototypeOf(h.h1), log = [];
  proto.animate = function (frames, timing) { log.push({ el: this.className, text: this.textContent, frames, timing }); return { finished: Promise.resolve() }; };
  try {
    const rec = (state, headline) => [{ id: "internet", state, severity: "ok", headline }, { id: "pc", state: "on", severity: "ok", headline: "The PC is on" }];
    const draw = (records) => renderDashboard(h.state, { today: null, records, needs: { count: 0, unread: [], items: [] }, now: {} }, () => {});
    draw(rec("ok", "9 ms"));
    assert.deepEqual(log.filter((l) => !/ui-say/.test(l.el) && !l.frames.some((f) => "opacity" in f)), [], "first draw: no tint");
    draw(rec("ok", "9 ms"));
    assert.deepEqual(log.filter((l) => l.frames.some((f) => "backgroundColor" in f)), [], "nothing changed: no tint");
    draw(rec("ok", "11 ms"));
    const tints = log.filter((l) => l.frames.some((f) => "backgroundColor" in f));
    assert.deepEqual(tints.map((t) => t.text), ["11 ms"], "the figure that changed, once");
    assert.equal(tints[0].timing.duration, 120);
    log.length = 0;
    dashboardUnread(h.state, () => {});
    assert.equal(log.filter((l) => l.frames.some((f) => "backgroundColor" in f)).length, 0, "a failed read changes nothing: no tint");
  } finally { delete proto.animate; h.done(); off(); }
});

test("D2: an acknowledged ask reads done and collapses before the kit takes it out; a refusal does neither", async () => {
  const order = [];
  const yes = async () => ({ ok: true }), no = async () => ({ ok: false });
  assert.equal(await ackNeed("a", () => order.push("reload"), yes, async (id) => order.push(`settled ${id}`)), true);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, ["settled a", "reload"], "the row closes, then the page reads again");
  order.length = 0;
  assert.equal(await ackNeed("a", () => order.push("reload"), no, async () => order.push("settled")), false);
  assert.equal(await ackNeed("a", () => order.push("reload"), async () => { throw new Error("down"); }, async () => order.push("settled")), false);
  assert.deepEqual(order, [], "the row stays, with the kit's 'Not acknowledged'");
});

test("D2: a row collapses over the kit's second duration, from its own height, and resolves when it has", async () => {
  const off = motion(true);
  try {
    const trace = [];
    const row = { isConnected: true, style: {}, classList: { add: (c) => trace.push(`class ${c} at ${row.style.blockSize}`) }, offsetHeight: 0,
      getBoundingClientRect: () => ({ height: 52 }), getAnimations: () => { trace.push(`animating to ${row.style.blockSize}`); return [{ finished: Promise.resolve() }]; } };
    await collapseRow(row);
    assert.deepEqual(trace, ["class is-clearing at 52px", "animating to 0"], "the transition starts from the height it has");
    await collapseRow(null);  // nothing to collapse
    await collapseRow({ isConnected: false });
  } finally { off(); }
  const still = motion(false);
  try {
    const row = { isConnected: true, style: {}, classList: { add: () => assert.fail("no class when nothing moves") }, getAnimations: () => assert.fail("nothing to wait for") };
    await collapseRow(row);
  } finally { still(); }
});

test("D2: a recorded decision collapses before the kit says what was recorded", async () => {
  const off = motion(true);
  try {
    const ds = decisionsState();
    const order = [];
    const row = { dataset: { decision: "d1" }, isConnected: true, style: {}, classList: { add: () => order.push("collapse") }, offsetHeight: 0,
      getBoundingClientRect: () => ({ height: 80 }), getAnimations: () => [{ finished: new Promise((r) => setTimeout(() => { order.push("collapsed"); r(); }, 1)) }] };
    ds.node = { querySelectorAll: () => [row] };
    const send = async () => ({ decision: { id: "d1", answered_at: "2026-11-30T00:00:00Z", answer: "Yes" } });
    const got = await answerDecision(ds, "d1", "Yes", () => {}, send);
    order.push("kit says recorded");
    assert.equal(got, "Yes");
    assert.deepEqual(order, ["collapse", "collapsed", "kit says recorded"]);
    ds.node = { querySelectorAll: () => [row] };
    order.length = 0;
    const refused = await answerDecision(ds, "d2", "Yes", () => {}, async () => ({ decision: { id: "d2" } }));
    assert.equal(refused, false);
    assert.deepEqual(order, [], "a write the hub did not record collapses nothing");
  } finally { off(); }
});

// ---- D5 what must fail ----
test("D5: Home's stylesheet holds no animation, no keyframes and no transform on :hover, and every transition is the kit's", () => {
  assert.doesNotMatch(CSS, /@keyframes|animation\s*:|animation-[a-z-]+\s*:/, "motion is played from script, with the kit's durations");
  for (const m of CSS.matchAll(/([^{}]*:hover[^{}]*|[^{}]*:active[^{}]*)\{([^}]*)\}/g)) {
    assert.doesNotMatch(m[2], /transform|translate|scale|rotate|box-shadow/, `${m[1].trim()}: a hover or press tints, it does not lift`);
  }
  const transitions = [...CSS.matchAll(/transition\s*:\s*([^;}]*)/g)].map((m) => m[1]);
  assert.ok(transitions.length >= 3, "the transitions were found");
  for (const t of transitions.filter((x) => x.trim() !== "none")) {  // "none" is the reduced-motion rule
    const times = [...t.matchAll(/var\(--ui-dur-(\d)\)|(\d*\.?\d+m?s)\b/g)];
    assert.ok(times.length, t);
    for (const m of times) assert.ok(m[1] === "1" || m[1] === "2", `a transition not on --ui-dur-1 or --ui-dur-2: ${t}`);
    assert.match(t, /var\(--ui-ease\)|allow-discrete/, `on --ui-ease: ${t}`);
  }
  assert.doesNotMatch(CSS, /infinite|animation-iteration-count/, "no loop");
  assert.doesNotMatch(CSS, /scroll-behavior|scroll-timeline|animation-timeline|view-timeline/, "no scroll-driven motion");
});

test("D5: the Home modules have no scroll listener, no IntersectionObserver and no scroll-triggered reveal", () => {
  assert.ok(HOME_JS.length >= 8, HOME_JS.join());
  for (const f of HOME_JS) {
    const src = read(`js/${f}`).replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /IntersectionObserver|addEventListener\(\s*["'`]scroll["'`]|onscroll|requestAnimationFrame|scroll-timeline|ScrollTimeline/, f);
  }
});

test("D2: under reduced motion the disclosures open at once (the kit's global rule doesn't reach ::details-content)", () => {
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{ :is\(\.hd-heads-up, \.hd-rest__all\)::details-content \{ transition: none; \} \}/);
});
