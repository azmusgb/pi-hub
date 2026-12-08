// The decisions behind tests/gates.sh, kept out of bash so tests/test_gates_plan.mjs can check them without a browser:
// which gates exist and what each reads, which a clean same-tree result lets us reuse, which a diff lets us skip, and
// the shape of out/gates/summary.json. gates.sh calls this file's CLI: `plan` (what to run) and `report` (the table,
// summary.json and the exit code).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = 1;

// One entry per gate. `kind`: "static" gates need no server; "browser" gates get their own preview.py on their own port.
// `cmd` has {BASE} (the preview's URL) and PY (the python) filled in by commandFor. `live`: the gate's pages reach the
// live hub through the preview for at least some of what it asserts, so its answer can change with no commit
// (sweep, structure, tabbar and theme-switch route nothing; decisions, home-say and shell-nav answer only the
// endpoints they name (shell-nav: Home's, from home-fixtures.mjs) and let the rest through. Wall --stub answers every
// endpoint the wall reads, and weather-touch supplies its own API responses and blocks writes and external requests).
// `est`: a rough duration in seconds, the order gates start in when no run has recorded one (longest first).
// `reusable: false`: cheap or tied to something other than the tree (git diff --check reads the working diff).
// The two suites run in the environment the Pi's release (deploy/pi-hub-release) gives them, as far as a Mac can: its login umask
// 0002 (c322013 passed here at 0022 and failed on the Pi, its fixtures group-writable) and its en-GB locale (a35eb6d failed on
// the Pi, whose Node writes 23:00). Not mirrored: the Pi runs them as root, on Python 3.13 and 3 xdist workers.
export const PI_TEST_ENV = "umask 0002; export LANG=en_GB.UTF-8 LC_ALL=en_GB.UTF-8; ";
export const GATES = [
  { name: "pytest", est: 120, kind: "static", group: "pytest", live: false, cmd: `${PI_TEST_ENV}HUB_NO_SAMPLER=1 {PY} -m pytest -q -p no:cacheprovider tests` },
  { name: "node-tests", est: 60, kind: "static", group: "node", live: false, cmd: `${PI_TEST_ENV}node --test tests/*.mjs` },
  { name: "literals", est: 5, kind: "static", group: "node", live: false, cmd: "node hub/static/ui/literals.mjs hub/static" },
  { name: "kit-verify", est: 5, kind: "static", group: "node", live: false, cmd: "node hub/static/ui/verify.mjs hub/static/ui" },
  { name: "sprawl", est: 30, kind: "static", group: "node", live: false, cmd: "python3 -I tools/sprawl.py . --ref HEAD --out out/gates/sprawl-report --baseline .sprawl-baseline.json" },
  { name: "diff-check", est: 1, kind: "static", group: "node", live: false, reusable: false, cmd: "git diff --check origin/main" },
  { name: "home-finish", est: 550, kind: "browser", group: "browser", live: true, file: "home-finish.mjs", cmd: "node tests/browser/home-finish.mjs {BASE}" },
  { name: "structure", est: 90, kind: "browser", group: "browser", live: true, file: "structure.mjs", cmd: "node tests/browser/structure.mjs {BASE}" },
  { name: "shell-nav", est: 60, kind: "browser", group: "browser", live: true, file: "shell-nav.mjs", cmd: "node tests/browser/shell-nav.mjs {BASE}" },
  { name: "decisions", est: 60, kind: "browser", group: "browser", live: true, file: "decisions.mjs", preview: ["--fixture", "tests/browser/fixtures/decisions"], cmd: "node tests/browser/decisions.mjs {BASE}" },
  { name: "home-say", est: 60, kind: "browser", group: "browser", live: true, file: "home-say.mjs", cmd: "node tests/browser/home-say.mjs {BASE}" },
  { name: "sweep", est: 120, kind: "browser", group: "browser", live: true, file: "sweep.mjs", cmd: "node tests/browser/sweep.mjs {BASE} --pages /" },
  { name: "wall", est: 60, kind: "browser", group: "browser", live: false, file: "wall.mjs", cmd: "node tests/browser/wall.mjs {BASE} --stub" },
  { name: "tabbar", est: 30, kind: "browser", group: "browser", live: true, file: "tabbar.mjs", cmd: "node tests/browser/tabbar.mjs {BASE}" },
  { name: "theme-switch", est: 45, kind: "browser", group: "browser", live: true, file: "theme-switch.mjs", cmd: "node tests/browser/theme-switch.mjs {BASE}" },
  { name: "weather-touch", est: 10, kind: "browser", group: "browser", live: false, file: "weather-touch.mjs", cmd: "node tests/browser/weather-touch.mjs {BASE}" },
  { name: "home-refresh", est: 60, kind: "browser", group: "browser", live: true, file: "home-refresh.mjs", cmd: "node tests/browser/home-refresh.mjs {BASE}" },
  // Registered 7 Dec (PT-10): each was run by hand until then, so a change could break it unseen. refresh-keep, printer-say
  // and missions answer the endpoints they name and let the rest through; the three Quick Print and System strip scripts answer
  // every /api request themselves. assistant-asleep and shell-update start their own previews (assistant-asleep on 8821 and
  // 8822, read-only, the live hub behind its fixtures; shell-update on the port given, with no hub behind it), so they are "static".
  { name: "assistant-asleep", est: 490, kind: "static", group: "browser", live: true, file: "assistant-asleep.mjs", cmd: "node tests/browser/assistant-asleep.mjs" },
  { name: "missions", est: 170, kind: "browser", group: "browser", live: true, file: "missions.mjs", preview: ["--fixture", "tests/browser/fixtures/missions"], cmd: "node tests/browser/missions.mjs {BASE}" },
  { name: "network-say", est: 70, kind: "browser", group: "browser", live: true, file: "network-say.mjs", cmd: "node tests/browser/network-say.mjs {BASE}" },
  { name: "printer-say", est: 65, kind: "browser", group: "browser", live: true, file: "printer-say.mjs", cmd: "node tests/browser/printer-say.mjs {BASE}" },
  { name: "refresh-keep", est: 20, kind: "browser", group: "browser", live: true, file: "refresh-keep.mjs", cmd: "node tests/browser/refresh-keep.mjs {BASE}" },
  { name: "quick-sign-in", est: 5, kind: "browser", group: "browser", live: false, file: "quick-sign-in.mjs", cmd: "node tests/browser/quick-sign-in.mjs {BASE}" },
  { name: "quick-upload", est: 5, kind: "browser", group: "browser", live: false, file: "quick-upload.mjs", cmd: "node tests/browser/quick-upload.mjs {BASE}" },
  { name: "quick3d", est: 15, kind: "static", group: "browser", live: false, file: "quick3d.mjs", cmd: "node tests/browser/quick3d.mjs" },
  { name: "system-strip-cue", est: 5, kind: "browser", group: "browser", live: false, file: "system-strip-cue.mjs", cmd: "node tests/browser/system-strip-cue.mjs {BASE}" },
  { name: "shell-update", est: 5, kind: "static", group: "browser", live: false, file: "shell-update.mjs", cmd: "node tests/browser/shell-update.mjs 8949" },
  { name: "signed-out-review", est: 30, kind: "browser", group: "browser", live: false, file: "signed-out-review.mjs", cmd: "node tests/browser/signed-out-review.mjs head {BASE} tests/browser/out/signed-out" },
];

