// What the reader is on stays put through a change above it (A41 D3): hold-place.js, shared by the router's refresh
// (main.js holdScroll) and Home's Today marks (home-day.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { install } from "./helpers/fake_dom.mjs";
import { holdPlace } from "../hub/static/js/hold-place.js";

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
