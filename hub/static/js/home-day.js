// Home's Today (amendment A40 D3): one ruler of what the hub can date. A lane is drawn only when its records carry real
// times (the print: a bar from its start, solid to Now, dashed past it; releases: one mark each); a lane with nothing to
// draw is absent, and one that couldn't be read is said in words, never drawn as a quiet day. Nothing is placed at a time
// the record doesn't give. The model is pure (tested); drawRuler puts it in the page.
import { clockTime, h } from "./core.js";
import { holdPlace } from "./hold-place.js";
import { sourceDown } from "./sections.js";

const t = (ts) => clockTime(ts);

// A clock time on a day other than the ruler's own says which: "tomorrow 1:20 AM", or the weekday after that.
export function clockOn(ts, day) {
  if (!Number.isFinite(ts) || !Number.isFinite(day?.end) || ts < day.end) return t(ts);
  const word = ts < day.end + 86400 ? "tomorrow" : new Date(ts * 1000).toLocaleDateString([], { weekday: "long" });
  return `${word} ${t(ts)}`;
}

// When a mark happened, in words: a point is its time; a span its range; one that began before midnight says "until";
// one still going says "since"; the running print adds its finish.
export function markWhen(m, day) {
  if (Number.isFinite(m.at)) return t(m.at);
  if (Number.isFinite(m.until)) return m.start < m.end ? `since ${t(m.start)}, done ${clockOn(m.until, day)}` : `done ${clockOn(m.until, day)}`;
  const open = m.end >= day.now;
  if (m.start <= day.start) return open ? "since before midnight" : `until ${t(m.end)}`;
  return open ? `since ${t(m.start)}` : `${t(m.start)} to ${t(m.end)}`;
}

// The lanes of /api/today whose records carry real times. The others (power dips, backups, the display's offline spans)
// join when the owner wants them; they are not drawn undated.
const LANES = ["printer", "updates"];
const HOURS = [0, 6, 12, 18, 24];
const hourWord = (n) => (n % 24 === 0 ? "12a" : n === 12 ? "12p" : n < 12 ? `${n}a` : `${n - 12}p`);

// The day as the ruler draws it: positions in percent of the day's real length (a DST day is 23 or 25 hours), Now, the
// hours labelled, the lanes with something to draw, and the lanes that couldn't be read. Null when the day has no bounds.
export function dayRuler(day) {
  if (!day || ![day.start, day.end, day.now].every(Number.isFinite) || day.end <= day.start) return null;
  const span = day.end - day.start;
  const pct = (ts) => Math.round(Math.min(Math.max((ts - day.start) / span, 0), 1) * 10000) / 100;
  const lanes = [], down = [];
  for (const id of LANES) {
    const lane = (day.lanes || []).find((l) => l?.id === id);
    if (!lane) continue;
    if (!lane.available) { down.push({ label: lane.label, source: lane.source }); continue; }
    const marks = [];
    (Array.isArray(lane.marks) ? lane.marks : []).forEach((m, index) => {
      if (Number.isFinite(m?.at)) marks.push({ index, kind: m.kind, from: pct(m.at), solid: 0, ghost: null, src: m });
      else if (Number.isFinite(m?.start) && Number.isFinite(m?.end)) {
        marks.push({ index, kind: m.kind, from: pct(m.start), solid: Math.max(0, pct(m.end) - pct(m.start)),
          ghost: Number.isFinite(m.until) && m.until > m.end ? { from: pct(m.end), width: pct(m.until) - pct(m.end), open: m.until > day.end } : null, src: m });
      }
    });
    if (marks.length) lanes.push({ id, label: lane.label, marks });
  }
  return { now: pct(day.now), hours: HOURS.map((n) => ({ word: hourWord(n), left: n === 24 ? 100 : pct(day.start + n * 3600) })), lanes, down };
}

// What Today says when there is nothing to draw, or part of it couldn't be read.
export const noDay = (model) => (model.lanes.length || model.down.length ? "" : "Nothing dated yet today.");
export const downWords = (model) => model.down.map((l) => `${l.label}: ${sourceDown(l.source)}.`).join(" ");

// Calendar freshness is independent of the forecast in the same response.
export function calendarNote(outside) {
  if (!Array.isArray(outside?.calendar)) return "Calendar unavailable";
  return outside.calendar_stale === true ? "Calendar as last read" : "";
}

