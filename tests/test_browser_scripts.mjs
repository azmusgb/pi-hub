// The browser scripts (tests/browser/*.mjs), checked as files, without a browser: which wait for the page's own load,
// and that each one is either a gate or listed as run by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { GATES, MANUAL } from "./helpers/gates_plan.mjs";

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

// A script is run on its own unless another script here imports it (home-fixtures, home-ruler-edges, settled).
const scripts = fs.readdirSync(DIR).filter((f) => f.endsWith(".mjs")).sort();
const imported = new Set(scripts.flatMap((f) => [...source(f).matchAll(/from '\.\/([\w-]+\.mjs)'/g)].map((m) => m[1])));
const entryPoints = scripts.filter((f) => !imported.has(f));

test("every browser script that is run on its own is a gate, or is listed as run by hand with the reason (PT-10)", () => {
  const gated = GATES.filter((g) => g.file).map((g) => g.file);
  const manual = MANUAL.map((m) => m.file);
  assert.ok(entryPoints.length >= 20 && imported.has("home-fixtures.mjs"), "the scripts were read");
  assert.deepEqual(entryPoints.filter((f) => !gated.includes(f) && !manual.includes(f)), [], "in no gate and not on the MANUAL list: nothing runs it");
  assert.deepEqual(gated.filter((f) => manual.includes(f)), [], "a gate is not also run by hand");
  assert.deepEqual([...gated, ...manual].filter((f) => !entryPoints.includes(f)), [], "a listed script is a file that is run on its own");
  assert.deepEqual(gated.filter((f, i) => gated.indexOf(f) !== i), [], "one gate per script");
  for (const m of MANUAL) assert.ok(typeof m.reason === "string" && m.reason.length > 20, `${m.file} says why no gate runs it`);
});

test("each script's gate runs that script, with a preview only where the script takes one", () => {
  for (const g of GATES.filter((x) => x.file)) {
    assert.ok(g.cmd.startsWith(`node tests/browser/${g.file}`), `${g.name}: ${g.cmd}`);
    assert.equal(g.group, "browser", `${g.name} is skipped with the other browser scripts`);
    // A "browser" gate is handed its preview's address; a script that starts its own server is "static" and takes none.
    assert.equal(g.cmd.includes("{BASE}"), g.kind === "browser", `${g.name}: kind ${g.kind}, command ${g.cmd}`);
  }
  assert.equal(GATES.find((g) => g.name === "signed-out-review").cmd,
    "node tests/browser/signed-out-review.mjs head {BASE} tests/browser/out/signed-out");
  // Fixture-only scripts answer every /api request themselves, so a green result for the same tree can be reused.
  for (const name of ["quick-sign-in", "quick-upload", "system-strip-cue", "shell-update", "signed-out-review"]) assert.equal(GATES.find((g) => g.name === name).live, false, name);
  for (const name of ["refresh-keep", "printer-say", "network-say", "missions", "assistant-asleep", "home-refresh"]) assert.equal(GATES.find((g) => g.name === name).live, true, name);
});