// Browser scripts that are run by hand, each with why no gate runs it. Every tests/browser/*.mjs that is run on its own
// (one no other script there imports) is in GATES or here; tests/test_browser_scripts.mjs keeps that true.
export const MANUAL = [
  { file: "live-local.mjs", reason: "drives pages against a real, throwaway Local AI stack with an owner token (HUB, TOKEN): a gate has neither" },
  { file: "assistant.mjs", reason: "needs two fixture previews at once (fixtures/assistant and fixtures/assistant-asleep); a gate starts one. By hand on 7 Dec: All 48 views pass" },
];

// What the Pi's release runs, and so what off-Pi release evidence must cover (docs/superpowers/specs/2026-12-01-release-validation-evidence.md).
// `suite` ids are the ones deploy/validation/policy.json requires; `bash tests/gates.sh --release` runs these in order (the
// JavaScript tests first, as the Pi does) from a clean export of one commit. `$PI_HUB_JUNIT` is where each run writes its junit report
// (the files that ran); the policy requires these exact command strings, and a test keeps the two equal.
export const RELEASE_SUITES = [
  { suite: "node:tests/*.mjs", cmd: "node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=\"$PI_HUB_JUNIT\" tests/*.mjs" },
  { suite: "pytest:tests", cmd: "HUB_NO_SAMPLER=1 {PY} -m pytest -q -p no:cacheprovider -n 4 --dist loadfile --junitxml=\"$PI_HUB_JUNIT\" tests" },
];

// The gates that exist in this checkout: a browser gate whose script is absent (home-finish) is left out.
export function presentGates(exists) {
  return GATES.filter((g) => !g.file || exists(`tests/browser/${g.file}`));
}

