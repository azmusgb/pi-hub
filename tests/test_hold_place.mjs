// What the reader is on stays put through a change above it (A41 D3): hold-place.js, shared by the router's refresh
// (main.js holdScroll) and Home's Today marks (home-day.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { install } from "./helpers/fake_dom.mjs";
import { holdMark, holdPlace } from "../hub/static/js/hold-place.js";

const withWindow = (scrollY, fn) => {
  const env = install();
  const root = globalThis.document.documentElement;
  const scrolled = [];
  globalThis.window.scrollY = scrollY;
  globalThis.window.scrollBy = (...a) => scrolled.push({ a, anchor: root.style.overflowAnchor });
  try { fn(scrolled, root); } finally { env.uninstall(); }
};

test("the page scrolls by what the change moved the mark, with the browser's anchoring held off for it", () => {
  withWindow(0, (scrolled, root) => {
    const order = [];
    holdPlace(() => order.push("change"), () => { order.push("measure"); return 30; });
    assert.deepEqual(order, ["change", "measure"]);
    assert.deepEqual(scrolled, [{ a: [0, 30], anchor: "none" }], "two numbers: no `behavior`, which older browsers refuse");
    assert.equal(root.style.overflowAnchor, "");
  });
});

test("nothing moved, nothing scrolls; a page at its very top stays there when asked", () => {
  withWindow(0, (scrolled) => {
    holdPlace(() => {}, () => 0);
    holdPlace(() => {}, () => 25, { atTop: false });
    assert.deepEqual(scrolled, []);
  });
  withWindow(120, (scrolled) => {
    holdPlace(() => {}, () => -25, { atTop: false });
    assert.deepEqual(scrolled.map((s) => s.a), [[0, -25]]);
  });
});

test("a change that throws still gives anchoring back to the browser", () => {
  withWindow(0, (scrolled, root) => {
    assert.throws(() => holdPlace(() => { throw new Error("redraw failed"); }, () => 10));
    assert.equal(root.style.overflowAnchor, "");
    assert.deepEqual(scrolled, []);
  });
});

// scrollBy(0, y) follows the CSS scroll-behavior: the move is meant to be unseen, so no stylesheet may make it smooth.
test("no stylesheet under hub/static makes scrolling smooth", () => {
  const dir = new URL("../hub/static/", import.meta.url);
  const css = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".css") && !f.startsWith("vendor"));
  assert.ok(css.length > 10, "the stylesheets were found");
  const smooth = css.filter((f) => /scroll-behavior\s*:\s*smooth/.test(readFileSync(new URL(f, dir), "utf8")));
  assert.deepEqual(smooth, []);
});

// The router's refresh (main.js holdScroll) holds the reader's mark with `atTop: false`: a page at its very top stays at
// its top when a notice or a redraw above the mark changes height (QA finding: nothing pinned it).
test("a refresh leaves a page at its very top where it is, and scrolls one the reader has scrolled", () => {
  const page = (scrollY) => {
    let top = 100;
    let scrolled = [];
    withWindow(scrollY, (s) => {
      const root = globalThis.document.createElement("main");
      root.getBoundingClientRect = () => ({ top });
      globalThis.document.body.append(root);
      holdMark(root, { control: null, page: 100, controlTop: 0 }, () => { top = 130; });
      scrolled = s.map((x) => x.a);
    });
    return scrolled;
  };
  assert.deepEqual(page(0), [], "at the top: the notice shows above, nothing scrolls");
  assert.deepEqual(page(240), [[0, 30]], "scrolled: the page moves back by what the change pushed it");
});

test("a refresh holds the focused control, or the new copy focus went to, before the page's own top", () => {
  withWindow(300, (scrolled) => {
    const root = globalThis.document.createElement("main");
    let pageTop = 0, controlTop = 400;
    root.getBoundingClientRect = () => ({ top: pageTop });
    const control = globalThis.document.createElement("button");
    control.getBoundingClientRect = () => ({ top: controlTop });
    root.append(control);
    globalThis.document.body.append(root);
    holdMark(root, { control, page: 0, controlTop: 400 }, () => { pageTop = 50; controlTop = 420; });
    const copy = globalThis.document.createElement("button");
    copy.getBoundingClientRect = () => ({ top: 390 });
    holdMark(root, { control, page: 0, controlTop: 400 }, () => { control.remove(); root.append(copy); copy.focus(); });
    assert.deepEqual(scrolled.map((s) => s.a), [[0, 20], [0, -10]]);
  });
});
