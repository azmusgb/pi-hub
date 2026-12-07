// tests/gates.sh keeps its decisions in tests/helpers/gates_plan.mjs; these check them without a browser: the reuse rule, the
// diff-class skips, the shape of summary.json, and (sourcing gates.sh) that a failing command's own exit code is the one
// recorded and that only the servers it recorded are stopped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { GATES, PI_TEST_ENV, RELEASE_SUITES, SCHEMA, buildSummary, classifyDiff, countsOf, lastLine, makePlan, orderPlan, portFor, presentGates, renderTable, reuseDecision } from "./helpers/gates_plan.mjs";

const gate = (name) => GATES.find((g) => g.name === name);
const prevFor = (over = {}) => ({
  schema: SCHEMA, tree: "T1", head: "H1", dirty: false, generated_at: "t0",
  gates: Object.fromEntries(GATES.map((g) => [g.name, { command: g.cmd, status: "ran", exit: 0, seconds: 3, last_line: "ok", counts: "ok" }])),
  ...over,
});
const here = { tree: "T1", dirty: false };

test("a green result for the same clean tree is reused", () => {
  assert.equal(reuseDecision(prevFor(), gate("pytest"), here).reuse, true);
  assert.equal(reuseDecision(prevFor(), gate("wall"), here).reuse, true);
});

test("a different tree, a dirty tree now or then, or a failed result is never reused", () => {
  assert.equal(reuseDecision(prevFor(), gate("pytest"), { tree: "T2", dirty: false }).reuse, false);
  assert.equal(reuseDecision(prevFor(), gate("pytest"), { tree: "T1", dirty: true }).reuse, false);
  assert.equal(reuseDecision(prevFor({ dirty: true }), gate("pytest"), here).reuse, false);
  const failed = prevFor();
  failed.gates.pytest.exit = 1;
  assert.equal(reuseDecision(failed, gate("pytest"), here).reuse, false);
  const unread = prevFor();
  unread.gates.pytest.exit = null;
  assert.equal(reuseDecision(unread, gate("pytest"), here).reuse, false, "a read that failed is not a pass");
  const skipped = prevFor();
  skipped.gates.pytest = { status: "skipped", exit: null };
  assert.equal(reuseDecision(skipped, gate("pytest"), here).reuse, false);
  assert.equal(reuseDecision(null, gate("pytest"), here).reuse, false);
  assert.equal(reuseDecision({ ...prevFor(), schema: 0 }, gate("pytest"), here).reuse, false);
});

test("gates that read live data, and the working-diff check, are never reused", () => {
  for (const name of ["sweep", "tabbar", "structure", "shell-nav", "diff-check"]) {
    assert.equal(reuseDecision(prevFor(), gate(name), here).reuse, false, name);
  }
  assert.equal(gate("wall").live, false, "wall --stub answers every endpoint it reads");
  assert.equal(gate("sweep").live, true);
  assert.equal(gate("tabbar").live, true);
});

test("a diff of only hub/static and tests/browser skips pytest", () => {
  assert.deepEqual(classifyDiff(["hub/static/js/home.js", "tests/browser/home-say.mjs", "hub/static/ui/x.css"]).skip, ["pytest"]);
});

test("a diff of only python outside hub/static skips the browser scripts", () => {
  assert.deepEqual(classifyDiff(["hub/needs.py", "hub/records/store.py"]).skip, ["browser"]);
});

test("anything that can break any gate runs everything", () => {
  const full = (files) => assert.deepEqual(classifyDiff(files).skip, [], files.join(" "));
  full([]);
  full(["hub/static/sw.js"]);
  full(["hub/static/js/home.js", "hub/static/sw.js"]);
  full([".sprawl-baseline.json"]);
  full(["hub/static/.kit-literals-allow.json"]);
  full([".kit-literals-allow.json"]);
  full(["tests/test_needs.py"]);
  full(["tests/test_wall.mjs"]);
  full(["deploy/install.sh"]);
  full(["hub/needs.py", "hub/static/js/home.js"]);
  full(["tests/browser/preview.py"]);
  full(["docs/superpowers/plans/x.md"]);
  full(["hub/static/ui/literals-baseline.json"]);
});

