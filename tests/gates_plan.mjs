// The decisions behind tests/gates.sh, kept out of bash so they can be checked without a browser:
// which gates exist and what each reads, and the shape of out/gates/summary.json. gates.sh calls this file's CLI: `plan` (what to run) and `report` (the table,
// summary.json and the exit code).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = 1;

// One entry per gate. `kind`: "static" gates need no server; "browser" gates get their own preview.py on their own port.
// `cmd` has {BASE} (the preview's URL) and PY (the python) filled in by commandFor. `live`: the gate's pages reach the
// live hub through the preview for at least some of what it asserts, so its answer can change with no commit
// (sweep, structure, tabbar, shell-nav and theme-switch route nothing; decisions and home-say answer only the
// endpoints they name and let the rest through; wall --stub answers every endpoint the wall reads).
// `reusable: false`: cheap or tied to something other than the tree (git diff --check reads the working diff).
export const GATES = [
  { name: "pytest", kind: "static", group: "pytest", live: false, cmd: "HUB_NO_SAMPLER=1 {PY} -m pytest -q -p no:cacheprovider tests" },
  { name: "node-tests", kind: "static", group: "node", live: false, cmd: "node --test tests/*.mjs" },
  { name: "literals", kind: "static", group: "node", live: false, cmd: "node hub/static/ui/literals.mjs hub/static" },
  { name: "kit-verify", kind: "static", group: "node", live: false, cmd: "node hub/static/ui/verify.mjs hub/static/ui" },
  { name: "sprawl", kind: "static", group: "node", live: false, cmd: "python3 -I tools/sprawl.py . --ref HEAD --out out/gates/sprawl-report --baseline .sprawl-baseline.json" },
  { name: "diff-check", kind: "static", group: "node", live: false, reusable: false, cmd: "git diff --check origin/main" },
  { name: "sweep", kind: "browser", group: "browser", live: true, file: "sweep.mjs", cmd: "node tests/browser/sweep.mjs {BASE} --pages /" },
  { name: "structure", kind: "browser", group: "browser", live: true, file: "structure.mjs", cmd: "node tests/browser/structure.mjs {BASE}" },
  { name: "tabbar", kind: "browser", group: "browser", live: true, file: "tabbar.mjs", cmd: "node tests/browser/tabbar.mjs {BASE}" },
  { name: "wall", kind: "browser", group: "browser", live: false, file: "wall.mjs", cmd: "node tests/browser/wall.mjs {BASE} --stub" },
  { name: "shell-nav", kind: "browser", group: "browser", live: true, file: "shell-nav.mjs", cmd: "node tests/browser/shell-nav.mjs {BASE}" },
  { name: "decisions", kind: "browser", group: "browser", live: true, file: "decisions.mjs", preview: ["--fixture", "tests/browser/fixtures/decisions"], cmd: "node tests/browser/decisions.mjs {BASE}" },
  { name: "home-say", kind: "browser", group: "browser", live: true, file: "home-say.mjs", cmd: "node tests/browser/home-say.mjs {BASE}" },
  { name: "theme-switch", kind: "browser", group: "browser", live: true, file: "theme-switch.mjs", cmd: "node tests/browser/theme-switch.mjs {BASE}" },
  { name: "home-finish", kind: "browser", group: "browser", live: true, file: "home-finish.mjs", cmd: "node tests/browser/home-finish.mjs {BASE}" },
];

// The gates that exist in this checkout: a browser gate whose script is absent (home-finish) is left out.
export function presentGates(exists) {
  return GATES.filter((g) => !g.file || exists(`tests/browser/${g.file}`));
}

// Browser gates, in order, get port base, base+1, ...
export function portFor(name, base, gates = GATES) {
  const i = gates.filter((g) => g.kind === "browser").findIndex((g) => g.name === name);
  return i < 0 ? null : base + i;
}

export function commandFor(gate, { py, port }) {
  return gate.cmd.replace("{PY}", `'${py}'`).replace("{BASE}", `http://127.0.0.1:${port}`);
}

// One action per present gate. (Reuse and diff-aware skips come in the next commit: every gate runs.)
export function makePlan({ gates }) {
  return gates.map((g) => ({ gate: g, action: "run", reason: "every gate runs" }));
}

export function lastLine(text) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
}

// What the table shows as counts: node --test ends on "# todo 0", so its pass and fail lines are read instead.
export function countsOf(name, text, last) {
  if (name === "node-tests") {
    const pass = /^# pass (\d+)/m.exec(text || "");
    const fail = /^# fail (\d+)/m.exec(text || "");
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
  const plan = makePlan({ gates, all: meta.all, prev: readJson(path.join(meta.dir, "summary.json")), tree: meta.tree, dirty: meta.dirty, files });
  return { gates, meta, plan };
}

function main([cmd, ...argv]) {
  const { gates, meta, plan } = planFor(argv);
  const command = (g) => commandFor(g, { py: meta.py, port: portFor(g.name, meta.base, gates) });
  if (cmd === "plan") {
    // name, action, kind, port, preview args, command, reason: one tab-separated line per gate for gates.sh.
    for (const { gate, action, reason } of plan) {
      console.log([gate.name, action, gate.kind, portFor(gate.name, meta.base, gates) ?? "", (gate.preview || []).join(" "), command(gate), reason].join("\t"));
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
  console.error("usage: gates_plan.mjs plan|report --py PY --tree T --dirty 0|1 [--all] [--files F] [--port-base N] [--dir D]");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
