// A theme change is instant: no part fades between the two themes. A button faded its background over 220 ms while its
// text changed at once, so for that moment it was light text on a white box (seen on Home's "Pause the print").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { setTheme } from "../hub/static/js/theme-switch.js";

const read = (p) => fs.readFileSync(new URL(`../hub/static/${p}`, import.meta.url), "utf8");

test("transitions are off while the theme changes, and back on afterwards", () => {
  const root = { dataset: { theme: "light" } };
  const seen = [];
  const changed = setTheme(root, "dark", (el) => seen.push({ ...el.dataset }));
  assert.equal(changed, true);
  assert.deepEqual(seen, [{ theme: "dark", themeSwitch: "" }], "styles are flushed once, in the new theme, switched off");
  assert.deepEqual(root.dataset, { theme: "dark" });
});

test("the same theme again does nothing: no flush, no flag", () => {
  const root = { dataset: { theme: "dark" } };
  const changed = setTheme(root, "dark", () => assert.fail("flushed"));
  assert.equal(changed, false);
  assert.deepEqual(root.dataset, { theme: "dark" });
});

test("the first theme of a page is set without the flag: nothing is drawn in another theme yet", () => {
  const root = { dataset: {} };
  setTheme(root, "light", () => assert.fail("flushed"));
  assert.deepEqual(root.dataset, { theme: "light" });
});

test("a flush that throws still leaves transitions on", () => {
  const root = { dataset: { theme: "light" } };
  assert.throws(() => setTheme(root, "dark", () => { throw new Error("no layout"); }));
  assert.deepEqual(root.dataset, { theme: "dark" });
});

test("the stylesheet turns every transition off under the flag, pseudo-elements too", () => {
  const css = read("app.css").replace(/\s+/g, " ");
  assert.match(css, /\[data-theme-switch\] \*, \[data-theme-switch\] \*::before, \[data-theme-switch\] \*::after \{ transition: none !important; \}/);
});

test("the hub changes theme through setTheme only, and the shell serves it", () => {
  const main = read("js/main.js");
  assert.match(main, /import \{ setTheme \} from "\.\/theme-switch\.js";/);
  assert.doesNotMatch(main, /dataset\.theme\s*=/);
  assert.match(read("sw.js"), /"\/static\/js\/theme-switch\.js"/);
});