test("--all ignores reuse and skips; otherwise the plan carries the reason", () => {
  const gates = presentGates(() => true);
  const all = makePlan({ gates, all: true, prev: prevFor(), tree: "T1", dirty: false, files: ["hub/static/js/home.js"] });
  assert.ok(all.every((p) => p.action === "run" && p.reason === "--all"));
  const plan = makePlan({ gates, all: false, prev: prevFor(), tree: "T1", dirty: false, files: ["hub/static/js/home.js"] });
  const by = Object.fromEntries(plan.map((p) => [p.gate.name, p]));
  assert.equal(by.pytest.action, "skipped");
  assert.match(by.pytest.reason, /pytest skipped/);
  assert.equal(by["node-tests"].action, "reused");
  assert.equal(by.sweep.action, "run");
  assert.equal(by["diff-check"].action, "run");
});

test("the standard matrix runs Weather touch on its own fixture-only preview", () => {
  const gates = presentGates((p) => fs.existsSync(new URL(`../${p}`, import.meta.url)));
  const g = gates.find((g) => g.name === "weather-touch");
  assert.ok(g, "the registered Weather script exists");
  assert.equal(g.kind, "browser");
  assert.equal(g.live, false);
  assert.equal(g.cmd, "node tests/browser/weather-touch.mjs {BASE}");
  assert.ok(Number.isInteger(portFor(g.name, 8951, gates)));
  for (const all of [false, true]) {
    const plan = makePlan({ gates, all, prev: null, ...here, files: ["hub/static/js/settings.js"] });
    assert.equal(plan.find((p) => p.gate === g).action, "run");
  }
});

test("GATES_ONLY runs the named gates and shows the rest as not selected", () => {
  const gates = presentGates(() => true);
  const plan = makePlan({ gates, all: false, only: ["theme-switch", "literals"], prev: prevFor(), tree: "T1", dirty: false, files: [] });
  const ran = plan.filter((p) => p.action === "run").map((p) => p.gate.name).sort();
  assert.deepEqual(ran, ["literals", "theme-switch"]);
  assert.ok(plan.filter((p) => p.action !== "run").every((p) => p.action === "skipped" && /not selected/.test(p.reason)));
});

test("home-finish is left out while its script does not exist, and ports follow the order", () => {
  const gates = presentGates((p) => !p.endsWith("home-finish.mjs"));
  assert.ok(!gates.some((g) => g.name === "home-finish"));
  const browser = gates.filter((g) => g.kind === "browser").map((g) => g.name);
  assert.equal(portFor(browser[0], 8951, gates), 8951);
  assert.equal(portFor(browser[1], 8951, gates), 8952);
  assert.equal(portFor("pytest", 8951, gates), null);
  const ports = gates.filter((g) => g.kind === "browser").map((g) => portFor(g.name, 8951, gates));
  assert.equal(new Set(ports).size, ports.length);
});

test("summary.json has the tree, head, dirty flag, upstream and, per gate, command, exit, seconds, last line and live flag", () => {
  const gates = presentGates(() => true);
  const plan = makePlan({ gates, all: false, prev: prevFor(), tree: "T1", dirty: false, files: ["hub/static/js/home.js"] });
  const results = { sweep: { command: "node sweep", exit: 1, seconds: 40, last_line: "FAIL", counts: "FAIL" } };
  const s = buildSummary({ plan, results, prev: prevFor(), meta: { generated_at: "t1", tree: "T1", head: "H2", dirty: false, upstream: "https://x", all: false } });
  assert.deepEqual(Object.keys(s), ["schema", "generated_at", "tree", "head", "dirty", "upstream", "all", "ok", "gates"]);
  assert.equal(s.ok, false, "one failed gate fails the run");
  assert.deepEqual(s.gates.sweep, { command: "node sweep", status: "ran", exit: 1, seconds: 40, last_line: "FAIL", counts: "FAIL", reads_live_data: true, reason: "reads live data" });
  assert.equal(s.gates.pytest.status, "skipped");
  assert.equal(s.gates.pytest.exit, null);
  assert.deepEqual(s.gates["node-tests"].reused_from, { head: "H1", generated_at: "t0" });
  assert.equal(s.gates["node-tests"].reads_live_data, false);
  assert.ok(Object.values(s.gates).every((g) => ["command", "exit", "seconds", "last_line", "reads_live_data"].every((k) => k in g)));
});

