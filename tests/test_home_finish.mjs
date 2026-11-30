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
  assert.match(CSS, /@container home \(min-width: 46rem\) \{\s*\.hd \{[^}]*gap: var\(--ui-s-6\) var\(--ui-s-7\)/, "the wide layout keeps the section gap");
  assert.match(rule(".hd-needs__list"), /gap: var\(--ui-s-4\)/, "rows");
  assert.match(rule(".hd-needs .ui-need__link"), /padding: var\(--ui-s-4\) 0/, "a row is --ui-s-4 above and below its text, with no inset");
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
