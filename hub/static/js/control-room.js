// The records' shared helpers: labels and pages, the Needs you list merged from /api/needs and the records, and its
// kit rendering. Home's control room (Now, Since you last looked) gave way to the dashboard (amendment A8,
// home-dashboard.js); what it used and still matters lives here.
import { collapseRow } from "./home-motion.js";
import { duration, fix, h, post } from "./core.js";
import { runPrinterAction } from "./printer-actions.js";
import { resolveLink } from "./sections.js";

export const RECORD_LABELS = {
  printer: "Bambu X2D",
  obico: "Failure detection",
  hms: "Printer alerts",
  camera: "Printer camera",
  workshop_display: "Workshop display",
  pc: "Windows PC",
  local_ai: "Local AI",
  pi: "Raspberry Pi",
  movies_drive: "Movies drive",
  movie_copy: "Movie copy from the PC",
  internet: "Internet",
  adguard: "Ad blocking",
  backups: "Backups",
  plex: "Movies",
  devices: "Smart-home controls",
  paper_printer: "Document printer",
  weather: "Weather",
  hub: "The hub's sources",
  pc_printing: "PC during a print",
  mac_lab: "Print lab on the Mac",
  // Each deploy's release record (releases.py TARGETS), named as the server names it, never "release:pi-hub".
  "release:pi-hub": "Pi Hub deploy",
  "release:localai": "Local AI deploy",
  "release:firmware": "Display firmware deploy",
  "release:netmon": "netmon deploy",
  "release:mac-watch": "Mac watchdog deploy",
  "release:x2d-bridge-mac": "Mac camera bridge deploy",
  "release:print-lab": "Print lab deploy",
};

export const RECORD_PATHS = {
  printer: "/workshop",
  obico: "/workshop",
  hms: "/workshop",
  camera: "/workshop",
  workshop_display: "/system",
  pc: "/system",
  local_ai: "/system",
  pi: "/system",
  movies_drive: "/drives",
  movie_copy: "/drives",
  internet: "/network",
  adguard: "/network",
  backups: "/backups",
  plex: "/media",
  devices: "/devices",
  paper_printer: "/print",
  weather: "/weather",
  hub: "/system",
  pc_printing: "/workshop",
  mac_lab: "/lab",
};

// Ids made from a prefix (releases.py adds release:<target>) and the page for a record nobody listed: the same as the
// server's now.HREF and issue_from (tests/test_need_links.py checks both sides agree).
export const RECORD_PREFIX_PATHS = {
  "release:": "/versions",
};
export const RECORD_FALLBACK = "/system";

export function recordPath(id) {
  const key = String(id || "");
  if (RECORD_PATHS[key]) return RECORD_PATHS[key];
  const prefix = Object.keys(RECORD_PREFIX_PATHS).find((p) => key.startsWith(p));
  return prefix ? RECORD_PREFIX_PATHS[prefix] : RECORD_FALLBACK;
}

const FIX_MAP = {
  plex: { name: "restart:plex", label: "Restart Plex" },
  devices: { name: "restart:homebridge", label: "Restart Homebridge" },
  movies_drive: { name: "remount:movies", label: "Remount the movies drive" },
  movie_copy: { name: "mirror:movies", label: "Copy new movies from the PC" },
};


export function recordTone(severity) {
  if (severity === "problem" || severity === "bad") return "bad";
  if (severity === "attention" || severity === "warn") return "warn";
  return severity === "ok" ? "ok" : "unknown"; // missing or unrecognised is unread, never fine
}

// Which records belong in NOW (active or unusual) vs the collapsed "All else OK" line.
// On Home ({ skipPrinter }) the printer band above already shows the printer, so Now leaves it out.
export function splitNowRecords(records = [], { skipPrinter = false } = {}) {
  const active = [];
  const calm = [];
  for (const r of records || []) {
    if (!r || typeof r !== "object") continue;
    if (skipPrinter && r.id === "printer") continue;
    const isPrinting = r.id === "printer" && ["printing", "paused", "finished", "failed"].includes(r.state);
    const isPlaying = r.id === "plex" && r.state === "playing";
    const isPaperBusy = r.id === "paper_printer" && r.state === "busy";
    const isAiBusy = r.id === "local_ai" && r.state === "busy";
    if (isPrinting || isPlaying || isPaperBusy || isAiBusy) {
      active.push(r);
    } else if (r.severity === "ok" && !r.stale) {
      calm.push(r);
    }
  }
  return { active, calm };
}

// A record's actions are `{name, ...}` objects (records.make); the printer buttons and the fix map want the names.
export function actionNames(actions = []) {
  return (Array.isArray(actions) ? actions : []).map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean);
}

