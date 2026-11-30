// Everything else on Home (amendment A40 D4): the systems that are fine fold into one sentence, with an "All systems"
// disclosure that lists each with its state in words. A system that is not fine is a Need (home-needs.js) and is not
// repeated in the sentence; one that wasn't read is said as not reported, never as fine. Pure rows (tested), then drawing.
import { clockTime, h } from "./core.js";
import { RECORD_LABELS, recordPath, recordTone } from "./control-room.js";
import { RECORDS } from "./home-reading.js";
import { sourceDown } from "./sections.js";
import { tint } from "./home-motion.js";

// The records a Need already says: a record problem, or a hub item that stands for a record (or is about one).
export function coveredIds(probs) {
  return new Set((probs || []).map((p) => (p.kind === "record" ? p.recordId : p.record || p.about)).filter(Boolean));
}

// The printer's family is Workshop's, and the weather is drawn once (in the sentence when notable, else here): neither is
// named in the sentence, fine or not read (the printer's own notice says its source went quiet), though both are in the list.
const NOT_NAMED = new Set(["printer", "obico", "hms", "camera", "weather"]);
const SHORT = { internet: "internet", adguard: "ad blocking", backups: "backups", pc: "the Windows PC", local_ai: "Local AI", plex: "Plex",
  movies_drive: "the movies drive", movie_copy: "the movie copy", workshop_display: "the workshop display", paper_printer: "the document printer",
  devices: "smart-home controls", mac_lab: "the Mac's print lab", pc_printing: "the PC during prints", hub: "the hub's sources" };
const NAMES_MAX = 8;
const PRINTER_WORD = { printing: "Printing", paused: "Paused", finished: "Finished", failed: "Failed", idle: "Ready", offline: "Offline" };

// A record's own state, in words: "up_to_date" is "Up to date", "ok" is "Fine".
const said = (state) => (state === "ok" ? "Fine" : typeof state === "string" && state ? state.charAt(0).toUpperCase() + state.slice(1).replace(/_/g, " ") : "Not reported");

// The record's own line, only when it carries a figure the state word doesn't ("Backed up: Pi 18 h ago"); "The PC is on"
// next to "On" says it twice.
const figure = (line) => (typeof line === "string" && /\d/.test(line) ? line : "");

// One row per record the list shows (the deploy records are Today's marks and the Versions page): `tone` is what was read
// (ok, warn, bad, unknown), `word` the state in words, `detail` the record's own line (none for the printer, whose readings
// are said once, in Home's sentence), `covered` when a Need already says it. A stale record is unknown, with its age.
export function systemRows(records, covered = new Set()) {
  if (!Array.isArray(records)) return null;
  return records.filter((r) => typeof r?.id === "string" && !r.id.startsWith("release:")).map((r) => {
    const tone = r.stale ? "unknown" : recordTone(r.severity);
    const old = r.stale && Number.isFinite(r.as_of) ? `Last read ${clockTime(r.as_of)}.` : "";
    return { id: r.id, name: RECORD_LABELS[r.id] || r.id, state: r.state, line: r.id === "printer" ? "" : r.headline || "", tone, covered: covered.has(r.id), href: recordPath(r.id),
      live: r.id === "printer" && r.state === "printing" && tone === "ok",
      word: tone === "unknown" ? "Not reported" : r.id === "printer" ? (PRINTER_WORD[r.state] || said(r.state)) : said(r.state),
      detail: covered.has(r.id) ? "Under Needs you." : r.id === "printer" ? old : tone === "unknown" ? old : figure(r.headline) };
  });
}

// The rows that were not read: unknown or stale, not already a Need, and not in the printer's family or the weather (named
// nowhere in the sentence: the printer's own notice says its source went quiet).
export function unreported(rows) {
  return (rows || []).filter((r) => !r.covered && r.tone === "unknown" && !NOT_NAMED.has(r.id));
}

const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] || "");