// Longest first, so the floor (home-finish) starts at once and short gates fill the other slots beside it. A gate's
// recorded seconds from the last summary (a run that actually ran it) win over its static `est`. Ties keep registry order.
export function orderPlan(plan, prev) {
  const secs = (g) => {
    const r = prev && prev.schema === SCHEMA && prev.gates && prev.gates[g.name];
    return r && r.status === "ran" && Number.isFinite(r.seconds) && r.seconds > 0 ? r.seconds : g.est ?? 0;
  };
  return plan.map((p, i) => ({ p, i, s: secs(p.gate) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.p);
}

// Browser gates, in registry order, get port base, base+1, ... (a gate's port does not depend on when it starts).
export function portFor(name, base, gates = GATES) {
  const i = gates.filter((g) => g.kind === "browser").findIndex((g) => g.name === name);
  return i < 0 ? null : base + i;
}

export function commandFor(gate, { py, port }) {
  return gate.cmd.replace("{PY}", `'${py}'`).replace("{BASE}", `http://127.0.0.1:${port}`);
}

// What a diff against origin/main allows. Anything not clearly one of the two safe shapes runs everything.
export function classifyDiff(files) {
  const list = files.filter(Boolean);
  if (!list.length) return { skip: [], reason: "no diff against origin/main: running everything" };
  const kindOf = (f) => {
    const base = f.split("/").pop();
    if (f === "hub/static/sw.js" || /baseline.*\.json$/.test(base) || base === ".kit-literals-allow.json") return "full";
    if (f.startsWith("deploy/") || /^tests\/[^/]+$/.test(f)) return "full";
    if (f.startsWith("tests/browser/") && !f.endsWith(".py")) return "static";
    if (f.startsWith("hub/static/")) return "static";
    if (f.endsWith(".py") && !f.startsWith("tests/")) return "py";
    return "other";
  };
  const kinds = new Set(list.map(kindOf));
  if (kinds.size === 1 && kinds.has("static")) return { skip: ["pytest"], reason: "only hub/static and tests/browser changed: pytest skipped" };
  if (kinds.size === 1 && kinds.has("py")) return { skip: ["browser"], reason: "only python outside hub/static changed: browser gates skipped" };
  return { skip: [], reason: "the diff touches more than one kind of file, or a file that can break any gate: running everything" };
}

// A gate is reused when the last summary has it green for this same clean tree, and it does not read live data.
export function reuseDecision(prev, gate, { tree, dirty }) {
  if (dirty) return { reuse: false, why: "working tree is dirty" };
  if (gate.live) return { reuse: false, why: "reads live data" };
  if (gate.reusable === false) return { reuse: false, why: "always run" };
  if (!prev || prev.schema !== SCHEMA) return { reuse: false, why: "no earlier summary" };
  if (prev.dirty) return { reuse: false, why: "earlier run was on a dirty tree" };
  if (prev.tree !== tree) return { reuse: false, why: "tree changed since the earlier run" };
  const r = prev.gates && prev.gates[gate.name];
  if (!r || r.exit !== 0 || (r.status !== "ran" && r.status !== "reused")) return { reuse: false, why: "no green result for this tree" };
  return { reuse: true, why: "green for this tree" };
}

// One action per present gate: run, reused or skipped, each with the reason.
export function makePlan({ gates, all, prev, tree, dirty, files, only = null }) {
  if (only) {   // GATES_ONLY=a,b: rerun just these (a flaky browser script, say); the rest are shown as not selected
    return gates.map((g) => (only.includes(g.name)
      ? { gate: g, action: "run", reason: "selected by GATES_ONLY" }
      : { gate: g, action: "skipped", reason: "not selected by GATES_ONLY" }));
  }
  if (all) return gates.map((g) => ({ gate: g, action: "run", reason: "--all" }));
  const diff = classifyDiff(files);
  return gates.map((g) => {
    if (diff.skip.includes(g.group)) return { gate: g, action: "skipped", reason: diff.reason };
    const r = reuseDecision(prev, g, { tree, dirty });
    return r.reuse ? { gate: g, action: "reused", reason: r.why } : { gate: g, action: "run", reason: r.why };
  });
}

export function lastLine(text) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
}

// What the table shows as counts: node --test ends on "# todo 0", so its pass and fail lines are read instead.
export function countsOf(name, text, last) {
  if (name === "node-tests") {
    const pass = /^(?:# |ℹ )pass (\d+)/m.exec(text || "");
    const fail = /^(?:# |ℹ )fail (\d+)/m.exec(text || "");
    if (pass && fail) return `${pass[1]} passed, ${fail[1]} failed`;
  }
  return last;
}

// The summary.json body. `results`: name -> {exit, seconds, last_line, command} for gates that ran this time.
export function buildSummary({ plan, results, prev, meta }) {
  const gates = {};
  for (const { gate, action, reason } of plan) {
    if (action === "run") {
      const r = results[gate.name] || {};
      gates[gate.name] = {
        command: r.command ?? gate.cmd, status: "ran", exit: Number.isInteger(r.exit) ? r.exit : null,
        seconds: r.seconds ?? null, last_line: r.last_line ?? "", counts: r.counts ?? "", reads_live_data: gate.live, reason,
      };
    } else if (action === "reused") {
      const old = prev.gates[gate.name];
      gates[gate.name] = {
        ...old, status: "reused", reason, reads_live_data: gate.live,
        reused_from: old.reused_from ?? { head: prev.head, generated_at: prev.generated_at },
      };
    } else {
      gates[gate.name] = { command: results[gate.name]?.command ?? gate.cmd, status: "skipped", exit: null, seconds: 0, last_line: "", counts: "", reads_live_data: gate.live, reason };
    }
  }
  const ok = Object.values(gates).every((g) => g.status === "skipped" || g.exit === 0);
  return { schema: SCHEMA, generated_at: meta.generated_at, tree: meta.tree, head: meta.head, dirty: meta.dirty, upstream: meta.upstream, all: meta.all, ok, gates };
}

export function renderTable(summary) {
  const rows = [["gate", "result", "exit", "secs", "counts"]];
  for (const [name, g] of Object.entries(summary.gates)) {
    const result = g.status === "ran" ? (g.exit === 0 ? "pass" : "FAIL") : g.status;
    const note = g.status === "skipped" ? g.reason : g.counts || g.last_line;
    rows.push([name, result, g.exit === null ? "-" : String(g.exit), g.status === "ran" ? String(g.seconds) : "-", String(note).slice(0, 80)]);
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => c.padEnd(w[i])).join("  ").trimEnd()).join("\n");
}

// ---- CLI (called by tests/gates.sh)
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };

function planFor(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
  const gates = presentGates((p) => fs.existsSync(p));
  const meta = { py: opt("--py"), base: Number(opt("--port-base", "8951")), tree: opt("--tree"), dirty: opt("--dirty") === "1", all: argv.includes("--all"), dir: opt("--dir", "out/gates") };
  const files = read(opt("--files", "/dev/null")).split("\n");
  const only = (process.env.GATES_ONLY || "").split(",").map((n) => n.trim()).filter(Boolean);
  const plan = makePlan({ gates, all: meta.all, only: only.length ? only : null, prev: readJson(path.join(meta.dir, "summary.json")), tree: meta.tree, dirty: meta.dirty, files });
  return { gates, meta, plan };
}

function main([cmd, ...argv]) {
  if (cmd === "release") { console.log(JSON.stringify(RELEASE_SUITES)); return 0; }
  const { gates, meta, plan } = planFor(argv);
  const command = (g) => commandFor(g, { py: meta.py, port: portFor(g.name, meta.base, gates) });
  if (cmd === "plan") {
    // name, action, kind, port, preview args, command, reason: one tab-separated line per gate for gates.sh. An empty
    // field is "-" (bash's read folds empty tab-separated fields away).
    for (const { gate, action, reason } of orderPlan(plan, readJson(path.join(meta.dir, "summary.json")))) {
      console.log([gate.name, action, gate.kind, portFor(gate.name, meta.base, gates) ?? "-", (gate.preview || []).join(" ") || "-", command(gate), reason].join("\t"));
    }
    return 0;
  }
  if (cmd === "report") {
    const opt = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
    const results = {};
    for (const { gate, action } of plan) {
      if (action !== "run") continue;
      const exit = read(`${meta.dir}/${gate.name}.exit`).trim();
      const log = read(`${meta.dir}/${gate.name}.log`);
      const last = lastLine(log);
      results[gate.name] = {
        command: command(gate), exit: exit === "" ? null : Number(exit), seconds: Number(read(`${meta.dir}/${gate.name}.secs`).trim() || 0),
        last_line: last, counts: countsOf(gate.name, log, last),
      };
    }
    const summary = buildSummary({
      plan, results, prev: readJson(path.join(meta.dir, "summary.json")),
      meta: { generated_at: new Date().toISOString(), tree: meta.tree, head: opt("--head"), dirty: meta.dirty, upstream: opt("--upstream"), all: meta.all },
    });
    fs.writeFileSync(path.join(meta.dir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log(renderTable(summary));
    return summary.ok ? 0 : 1;
  }
  console.error("usage: gates_plan.mjs plan|report|release --py PY --tree T --dirty 0|1 [--all] [--files F] [--port-base N] [--dir D]");
  return 2;
}

if (process.argv[1] && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) process.exit(main(process.argv.slice(2)));
