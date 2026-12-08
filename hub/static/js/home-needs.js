// What Home says about its asks (A40 D2, A44): their order, lead, title, and which mark of the day an ask
// lights. Split from home-dashboard.js; the kit draws the rows (control-room.js renderProblems).
import { isStale } from "./lab-refresh.js";

// Bad first, then the kit's "attention", then the rest; stable within a tone (A8 D2).
export function needsOrder(probs = []) {
  const rank = (p) => (p.tone === "bad" ? 0 : p.kitTone === "attention" || p.kind === "record" ? 1 : 2);
  return probs.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
}

// A44: add emphasis only, never a second row or a new action. The record that owns a condition must be current;
// other asks come from this read of Needs you, which names the sources it couldn't check.
export function currentAskCheck(records, unread) {
  const byId = new Map((records || []).map((r) => [r.id, r]));
  const notRead = new Set(Array.isArray(unread) ? unread : []);
  const current = (r) => r?.state && !r.stale && r.severity !== "unknown" && !["unknown", "unavailable", "stale"].includes(r.state);
  return (p) => {
    if (notRead.has(p.source)) return false;
    const id = p.recordId || p.record;
    if (id) return !id.startsWith("source:") && current(byId.get(id));
    if (p.source !== "Print lab") return true;
    const lab = byId.get("mac_lab");
    // The lab index is mirrored on the Pi; an older or undated report may stay visible but is not a current lead.
    return !isStale(p.as_of) && (!lab || (current(lab) && lab.state !== "mac_silent"));
  };
}

export function markLeadAsk(asks, rows, records, unread) {
  const eligible = currentAskCheck(records, unread);
  for (const p of asks || []) {
    const row = rows.get(p.id);
    if (!eligible(p) || !row?.querySelector("a[href], button")) continue;
    row.classList.add("hd-need--lead");
    break;
  }
}

const LANE_OF = { pi: "pi", workshop_display: "workshop_display", printer: "printer" };

// Which mark a need lights on the day (plan decision 7): a record's newest mark today in its lane; a print-lab need
// the running print, or, when it is held or its reading is stale (drawn "other", never "run"), the print still open at
// day.now: today.py ends only the live print there, every finished one ends at its own time. Anything else lights nothing
// (a lane the ruler doesn't draw has no mark to light).
export function needMark(p, day) {
  const lanes = day?.lanes || [];
  const laneId = p.kind === "record" ? LANE_OF[p.recordId] : p.source === "Print lab" ? "printer" : LANE_OF[p.about || p.record];
  const lane = laneId && lanes.find((l) => l.id === laneId && l.available);
  if (!lane || !lane.marks.length) return null;
  if (p.kind !== "record" && p.source === "Print lab") {
    let i = lane.marks.findIndex((m) => m.kind === "run");
    if (i < 0) i = lane.marks.map((m) => Number.isFinite(m.start) && m.end >= day.now).lastIndexOf(true);
    return i < 0 ? null : { lane: lane.id, index: i };
  }
  return { lane: lane.id, index: lane.marks.length - 1 };
}

// A hub condition said as a person would (the hub titles its items by the thing: "Raspberry Pi"), from its record's own
// state. Only for the hub's own items and records, and only while the record is current: an unread or stale one keeps
// the title it came with, which says so. The reason under it is the source's own, unchanged (A39 D3).
const SAID = {
  pi: { hot: "The Pi is running hot", power: "Check the Pi’s power or temperature" },
  internet: { slow: "The internet is slow", down: "The internet is down" },
  adguard: { not_answering: "Ad blocking isn't answering" },
  pc: { off: "The Windows PC is off" },
  local_ai: { no_models: "Local AI has no models loaded", down: "Local AI is down" },
  backups: { behind: "Backups are behind" },
  workshop_display: { offline: "The workshop display is offline" },
  movie_copy: { behind: "The movie copy is behind" },
  camera: { no_picture: "The printer camera has no picture" },
  weather: { warning: "There is a weather warning" },
  hub: { disagreement: "The hub's sources disagree" },
  printer: { offline: "The X2D isn't answering", failed: "The X2D stopped the print", paused: "The X2D paused the print",
    finished: "The X2D finished its print" },
};

// The title in a person's words for a record that is current and in a state the table has, or "".
export function saidTitle(p, records) {
  const id = p?.kind === "record" ? p.recordId : p?.source === "Pi Hub" ? p.record : "";
  const rec = id && Array.isArray(records) ? records.find((r) => r?.id === id) : null;
  if (id === "pi" && !rec?.stale && rec?.state === "power") {
    const power = rec.detail?.power;
    if (power === "Slowed by heat" || power === "Slowed by heat earlier") return "Heat slowed the Pi";
    if (/under-voltage|low voltage/i.test(power || "")) return "The Pi had low voltage";
  }
  return (rec && !rec.stale && SAID[id]?.[rec.state]) || "";
}

export const needTitle = (p, records) => saidTitle(p, records) || p?.title || "";