// The sentence: what is fine, then what is neither fine nor a Need (a state chosen on purpose: ad blocking paused), then
// what wasn't read. Null rows (the record list didn't answer) say so in the source's words; no rows, nothing.
export function restSentence(rows, { stale = false } = {}) {
  if (!rows) return `${sourceDown(RECORDS)}.`;
  const open = rows.filter((r) => !r.covered);
  const rank = (r) => (r.id in SHORT ? Object.keys(SHORT).indexOf(r.id) : Object.keys(SHORT).length);  // the usual order, not the list's
  const fine = open.filter((r) => r.tone === "ok" && !NOT_NAMED.has(r.id)).sort((a, b) => rank(a) - rank(b));
  const named = fine.slice(0, NAMES_MAX).map((r) => SHORT[r.id] || r.name);
  const more = fine.length - named.length;
  const chosen = open.filter((r) => r.tone === "warn" || r.tone === "bad").map((r) => r.line.replace(/\.$/, "") || r.name);
  const lost = unreported(open).map((r) => SHORT[r.id] || r.name);
  const unread = lost.length > NAMES_MAX ? [...lost.slice(0, NAMES_MAX), `${lost.length - NAMES_MAX} more`] : lost;
  const lead = stale ? "Couldn't refresh. Fine when last read" : chosen.length || unread.length ? "Fine" : "Everything else is fine";
  return [named.length ? `${lead}: ${list(more > 0 ? [...named, `${more} more`] : named)}.` : "",
    ...chosen.map((c) => `${c}.`), unread.length ? `Not reported: ${list(unread)}.` : ""].filter(Boolean).join(" ");
}

function row(r, stale) {
  const tone = stale ? "unknown" : r.tone;
  const live = r.live && !stale;  // a lamp read before a failed refresh doesn't keep its live look
  const detail = stale ? `Last read: ${r.word.toLowerCase()}.` : r.detail;
  return h("li", { dataset: { tone, row: r.id } },
    h("a", { class: "hd-sys__row", href: r.href, "data-link": true, dataset: { noOverlap: ":scope > *" } },
      h("span", { class: "hd-sys__name" }, r.name),
      h("span", { class: `ui-chip ui-chip--${tone}${live ? " ui-chip--live" : ""}` }, stale ? "Not current" : r.word),
      detail ? h("span", { class: "hd-sys__detail" }, detail) : null));
}

// The block: the sentence, and (when records were read) the disclosure. The owner's open or closed disclosure survives a
// refresh. `skip` is a record id left out of the list (the weather, when Home's sentence carries it).
export function drawRest(host, records, covered, { stale = false, skip = "" } = {}) {
  const rows = systemRows(records, covered), shown = rows && rows.filter((r) => r.id !== skip);
  const open = !!host.querySelector("details")?.open;
  const all = shown?.length ? h("details", { class: "hd-rest__all", open: open || null },
    h("summary", { class: "hd-summary" }, "All systems"),
    h("ul", { class: "hd-sys" }, ...shown.map((r) => row(r, stale)))) : null;
  const line = restSentence(shown, { stale });
  const before = values(host);
  host.replaceChildren(...[line ? h("p", { class: "hd-rest__line" }, line) : null, all].filter(Boolean));
  // A value that changed since the last read is tinted once (A41 D2); the first draw, and a read that failed (nothing
  // changed: it is only no longer current), tint nothing.
  if (before.size && !stale) for (const [key, el] of values(host)) if (before.has(key) && before.get(key).textContent !== el.textContent) tint(el);
  return shown;
}

// What a refresh can change in the block, by key: the fine line, and each row's state word and figure.
function values(host) {
  const out = new Map();
  const line = host.querySelector(".hd-rest__line");
  if (line) out.set("line", line);
  for (const li of host.querySelectorAll(".hd-sys > li")) {
    for (const part of ["ui-chip", "hd-sys__detail"]) { const el = li.querySelector(`.${part}`); if (el) out.set(`${li.dataset.row}:${part}`, el); }
  }
  return out;
}
