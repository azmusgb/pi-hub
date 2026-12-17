// Pi Hub Now: an iOS Home Screen and Lock Screen widget for the Scriptable app.
// Reads the hub's existing read-only /api/now. Shows the running print, else what needs attention, else "All clear".
// "All clear" is shown only for a fresh, complete reading: a failed, cached or partial read is never shown as clear.
// Widget parameter (optional): the hub address, e.g. http://10.0.0.80 (default below).
// Install and test steps: tools/scriptable/README.md.

const DEFAULT_HUB = "http://10.0.0.80";
const CACHE_FILE = "pihub-now.json";
const FETCH_TIMEOUT_S = 8;
const STALE_AFTER_MIN = 20;       // a cached reading older than this carries an age badge
const PRINTER_STALE_S = 300;      // the printer record is older than this while the hub itself answered
const REFRESH_PRINTING_MIN = 5;
const REFRESH_IDLE_MIN = 15;

// ---- Pure logic (no Scriptable APIs): tested by tools/scriptable/PiHubNow.test.mjs ----

function minutesWord(m) {
  if (!Number.isFinite(m) || m < 0) return "";
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return r ? `${h} h ${r} min` : `${h} h`;
}

// The text of one issue row: the sentence alone (it already names its subject), else the area's name.
function rowText(it) {
  return it && typeof it === "object" ? String(it.say || it.what || "") : "";
}

// The print's small facts, in reading order; a missing reading is left out, never shown as 0.
function printFacts(p) {
  const out = [];
  if (Number.isFinite(p.layer_num) && Number.isFinite(p.total_layers)) out.push(`Layer ${p.layer_num} / ${p.total_layers}`);
  if (Number.isFinite(p.nozzle_temp)) out.push(`Nozzle ${Math.round(p.nozzle_temp)}°`);
  if (Number.isFinite(p.bed_temp)) out.push(`Bed ${Math.round(p.bed_temp)}°`);
  return out;
}

// The rows a widget has room for, and how many more are left out (shown as "+N more").
function visibleRows(v, budget) {
  const all = (v && Array.isArray(v.rows) ? v.rows : []).filter(it => rowText(it));
  const n = Math.max(0, budget);
  return { rows: all.slice(0, n), more: Math.max(0, all.length - n) };
}

// One plain view model from one reading. `reading` is {data, fetchedAt (ms), fromCache} or null (no data at all).
function buildView(reading, nowMs) {
  if (!reading || !reading.data || typeof reading.data !== "object") {
    return { kind: "unavailable", tone: "bad", title: "Can't reach Pi Hub", sub: "No reading yet", issues: [], rows: [], href: "/" };
  }
  const d = reading.data;
  const ageMin = Math.max(0, (nowMs - reading.fetchedAt) / 60000);
  const old = reading.fromCache || ageMin > STALE_AFTER_MIN;
  const badge = old ? `Updated ${ageMin < 1 ? "just now" : minutesWord(ageMin) + " ago"}` : "";
  const issues = Array.isArray(d.issues) ? d.issues : [];
  const p = d.printer && typeof d.printer === "object" ? d.printer : null;

  const printerAgeS = p && Number.isFinite(p.as_of) ? nowMs / 1000 - p.as_of : null;
  const printerStale = !p || p.stale === true || (printerAgeS !== null && printerAgeS > PRINTER_STALE_S);

  if (p && (p.state === "printing" || p.state === "paused") && !printerStale) {
    const left = Number.isFinite(p.minutes_left) ? p.minutes_left : null;
    return {
      kind: "print", tone: p.state === "paused" ? "warn" : "ok", paused: p.state === "paused",
      title: p.job_name || "Printing", pct: Number.isFinite(p.percent) ? Math.max(0, Math.min(100, p.percent)) : null,
      layer: Number.isFinite(p.layer_num) && Number.isFinite(p.total_layers) ? `${p.layer_num} / ${p.total_layers}` : "",
      etaMs: left === null ? null : reading.fetchedAt + left * 60000,
      leftWord: left === null ? "" : minutesWord(left),
      filament: /^[0-9a-f]{6}/i.test(p.filament_color || "") ? "#" + p.filament_color.slice(0, 6) : null,
      facts: printFacts(p), issues, rows: issues, badge, href: "/workshop",
    };
  }
  if (d.status_available === false) {
    return { kind: "unavailable", tone: "bad", title: "Status unavailable", sub: "The hub has no fresh readings", badge, issues: [], rows: [], href: "/" };
  }
  const attention = [];
  if (p && Array.isArray(p.actions) && p.actions.includes("clear") && p.headline) {
    attention.push({ tone: p.state === "error" ? "bad" : "warn", what: "Printer", say: p.headline, href: "/workshop" });
  }
  attention.push(...issues);
  if (old) {
    return { kind: "stale", tone: "warn", title: attention.length ? attention[0].say : "Last reading", sub: badge,
             issues: attention, rows: attention.slice(1), badge, href: attention.length && attention[0].href ? attention[0].href : "/" };
  }
  if (attention.length) {
    const top = attention[0];
    const tone = attention.some(i => i.tone === "bad") ? "bad" : "warn";
    return { kind: "attention", tone, title: d.summary || top.what, sub: top.say, issues: attention, rows: attention.slice(1), badge, href: top.href || "/" };
  }
  if (!p || p.state === "none") {
    return { kind: "attention", tone: "warn", title: "Printer status unknown", sub: "The hub has no printer reading", issues: [], rows: [], badge, href: "/workshop" };
  }
  return { kind: "clear", tone: "ok", title: "All clear", sub: d.summary || "", issues: [], rows: [], badge, href: "/" };
}

