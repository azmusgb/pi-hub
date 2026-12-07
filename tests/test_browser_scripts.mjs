// The browser scripts (tests/browser/*.mjs), checked as files, without a browser: which wait for the page's own load,
// and that each one is either a gate or listed as run by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const DIR = new URL("./browser/", import.meta.url);
const source = (name) => fs.readFileSync(new URL(name, DIR), "utf8");

test("gates that measure a live-fed page wait for its own load, by the one shared helper (PT-09)", () => {
  // A fixed sleep measured a page still filling in when the hub answered slowly. settled.mjs waits for the shell's
  // aria-busy and reports "still loading" as a problem of its own.
  for (const name of ["structure.mjs", "sweep.mjs", "theme-switch.mjs", "shell-nav.mjs", "home-say.mjs"]) {
    const text = source(name);
    assert.match(text, /^import \{ settled(?: as \w+)? \} from '\.\/settled\.mjs';$/m, `${name} imports settled.mjs`);
    assert.match(text, /await (?:settled|pageSettled)\(page, /, `${name} waits with it`);
    assert.doesNotMatch(text, /getAttribute\('aria-busy'\) !== 'true'/, `${name} has no copy of the helper's wait`);
  }
  assert.match(source("settled.mjs"), /export async function settled\(page, where, problems/);
});