// What Home's Now shows for the printer record: one big readout and the facts under it, from the record's own detail
// keys (job, progress, minutes_left, layer, total_layers, attempt, lab).
export function printerNow(r, nowMs = Date.now()) {
  const d = r?.detail || {};
  const running = r?.state === "printing" || r?.state === "paused";
  const pct = running && Number.isFinite(d.progress) ? Math.max(0, Math.min(100, Math.round(d.progress))) : null;
  const facts = [];
  if (typeof d.job === "string" && d.job.trim()) facts.push(d.job.trim());
  if (r?.state === "printing" && Number.isFinite(d.minutes_left) && d.minutes_left > 0) {
    const done = new Date(nowMs + d.minutes_left * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    facts.push(`${duration(d.minutes_left * 60)} left, done ${done}`);
  }
  if (Number.isFinite(d.layer) && d.layer > 0) facts.push(`Layer ${d.layer} of ${Number.isFinite(d.total_layers) && d.total_layers > 0 ? d.total_layers : "?"}`);
  if (Number.isFinite(d.attempt) && d.attempt >= 2) facts.push(`Attempt ${d.attempt}`);
  const said = r?.headline || r?.state || "";
  return {
    running,
    readout: pct === null ? said : `${pct}%`,
    word: pct === null ? "" : (r.state === "paused" ? "Paused" : "Printing"),
    pct,
    facts,
    cause: r?.cause || "",
    actions: actionNames(r?.actions),
    // The printer record carries the lab print as {experiment, project} (sources.lab_printing).
    lab: d.lab?.experiment || d.lab_experiment || "",
    labProject: d.lab?.project || "",
  };
}

// "Ad blocking: Ad blocking is off" says the name twice: a headline that already starts with the name stands alone.
export function recordTitle(r) {
  const label = RECORD_LABELS[r.id] || r.id;
  const said = r.headline || r.state || "";
  // A held or running print whose source went quiet is its last reading, not the present (DESIGN.md Honest states):
  // "was paused", never "paused". Its detail says how long ago.
  if (r.id === "printer" && r.stale && (r.state === "paused" || r.state === "printing")) {
    return `${label} was ${r.state} when last read`;
  }
  return said.toLowerCase().startsWith(label.toLowerCase()) ? said : `${label}: ${said}`;
}

// A record left in this state on purpose is not a Need: it shows on its system's row with the way to undo it
// (amendment A8 D2). The Home badge counts the same list, so the two agree (baseline 5.5).
export const DELIBERATE = { adguard: ["paused"] };

// Which record states are an ask and which are a heads-up when /api/needs didn't classify a record: the server's own
// tables (hub/needs.py RECORD_ASK_STATES, RECORD_HEADS_UP_STATES), copied; tests/test_a37_home_readout.mjs fails when
// the two drift. A state in neither table, or a record kind in neither, is an ask: unknown fails loud.
export const RECORD_ASK_STATES = {
  printer: ["paused", "finished", "failed"],
  obico: ["failure", "blind"],
  pc_printing: ["off_while_printing"],
  movies_drive: ["not_mounted", "missing"],
  plex: ["stopped"],
  devices: ["stopped", "signed_out"],
  paper_printer: ["problem"],
  mac_lab: ["mac_silent"],
};
export const RECORD_HEADS_UP_STATES = {
  printer: ["offline"],
  obico: ["warning"],
  camera: ["no_picture"],
  workshop_display: ["offline"],
  pc: ["off"],
  local_ai: ["no_models", "down"],
  pi: ["hot", "power"],
  movie_copy: ["behind"],
  internet: ["slow", "down"],
  adguard: ["not_answering", "paused"],
  backups: ["behind"],
  weather: ["warning"],
  hub: ["disagreement"],
};

// hub/records.py BACKUP_ASK_AFTER and PC_COPY_ASK_AFTER (seconds), copied; the drift test fails when they change.
export const BACKUP_ASK_AFTER = 48 * 3600;
export const PC_COPY_ASK_AFTER = 50 * 3600;
const isAge = (n) => typeof n === "number" && !Number.isNaN(n);

// hub/needs.py _backups_escalated: "behind" is an ask once a machine's last backup is older than BACKUP_ASK_AFTER, the
// PC's copy of the Pi's backup is BACKUP... PC_COPY_ASK_AFTER old or older, or an age is missing (unknown fails loud).
function backupsEscalated(rec) {
  if (rec?.stale || rec?.state !== "behind") return false;
  const d = rec.detail || {};
  for (const m of Array.isArray(d.machines) ? d.machines : []) {
    const age = m && typeof m === "object" ? m.age : null;
    if (age === null || age === undefined || (isAge(age) && age > BACKUP_ASK_AFTER)) return true;
  }
  const copy = d.pc_copy;
  if (copy && typeof copy === "object" && !Array.isArray(copy)) {
    const age = copy.age;
    if (age === null || age === undefined || (isAge(age) && age >= PC_COPY_ASK_AFTER)) return true;
  }
  return false;
}

// hub/needs.py _record_kind (and the backups escalation in _hub_item), for a record the client classifies itself.
export function recordKind(id, rec) {
  if (id === "source:bambuddy") return "ask";
  if (String(id).startsWith("source:") || String(id).startsWith("release:")) return "heads_up";
  if (!rec || rec.stale) {
    return ["printer", "obico", "hms"].includes(id) ? "ask" : id in RECORD_ASK_STATES || id in RECORD_HEADS_UP_STATES ? "heads_up" : "ask";
  }
  if (RECORD_ASK_STATES[id]?.includes(rec.state)) return "ask";
  if (id === "backups" && backupsEscalated(rec)) return "ask";
  return RECORD_HEADS_UP_STATES[id]?.includes(rec.state) ? "heads_up" : "ask";
}

// Merge Needs you items with any problem/attention records so nothing falls through the cracks.
export function mergeProblems(records = [], needs = null) {
  const out = [];
  const coveredAbout = new Set();
  const byId = new Map((records || []).map((r) => [r?.id, r]));
  for (const item of needs?.items || []) {
    // A need standing for a record in a state the owner chose (Ad blocking paused) is not a Need (A8 D5); with no
    // records to check, it stays listed.
    if (item?.record && DELIBERATE[item.record]?.includes(byId.get(item.record)?.state)) continue;
    if (item?.about) coveredAbout.add(item.about);
    if (item?.record) coveredAbout.add(item.record);  // the hub's own record, said once (iPad, 1 Nov: Pi listed twice)
    out.push({
      kind: "need",
      id: item.id || item.title,
      itemKind: item.kind === "heads_up" ? "heads_up" : "ask",
      title: item.title || "Needs attention",
      detail: item.detail || "",
      more: typeof item.more === "string" ? item.more : "",
      tone: item.tone === "bad" ? "bad" : "warn",
      kitTone: ["bad", "attention", "warn"].includes(item.tone) ? item.tone : "warn",
      // A printer alert can be acknowledged, by the owner only: /api/needs carries `decisions` for the owner alone
      // (home-decisions.js), so nobody else is drawn a button the hub would refuse.
      ack: item.ack === true && Object.hasOwn(needs, "decisions"),
      about: item.about || "",
      record: item.record || "",
      since: item.since || byId.get(item.record)?.since || null,  // the record it stands for knows since when
      as_of: typeof item.as_of === "string" ? item.as_of : "",
      until: typeof item.until === "string" ? item.until : "",
      source: item.source || "",
      action: item.action && typeof item.action.key === "string" ? item.action : null,
      link: typeof item.link === "string" ? item.link : "",
    });
  }
  for (const r of records || []) {
    if (!r || (r.severity !== "problem" && r.severity !== "attention")) continue;
    if (DELIBERATE[r.id]?.includes(r.state)) continue;
    if (coveredAbout.has(r.id)) continue;
    const actions = actionNames(r.actions);
    const fix = FIX_MAP[r.id] || null;
    const isAsk = recordKind(r.id, r) === "ask";
    out.push({
      kind: "record",
      id: `rec:${r.id}`,
      recordId: r.id,
      itemKind: isAsk ? "ask" : "heads_up",
      title: recordTitle(r),
      detail: r.cause || "",
      tone: recordTone(r.severity),
      about: r.id,
      since: r.since || null,
      actions,
      fix,
      href: recordPath(r.id),
    });
  }
  return out;
}

// A record's page, opened by its verb (the same table as the server's needs.PAGE_VERB). A page with no verb yet gets
// none: its row is the link, with no words, never "Open" or "Inspect" alone (A7 P2).
const PAGE_VERB = { "/workshop": "open_printer", "/network": "open_network" };

// The Problems list as the kit's Needs you items (ApplianceNeeds.renderList): title, detail, "since … · area" and a verb.
export function problemItems(probs = []) {
  return probs.map((p) => {
    const iso = Number(p.since) > 0 ? new Date(p.since * 1000).toISOString() : undefined;
    if (p.kind === "need") {
      return { id: p.id, kind: p.itemKind || "ask", tone: p.kitTone || p.tone, title: p.title, detail: p.detail,
        more: p.more || undefined, link: p.link || undefined, action: p.action || undefined, as_of: p.as_of || iso,
        until: p.until || undefined, area: p.source && p.source !== "Pi Hub" ? p.source : undefined,
        ack: p.ack || undefined };
    }
    const isHeadsUp = p.itemKind === "heads_up";
    const verb = isHeadsUp ? null : PAGE_VERB[p.href];
    return { id: p.id, kind: isHeadsUp ? "heads_up" : "ask", tone: p.tone === "bad" ? "bad" : "attention", title: p.title, detail: p.detail,
      link: p.href || undefined, action: verb ? { key: verb, link: p.href } : undefined, as_of: iso };
  });
}

// What the Home tab's badge counts: the asks in the Problems list (A36 D6: heads-up conditions stay out of the count;
// A37 R7: each ask carries its link and area so navigation.js can badge its area as well as Home).
// `undefined` while Needs you hasn't been asked, so the badge waits instead of flashing a count that then changes.
export function problemsBadge(needs, probs = []) {
  if (needs === undefined) return undefined;
  const asks = probs.filter((p) => p?.itemKind !== "heads_up");
  return { ...(needs || { items: [], unread: [] }), count: asks.length, items: problemItems(asks) };
}

export function navigateSpa(href) {
  const a = document.createElement("a");
  a.href = href;
  a.setAttribute("data-link", "true");
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// The buttons a row keeps beside its link: Clear the plate, and the record's own fix (Remount the drive, …).
function problemButtons(p, onReload) {
  const out = [];
  if (p.kind === "record" && p.actions?.includes("clear")) {
    const btn = h("button", { type: "button", class: "btn btn--primary" }, "Clear the plate");
    btn.addEventListener("click", () => runPrinterAction("clear", [btn], onReload));
    out.push(btn);
  }
  if (p.kind === "record" && p.fix) {
    const btn = h("button", { type: "button", class: "btn ghost" }, p.fix.label);
    btn.addEventListener("click", () => fix(p.fix.name, p.fix.label, { trigger: btn, onResult: () => onReload() }));
    out.push(btn);
  }
  return out;
}

// The owner's tap on a row's Acknowledge (kit 2.28: an item with `ack`, in a list given onAck). Resolves true only when
// the hub says it acknowledged the alert, and then reads the list again; false for a refusal (not the owner, the
// printer no longer lists it), an error or no answer, so the kit keeps the row and says "Not acknowledged".
// `settled` (Home): awaited once the hub has said yes, so the row can read done and collapse before the kit takes it out.
export async function ackNeed(id, reload, send = post, settled = null) {
  try {
    if ((await send("/api/needs/ack", { id }))?.ok !== true) return false;
  } catch {
    return false;
  }
  await settled?.(id);
  setTimeout(() => reload?.(), 0);  // after the kit has taken the row out and moved the focus
  return true;
}

// What every Needs you list here gives the kit. An older kit (before 2.28) ignores onAck and draws no button.
// `settled` and `empty` are Home's: the row's closing, and what the list says when the last ask went (the kit's own
// "Nothing needs you right now." would be a claim the next read hasn't made).
export function needsOptions(reload, { settled = null, empty = "" } = {}) {
  return { resolve: resolveLink, here: new URL(location.href), self: "Pi Hub", onAck: (id) => ackNeed(id, reload, post, settled), ...(empty ? { empty } : {}) };
}

const ACKED = "Acknowledged.";

// The row of ask `id` says it is done, then collapses (home-motion.js); the kit takes it out when this resolves.
async function closeAsk(list, id) {
  const row = [...(list?.querySelectorAll?.(".ui-need") || [])].find((el) => el.dataset.key === id);
  const note = row?.querySelector(".ui-need__note");
  if (note) { note.textContent = ACKED; note.dataset.kind = "done"; }
  await collapseRow(row);
}

// The kit draws the list (one Needs you everywhere, A7 P2); same-origin links go through the SPA router.
// `clearing` (Home, A41 D2): an acknowledged ask reads done in place, then collapses over --ui-dur-2.
export function renderProblems(probs, onReload, { clearing = false } = {}) {
  let list = null;
  const done = (id) => closeAsk(list, id);
  list = ApplianceNeeds.renderList(problemItems(probs), needsOptions(onReload, clearing ? { settled: done, empty: ACKED } : {}));
  for (const a of list.querySelectorAll("a")) if (a.origin === location.origin) a.setAttribute("data-link", "");
  probs.forEach((p, i) => {
    const li = list.children[i], btns = problemButtons(p, onReload);
    if (!li) return;
    li.dataset.key = p.id;
    if (btns.length) li.append(h("div", { class: "ui-need__buttons" }, ...btns));
  });
  return list;
}