// ---- Scriptable rendering (only runs inside Scriptable) ----
async function runScriptable() {

const TONE = {
  ok: new Color("#2e9d6a"), warn: new Color("#d98a1f"), bad: new Color("#d64545"),
};

function drawRing(size, pct, fg) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const lw = size * 0.11, c = size / 2, r = size / 2 - lw / 2;
  dc.setLineWidth(lw);
  dc.setStrokeColor(new Color("#808080", 0.28));
  dc.strokeEllipse(new Rect(lw / 2, lw / 2, size - lw, size - lw));
  if (pct !== null && pct > 0) {
    const steps = Math.max(2, Math.round(pct * 1.2));
    const path = new Path();
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * pct / 100) * (i / steps);
      const pt = new Point(c + r * Math.cos(a), c + r * Math.sin(a));
      if (i === 0) path.move(pt); else path.addLine(pt);
    }
    dc.addPath(path);
    dc.setStrokeColor(fg);
    dc.strokePath();
  }
  return dc.getImage();
}

const INK = Color.dynamic(new Color("#1b1d21"), new Color("#f2f3f5"));
const MUTED = Color.dynamic(new Color("#5d636e"), new Color("#a3a9b4"));
const BG = Color.dynamic(new Color("#f6f7f9"), new Color("#15171a"));

function addRing(parent, v, size, fontPx) {
  const box = parent.addStack();
  box.size = new Size(size, size);
  box.backgroundImage = drawRing(size, v.pct, TONE[v.tone]);
  box.layoutHorizontally();
  box.centerAlignContent();
  box.addSpacer();
  const t = box.addText(v.pct === null ? "–" : `${Math.round(v.pct)}%`);
  t.font = Font.boldRoundedSystemFont(fontPx);
  t.textColor = INK;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  box.addSpacer();
  return box;
}

