// What Home reads of the printer and the weather (A37 R2 to R4, A40 D1 and D6): the card Home sentences itself from, the
// notice for a print whose source went quiet, and the input Home hands ApplianceSay.compose. Split from home-dashboard.js.
import { h } from "./core.js";
import { sayHead } from "./page-parts.js";
import { jobTitle, printerReading } from "./printer-reading.js";
import { sourceDown } from "./sections.js";
import { actionNames } from "./control-room.js";
import { needTitle, saidTitle } from "./home-needs.js";
import { fade } from "./home-motion.js";

// The source Home names when /api/records didn't answer. Singular, so the kit's "{name} wasn't read" and the source-down
// phrase both read as English.
export const RECORDS = "Pi Hub's record list";

// The printer card Home reads for its sentence (A37 R3): /api/now's printer card, enriched by the printer record when
// present (or built from the record alone when a test passes only records).
export function homePrinterCard(d, records) {
  const p = d?.printer && typeof d.printer === "object" ? d.printer : null;
  const pr = (records || []).find((r) => r?.id === "printer") || null;
  if (!p?.state && !pr?.state) return p;
  const dt = pr?.detail || {};
  const pct = typeof p?.percent === "number" ? p.percent : Number.isFinite(dt.progress) ? Math.round(dt.progress) : null;
  const stale = Boolean(p?.stale || pr?.stale || p?.telemetry?.status === "stale");
  const asOf = p?.as_of ?? pr?.as_of ?? null;
  const tel = p?.telemetry || (pr ? { status: stale ? "stale" : "live", source: "Bambuddy", observed_at: Number.isFinite(asOf) ? new Date(asOf * 1000).toISOString() : "" } : undefined);
  return {
    ...p, state: p?.state || pr?.state, stale, as_of: asOf, percent: pct, progress: p?.progress ?? pct ?? 0,
    job_name: p?.job_name ?? dt.job ?? "", layer_num: p?.layer_num ?? dt.layer ?? null, total_layers: p?.total_layers ?? dt.total_layers ?? null,
    minutes_left: p?.minutes_left ?? dt.minutes_left ?? null, actions: Array.isArray(p?.actions) && p.actions.length ? p.actions : actionNames(pr?.actions),
    telemetry: tel, lab: dt.lab?.experiment || dt.lab_experiment || dt.lab || "", labProject: dt.lab?.project || dt.lab_project || "",
  };
}

// A print that was running or held when its source went quiet: the sentence and a notice say so, because the plate is
// withheld and a reading nobody refreshes must not read as the print's present.
function homeStalePrint(card) {
  return Boolean(card && (card.state === "printing" || card.state === "paused") && (card.stale || card.telemetry?.status === "stale"));
}

// "Last reading 12 min ago", from the kit's ages (ApplianceNeeds.ago: null from an hour on); nothing said when the age is unknown.
function lastReading(card, nowTs) {
  if (!Number.isFinite(card?.as_of) || card.as_of > nowTs) return "";
  const sec = nowTs - card.as_of;
  const said = sec < 60 ? "a moment ago" : globalThis.ApplianceNeeds?.ago?.(sec) || "over an hour ago";
  return `Last reading ${said}.`;
}

export function printerNote(card, nowTs) {
  if (!homeStalePrint(card)) return null;
  const source = typeof card.telemetry?.source === "string" && card.telemetry.source ? card.telemetry.source : "The printer's source";
  return h("p", { class: "hd-printer-note ui-notice ui-notice--warn", role: "status" }, [`X2D: ${sourceDown(source)}.`, lastReading(card, nowTs)].filter(Boolean).join(" "));
}

// A condition in a few words: a current record in a state the table words is said as a person would ("The Pi is running
// hot"); otherwise the hub's own items are titled by the thing ("Raspberry Pi") and say the condition first in their detail
// ("Pi 72 °C. …"), and any other item's title is the condition. A record's own "Label: state" is said as "Label state"
// (the line that names it adds a colon of its own). Home's sentence and its Heads up line.
export function conditionTitle(p, records) {
  const said = saidTitle(p, records);
  if (said) return said;
  const title = typeof p?.title === "string" ? p.title.trim() : "";
  // HMS detail describes the alert named by its row ("It stops the print."); it cannot stand alone.
  // Keep that detail with its title, and let homeReading skip the title it already shows in the ask.
  if (p?.source === "Pi Hub" && p.record === "hms") return title;
  if (p?.source === "Pi Hub" && typeof p.detail === "string" && p.detail.trim()) return p.detail.split(". ")[0].trim();
  const m = p?.kind === "record" ? /^([^:]+): (\S.*)$/.exec(title) : null;
  return m ? `${m[1]} ${m[2].charAt(0).toLowerCase()}${m[2].slice(1)}` : title;
}