test("a gate that never wrote an exit code counts as failed, and skipped gates do not fail the run", () => {
  const gates = presentGates(() => true).filter((g) => ["pytest", "sweep"].includes(g.name));
  const plan = makePlan({ gates, all: true, prev: null, tree: "T", dirty: true, files: [] });
  const s = buildSummary({ plan, results: {}, prev: null, meta: { generated_at: "t", tree: "T", head: "H", dirty: true, upstream: "u", all: true } });
  assert.equal(s.gates.sweep.exit, null);
  assert.equal(s.ok, false);
  assert.match(renderTable(s), /FAIL/);
  const skipOnly = buildSummary({ plan: makePlan({ gates: gates.slice(0, 1), all: false, prev: null, tree: "T", dirty: false, files: ["hub/static/js/a.js"] }), results: {}, prev: null, meta: { generated_at: "t", tree: "T", head: "H", dirty: false, upstream: "u", all: false } });
  assert.equal(skipOnly.ok, true);
});

test("the table's counts come from the log: pytest's last line, node --test's pass and fail lines", () => {
  assert.equal(lastLine("a\n\n  3 passed in 1.2s \n\n"), "3 passed in 1.2s");
  assert.equal(lastLine(""), "");
  assert.equal(countsOf("pytest", "", "3 passed in 1.2s"), "3 passed in 1.2s");
  assert.equal(countsOf("node-tests", "# tests 9\n# pass 8\n# fail 1\n# todo 0\n", "# todo 0"), "8 passed, 1 failed");
  assert.equal(countsOf("node-tests", "ℹ tests 9\nℹ pass 8\nℹ fail 1\nℹ todo 0\n", "ℹ todo 0"), "8 passed, 1 failed", "the spec reporter's marker");
});

// ---- gates.sh itself, sourced (it only runs when executed)
const sh = (script, dir) => spawnSync("bash", ["-c", `source "${path.resolve("tests/gates.sh")}"; GATES_OUT="${dir}"; ${script}`], { encoding: "utf8" });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gates-"));