function addEta(parent, v, nowMs, px, color) {
  if (v.etaMs === null) { const t = parent.addText("Time left unknown"); t.font = Font.systemFont(px); t.textColor = MUTED; return; }
  if (v.etaMs <= nowMs) { const t = parent.addText("Finishing up"); t.font = Font.mediumSystemFont(px); t.textColor = color; return; }
  const left = parent.addStack();
  left.centerAlignContent();
  const rel = left.addDate(new Date(v.etaMs));
  rel.applyRelativeStyle(); rel.font = Font.mediumSystemFont(px); rel.textColor = color; rel.lineLimit = 1; rel.minimumScaleFactor = 0.7;
  const lt = left.addText(" left");
  lt.font = Font.systemFont(px); lt.textColor = MUTED; lt.lineLimit = 1;
  const row = parent.addStack();
  row.centerAlignContent();
  const done = row.addText("Done ");
  done.font = Font.systemFont(px); done.textColor = MUTED; done.lineLimit = 1;
  const clock = row.addDate(new Date(v.etaMs));
  clock.applyTimeStyle(); clock.font = Font.systemFont(px); clock.textColor = MUTED; clock.lineLimit = 1; clock.minimumScaleFactor = 0.7;
}

function dot(parent, tone, px) {
  const t = parent.addText("●");
  t.font = Font.systemFont(px); t.textColor = TONE[tone];
}

function line(parent, text, px, color, lines) {
  const t = parent.addText(text);
  t.font = Font.systemFont(px); t.textColor = color; t.lineLimit = lines || 1; t.minimumScaleFactor = 0.8;
  return t;
}

function footer(parent, v, nowMs) {
  const t = parent.addText(v.badge || `Updated ${new Date(nowMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`);
  t.font = Font.systemFont(10); t.textColor = v.badge ? TONE.warn : MUTED;
}

function renderLock(widget, v, family) {
  if (family === "accessoryInline") {
    const s = v.kind === "print" ? `${v.paused ? "Paused" : "Printing"} ${v.pct === null ? "" : Math.round(v.pct) + "%"}${v.leftWord ? " · " + v.leftWord : ""}`
      : v.kind === "clear" ? "Pi Hub: all clear" : `Pi Hub: ${v.title}`;
    widget.addText(s);
    return;
  }
  if (family === "accessoryCircular") {
    if (v.kind === "print") {
      const img = widget.addImage(drawRing(64, v.pct, Color.white()));
      img.imageSize = new Size(52, 52); img.centerAlignImage();
    } else {
      const t = widget.addText(v.kind === "clear" ? "✓" : v.kind === "attention" || v.kind === "stale" ? String(v.issues.length || "!") : "?");
      t.font = Font.boldSystemFont(24); t.centerAlignText();
    }
    return;
  }
  // accessoryRectangular
  const a = widget.addText(v.kind === "print" ? (v.paused ? "Paused" : "Printing") + (v.pct === null ? "" : ` · ${Math.round(v.pct)}%`) : v.title);
  a.font = Font.boldSystemFont(13); a.lineLimit = 1;
  const b = widget.addText(v.kind === "print" ? (v.leftWord ? `${v.leftWord} left` : v.title) : v.sub || "");
  b.font = Font.systemFont(12); b.lineLimit = 2;
}