// What Home hands ApplianceSay.compose (A37 R2, R3): the asks count equals the ask rows Home drew; part unread names
// the source that wasn't read; no asks with open decisions says how many decisions wait; bad conditions beat the
// running print, which beats warn heads-up.
// `quiet` is how many systems weren't read lately (unknown or stale) and whether none was: the kit has no sentence for
// them, so composeHome says it (a gap in the kit's phrase table).
// The second line says only what the Heads up line under Needs you does not (that line names the first `named` of them),
// so a condition it names is not said twice: bad ones it doesn't name come first, then warn ones. A bad ask whose row says
// the same words ("The X2D stopped the print") is not said a second time either: the row is on the page.
export function homeReading(src = {}, { asks = null, headsUp = [], probs = null, decisions = undefined, weather = "", quiet = null, named = 0 } = {}) {
  const unread = [...(Array.isArray(src.needs?.unread) ? src.needs.unread : []),
    ...(!src.needs && asks?.length ? ["Needs you"] : []), ...(src.needs && !src.records ? [RECORDS] : [])];
  const count = !src.needs && !asks?.length ? null : Array.isArray(asks) ? asks.length : null;
  const said = new Set((headsUp || []).slice(0, named));
  const title = (p) => conditionTitle(p, src.records);
  const onRow = (p) => !!asks?.includes(p) && title(p) === needTitle(p, src.records);
  const bad = (probs || []).filter((p) => p?.tone === "bad" && !said.has(p) && !onRow(p)).map((p) => ({ tone: "bad", title: title(p) }));
  const warn = (headsUp || []).filter((p) => p?.tone !== "bad" && !said.has(p)).map((p) => ({ tone: "warn", title: title(p) }));
  if (weather) warn.push({ tone: "warn", title: weather });  // last: the print and every other condition come first
  const card = homePrinterCard(src.now, src.records);
  const printer = card?.state ? printerReading(card, { title: jobTitle }) : undefined;
  // A held print, or one whose source went quiet, is not "running": the kit's Home sentence has no clause for it, so
  // the printer's own sentence (written by the kit, sayHome) joins the conditions.
  const held = card && (card.state === "paused" || homeStalePrint(card)) ? printer : undefined;
  return { page: "home", label: "Home", asks: count, unread, ...(decisions !== undefined ? { decisions } : {}),
    conditions: [...bad, ...warn], printer, ...(held ? { held } : {}), ...(quiet?.count ? { quiet } : {}) };
}

// A time of day, with its day when it isn't today: the kit says "done about 2:00 AM" for any later moment, which reads as
// tonight. Said as "tomorrow 2:00 AM" it no longer fits the kit's 60 characters, so the sentence drops the time rather than
// misplace it (the ruler's words give it): a gap in the kit's phrases, which have no form for another day.
function clockOn(ms, now) {
  const at = new Date(ms), time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
  return days <= 0 ? time : `${days === 1 ? "tomorrow" : at.toLocaleDateString([], { weekday: "long" })} ${time}`;
}

// Home's sentences from the kit, or null when the kit isn't loaded. The kit has the words; Home hands it the reading.
export function composeHome(input, now = Date.now()) {
  const kit = globalThis.ApplianceSay;
  if (!kit) return null;
  const opts = { now, ago: globalThis.ApplianceNeeds?.ago, clock: (ms) => clockOn(ms, now) };
  const { held, quiet, ...kitInput } = input;
  const line = held ? kit.compose({ page: "printer", label: "Printer", reading: held }, opts).sentences[0] : "";
  if (line) {
    // After the bad conditions, ahead of the warn ones (sentence two: a bad condition, the running print, a warn heads-up).
    const at = kitInput.conditions.filter((c) => c.tone === "bad").length;
    kitInput.conditions = [...kitInput.conditions.slice(0, at), { tone: "warn", title: line }, ...kitInput.conditions.slice(at)];
  }
  const composed = kit.compose(kitInput, opts);
  return quiet?.count ? withQuiet(composed, quiet, kit) : composed;
}

// Not read lately is not calm. The kit counts asks, so "Nothing needs you." stands; when it would, Home says the kit's
// "Nothing needs you here." (what it says for a part it couldn't read) and, if the second line is free, how many systems
// haven't reported. Which ones is the fine line's ("Not reported: ...").
function withQuiet(composed, quiet, kit) {
  const [first, second] = composed.sentences;
  if (first !== kit.PHRASES.asks_none) return composed;
  const n = quiet.count;
  const own = quiet.all ? "No system has reported lately."
    : n === 1 ? "One system hasn't reported lately." : `${kit.count(n)} systems haven't reported lately.`;
  return { ...composed, sentences: [kit.PHRASES.asks_none_here, second || own] };
}

// Writes them into the page's head (a page that has moved on is left alone: sayHead checks). Returns the sentences, so the
// caller knows what Home said, or null when the kit isn't loaded.
export function sayHome(input, now = Date.now()) {
  const composed = composeHome(input, now);
  if (!composed) return null;
  if (sayHead(composed, "now")) fade(document.getElementById("page-title"));  // it wrote: new words, faded in once
  return composed.sentences;
}

// The weather as a clause for the sentence's second line, only when it is notable: freezing tonight, or raining now
// (the hub's own "Rain should ease around 3 AM." when it has one). A warning is already a heads-up condition, so it is
// not said twice. "" when nothing is notable or the weather wasn't read; the kit drops a clause that doesn't fit.
export function weatherClause(w) {
  if (!w || typeof w !== "object" || (Array.isArray(w.alerts) && w.alerts.length)) return "";
  if (w.freeze_tonight === true && Number.isFinite(w.tonight_low)) return `Freezing tonight, low ${Math.round(w.tonight_low)}°.`;
  if (w.now?.raining !== true) return "";
  if (typeof w.soon === "string" && w.soon.trim()) return /[.!?…]$/.test(w.soon.trim()) ? w.soon.trim() : `${w.soon.trim()}.`;
  return typeof w.now.sky === "string" && w.now.sky.trim() ? `${w.now.sky.trim()} now.` : "Raining now.";
}

// Whether the sentences Home said carry the weather clause (so All systems doesn't list it again).
export const saidWeather = (sentences, clause) => Boolean(clause && Array.isArray(sentences) && sentences.includes(clause));