test("run_gate records the exit code of that one command, not of the script around it", () => {
  const dir = tmp();
  try {
    const r = sh(`run_gate bad "echo about to fail; exit 3"; run_gate good "echo fine"; run_gate nope "no-such-command-xyz"`, dir);
    assert.equal(r.status, 0);
    const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").trim();
    assert.equal(read("bad.exit"), "3");
    assert.equal(read("good.exit"), "0");
    assert.equal(read("nope.exit"), "127");
    assert.match(read("bad.log"), /about to fail/);
    assert.match(read("bad.secs"), /^\d+$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("stop_recorded stops the recorded PIDs and nothing else", async () => {
  const dir = tmp();
  const mine = spawn("sleep", ["60"], { stdio: "ignore" });
  const decoy = spawn("sleep", ["61"], { stdio: "ignore" });
  try {
    fs.writeFileSync(path.join(dir, "sweep.pids"), `${mine.pid}\n`);
    fs.writeFileSync(path.join(dir, "stale.pids"), "999999\n\n");
    assert.equal(sh("stop_recorded", dir).status, 0);
    await new Promise((r) => mine.once("exit", r));
    assert.equal(alive(mine.pid), false);
    assert.equal(alive(decoy.pid), true, "an unrecorded process is left alone");
    assert.equal(fs.readFileSync(path.join(dir, "sweep.pids"), "utf8"), "");
  } finally { mine.kill(); decoy.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// The check runs in a folder made here, so it does not depend on where the suite runs: a release folder on the Pi is a
// plain unpack (no git, no node_modules), a developer's is a worktree with both.
test("gates.sh stops with a message and exit 2 outside a worktree, without node_modules, or without python", () => {
  const run = (cwd, env = {}) => spawnSync("bash", [path.resolve("tests/gates.sh")], { cwd, encoding: "utf8", env: { ...process.env, GATES_OUT: tmp(), ...env } });
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "gates-plain-"));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "gates-repo-"));
  try {
    let r = run(plain, { GIT_CEILING_DIRECTORIES: path.dirname(plain), HUB_PYTHON: "/nonexistent/python" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /inside the pi-hub worktree/);
    assert.equal(spawnSync("git", ["init", "-q", repo]).status, 0);
    r = run(repo, { HUB_PYTHON: "/nonexistent/python" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /node_modules is missing/);
    fs.mkdirSync(path.join(repo, "tests/browser/node_modules"), { recursive: true });
    r = run(repo, { HUB_PYTHON: "/nonexistent/python" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no python at/);
  } finally { fs.rmSync(plain, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true }); }
});

test("gates start longest first: recorded seconds win, then the static estimate, and home-finish leads", () => {
  const gates = presentGates(() => true);
  const plan = makePlan({ gates, all: true, prev: null, tree: "T1", dirty: false, files: [] });
  const names = (o) => o.map((p) => p.gate.name);
  const fresh = names(orderPlan(plan, null));
  assert.equal(fresh[0], "home-finish");
  const est = fresh.map((n) => gate(n).est);
  assert.ok(est.every((e, i) => i === 0 || est[i - 1] >= e), "static order is longest first");
  assert.equal(fresh.length, plan.length);
  const prev = prevFor();
  prev.gates.tabbar.seconds = 900;
  prev.gates["home-finish"].seconds = 10;
  prev.gates.sweep.status = "skipped"; prev.gates.sweep.seconds = 5000;   // not a recorded run: ignored
  const recorded = names(orderPlan(plan, prev));
  assert.equal(recorded[0], "tabbar");
  assert.ok(recorded.indexOf("sweep") > recorded.indexOf("home-finish") || gate("sweep").est >= 10);
  assert.equal(names(orderPlan(plan, { ...prev, schema: 0 }))[0], "home-finish", "an unreadable summary falls back to the estimates");
});

test("every gate has a static estimate", () => {
  for (const g of GATES) assert.ok(g.est > 0, `${g.name} has no est`);
});

test("both suites run the way the Pi's release runs them: umask 0002 and the en-GB locale", () => {
  // c322013 (#426) passed here and was refused by the Pi: 33 fixture files came out group-writable under the Pi's umask 0002.
  // a35eb6d failed there because the Pi's Node writes clock times in en-GB.
  for (const name of ["pytest", "node-tests"]) {
    const g = GATES.find((x) => x.name === name);
    assert.ok(g.cmd.startsWith(PI_TEST_ENV), `${name} runs under the Pi's test environment: ${g.cmd}`);
  }
  const r = spawnSync("bash", ["-c", `umask 0022; LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8; ${PI_TEST_ENV} umask; node -e 'console.log(Intl.DateTimeFormat().resolvedOptions().locale)'`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["0002", "en-GB"]);
});

test("the release profile covers exactly the suites the validation policy requires, the JavaScript tests first", () => {
  const policy = JSON.parse(fs.readFileSync(new URL("../deploy/validation/policy.json", import.meta.url), "utf8"));
  assert.deepEqual(RELEASE_SUITES.map((r) => r.suite).sort(), [...policy.required_suites].sort());
  assert.deepEqual(Object.fromEntries(RELEASE_SUITES.map((r) => [r.suite, r.cmd])), policy.required_commands);
  assert.equal(RELEASE_SUITES[0].suite.startsWith("node:"), true);
  const out = spawnSync("node", [new URL("./helpers/gates_plan.mjs", import.meta.url).pathname, "release"], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out.stdout), RELEASE_SUITES);
});