function renderHome(widget, v, family, nowMs) {
  widget.backgroundColor = BG;
  widget.setPadding(14, 14, 12, 14);
  const small = family === "small", large = family === "large";
  if (v.kind === "print") {
    const top = widget.addStack();
    top.centerAlignContent();
    addRing(top, v, small ? 64 : 84, small ? 16 : 22);
    top.addSpacer(small ? 8 : 14);
    const col = top.addStack();
    col.layoutVertically();
    if (v.filament && !small) { const r = col.addStack(); r.centerAlignContent(); const c = r.addText("●"); c.font = Font.systemFont(9); c.textColor = new Color(v.filament); r.addSpacer(4); const l = r.addText(v.paused ? "PAUSED" : "PRINTING"); l.font = Font.semiboldSystemFont(10); l.textColor = MUTED; }
    else { const l = col.addText(v.paused ? "PAUSED" : "PRINTING"); l.font = Font.semiboldSystemFont(10); l.textColor = MUTED; }
    line(col, v.title, small ? 12 : 15, INK, small ? 2 : 2).font = Font.semiboldSystemFont(small ? 12 : 15);
    col.addSpacer(2);
    addEta(col, v, nowMs, small ? 11 : 13, INK);
    if (small) { widget.addSpacer(); footer(widget, v, nowMs); return; }
  } else {
    const head = widget.addStack();
    head.centerAlignContent();
    dot(head, v.tone, 14); head.addSpacer(6);
    const t = head.addText(v.title);
    t.font = Font.semiboldSystemFont(small ? 14 : 17); t.textColor = INK; t.lineLimit = 2; t.minimumScaleFactor = 0.8;
    if (v.sub && v.kind !== "clear") { widget.addSpacer(4); line(widget, v.sub, small ? 12 : 13, MUTED, small ? 4 : 2); }
    if (small) { widget.addSpacer(); footer(widget, v, nowMs); return; }
  }
  if (v.kind === "print" && v.facts.length) {
    widget.addSpacer(large ? 12 : 10);
    line(widget, v.facts.join("  ·  "), 12, MUTED, 1);
  }
  const budget = v.kind === "print" ? (large ? 4 : 1) : (large ? 5 : 2);
  const { rows, more } = visibleRows(v, budget);
  if (rows.length) {
    widget.addSpacer(large ? 12 : 9);
    for (const it of rows) {
      const r = widget.addStack(); r.centerAlignContent();
      dot(r, it.tone || "warn", 9); r.addSpacer(6);
      line(r, rowText(it), 12, MUTED, large ? 2 : 1);
      widget.addSpacer(large ? 5 : 4);
    }
    if (more) { const m = widget.addText(`+${more} more`); m.font = Font.mediumSystemFont(11); m.textColor = MUTED; }
  }
  widget.addSpacer();
  footer(widget, v, nowMs);
}

async function fetchReading(hub) {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
  try {
    const req = new Request(`${hub}/api/now`);
    req.timeoutInterval = FETCH_TIMEOUT_S;
    const data = await req.loadJSON();
    if (!req.response || req.response.statusCode !== 200 || !data || typeof data !== "object") throw new Error("bad response");
    const reading = { data, fetchedAt: Date.now(), fromCache: false };
    fm.writeString(path, JSON.stringify({ data, fetchedAt: reading.fetchedAt }));
    return reading;
  } catch (e) {
    try {
      if (fm.fileExists(path)) {
        const c = JSON.parse(fm.readString(path));
        if (c && c.data && Number.isFinite(c.fetchedAt)) return { data: c.data, fetchedAt: c.fetchedAt, fromCache: true };
      }
    } catch (_) { /* a damaged cache is the same as none */ }
    return null;
  }
}

async function main() {
  const hub = (args.widgetParameter || DEFAULT_HUB).replace(/\/+$/, "");
  let family = config.widgetFamily || "medium";
  if (!config.runsInWidget) {
    const a = new Alert();
    a.title = "Preview Pi Hub Now";
    for (const f of ["small", "medium", "large", "accessoryRectangular", "accessoryCircular", "accessoryInline"]) a.addAction(f);
    a.addCancelAction("Cancel");
    const i = await a.presentSheet();
    if (i < 0) return;
    family = ["small", "medium", "large", "accessoryRectangular", "accessoryCircular", "accessoryInline"][i];
  }
  const now = Date.now();
  const v = buildView(await fetchReading(hub), now);
  const widget = new ListWidget();
  if (family.startsWith("accessory")) renderLock(widget, v, family); else renderHome(widget, v, family, now);
  widget.url = hub + v.href;
  widget.refreshAfterDate = new Date(now + (v.kind === "print" ? REFRESH_PRINTING_MIN : REFRESH_IDLE_MIN) * 60000);
  if (config.runsInWidget) Script.setWidget(widget);
  else if (family === "small") await widget.presentSmall();
  else if (family === "large") await widget.presentLarge();
  else if (family === "medium") await widget.presentMedium();
  else await widget.presentAccessoryRectangular();
  Script.complete();
}

await main();
}

if (typeof ListWidget === "undefined") module.exports = { buildView, minutesWord, rowText, visibleRows, printFacts };
else runScriptable();