// The next dated thing on the calendar, in words ("3:30 PM Dentist"), or "". All-day events say their title alone.
export function nextEvent(calendar, nowMs = Date.now()) {
  const e = (Array.isArray(calendar) ? calendar : []).find((c) => c?.title && (c.all_day || c.start * 1000 > nowMs - 30 * 60000));
  return e ? (e.all_day ? e.title : `${clockTime(e.start)} ${e.title}`) : "";
}

// Draws the ruler into `host`. `onMark(lane, mark)` is called when a mark is pointed at, focused or tapped (`lane` is the
// day's own lane, `mark` its own mark). Returns the marks by lane id and index, so an ask can light one, and Now's node.
export function drawRuler(host, model, day, onMark) {
  const rows = model.lanes.length, marks = {};
  const items = [];
  model.lanes.forEach((lane, i) => {
    const own = day.lanes.find((l) => l.id === lane.id);
    const els = (marks[lane.id] = []);
    const track = h("div", { class: "hd-ruler__track", style: { gridRow: i + 1 } },
      ...lane.marks.map((m) => {
        const mid = m.from + m.solid / 2, wide = `max(${m.solid}%, var(--ui-target))`;
        // Keep the full target inside the track at midnight without moving the dated dot or span.
        const left = `clamp(0px, calc(${mid}% - ${wide} / 2), calc(100% - ${wide}))`;
        const hit = h("button", { type: "button", class: "hd-ruler__hit", style: { left, width: wide },
          "aria-label": `${lane.label}: ${m.src.title}, ${markWhen(m.src, day)}` });
        // Its words go in the row above the ruler, kept two lines tall; a longer name wraps past that, and the mark (just
        // brought clear of the tab bar by focus, or under the pointer) stays where it is on screen.
        const say = () => { const top = hit.getBoundingClientRect().top; holdPlace(() => onMark?.(own, own.marks[m.index]), () => hit.getBoundingClientRect().top - top); };
        for (const ev of ["mouseenter", "focus", "click"]) hit.addEventListener(ev, say);
        const el = h("span", { class: "hd-ruler__mark" },
          m.solid > 0 || m.ghost ? h("span", { class: `hd-ruler__bar hd-k-${m.kind}`, style: { left: `${m.from}%`, width: `${m.solid}%` } })
            : h("span", { class: `hd-ruler__dot hd-k-${m.kind}`, style: { left: `${m.from}%` } }),
          m.ghost ? h("span", { class: `hd-ruler__ghost hd-k-${m.kind}${m.ghost.open ? " hd-ruler__ghost--open" : ""}`, style: { left: `${m.ghost.from}%`, width: `${m.ghost.width}%` } }) : null,
          hit);
        els[m.index] = el;
        return el;
      }));
    items.push(h("span", { class: "hd-ruler__name", style: { gridRow: i + 1 } }, lane.label), track);
  });
  const edge = model.now > 90 ? " hd-ruler__now--end" : model.now < 10 ? " hd-ruler__now--start" : "";
  const now = h("span", { class: `hd-ruler__now${edge}`, style: { left: `${model.now}%` } }, h("em", {}, "Now"));
  const over = h("div", { class: "hd-ruler__over", style: { gridRow: `1 / span ${rows}` }, "aria-hidden": "true" },
    h("span", { class: "hd-ruler__future", style: { left: `${model.now}%` } }), now);
  const hours = h("div", { class: "hd-ruler__hours", style: { gridRow: rows + 1 }, "aria-hidden": "true" },
    ...model.hours.map((x, i) => h("span", { class: i === 0 ? "is-first" : i === model.hours.length - 1 ? "is-last" : null, style: { left: `${x.left}%` } }, x.word)));
  host.replaceChildren(h("div", { class: "hd-ruler", role: "group", "aria-label": "Today from midnight" }, ...items, over, hours));
  return { marks, now };
}

// The Now line sweeps once per page load: not on a refresh, not on coming back to Home, never with reduced motion.
let swept = false;
export function resetSweep() { swept = false; }  // tests only
export function sweepOnce(el, to) {
  if (swept) return;
  swept = true;
  if (!globalThis.matchMedia?.("(prefers-reduced-motion: no-preference)")?.matches) return;
  el.classList.add("is-sweeping");
  // By transform from the left edge to where the stylesheet puts the line: a moved `left` would shift boxes (A41 D3).
  const from = ((el.parentElement?.offsetWidth || 0) * to) / 100;
  const run = el.animate?.([{ transform: `translateX(calc(-50% - ${from}px))` }, { transform: "translateX(-50%)" }],
    { duration: 1100, easing: "cubic-bezier(.2, .7, .2, 1)" });
  if (run) run.onfinish = () => el.classList.remove("is-sweeping");
}
