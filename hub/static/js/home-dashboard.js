// Home (amendment A40): the page's head says one sentence (home-reading.js), then Needs you, then Today (A44) as
// one ruler of what the hub can date (home-day.js), then everything else folded into a line (home-rest.js). The wall
// (/wall) keeps its own board in now.js. Plan 2026-11-05-a8-home-dashboard (A8, A10 D4: Home flows by its own width).
import { h } from "./core.js";
import { sourceDown } from "./sections.js";
import { couldntCheck } from "./wording.js";
import { composeHome, conditionTitle, homePrinterCard, homeReading, printerNote, saidWeather, sayHome, weatherClause } from "./home-reading.js";
import { decisionsState, drawDecisions } from "./home-decisions.js";
import { RECORDS } from "./home-reading.js";
import { calendarNote, dayRuler, downWords, drawRuler, markWhen, nextEvent, noDay, sweepOnce } from "./home-day.js";
import { holdPlace } from "./hold-place.js";
import { markLeadAsk, needMark, needTitle, needsOrder } from "./home-needs.js";
import { coveredIds, drawRest, systemRows, unreported } from "./home-rest.js";
import { mergeProblems, renderProblems } from "./control-room.js";
import { tint } from "./home-motion.js";

const EARLIER_NEEDS = "Nothing needed you when last read.";
const EARLIER_DAY = "This is the day as last read.";
const EARLIER_ASKS = "As last read.";
const HEADS_NAMED = 3;  // the Heads up line names this many conditions, then an ellipsis
const PROMPT = "Select a mark to see what it was.";

export function mountDashboard(state, parent) {
  state.hd = {};
  const hd = state.hd;
  hd.plot = h("div", { class: "hd-day__plot" }, h("span", { class: "ui-skeleton hd-day__skeleton" }));
  hd.detail = h("p", { class: "hd-day__detail", "aria-live": "polite" }, PROMPT);
  hd.note = h("p", { class: "hd-day__note", hidden: true });
  hd.next = h("p", { class: "hd-day__next", hidden: true });
  hd.needs = h("div", { class: "hd-needs__list" }, h("span", { class: "ui-skeleton hd-needs__skeleton" }));
  hd.decisions = h("div", { class: "hd-needs__decisions", hidden: true });  // A33: the owner's open questions
  hd.asked = decisionsState();
  hd.needsHeading = h("h2", { id: "hd-needs-h", tabindex: "-1" }, "Needs you");  // where focus goes when a group it was in goes
  // Drawn only when it holds something: a calm Home has no column that repeats the sentence (showNeeds).
  hd.needsSection = h("section", { class: "hd-needs", "aria-labelledby": "hd-needs-h" }, hd.needsHeading, hd.needs, hd.decisions);
  hd.dayHeading = h("h2", { id: "hd-day-h", tabindex: "-1" }, "Today");  // where focus goes when Needs you is not drawn
  hd.rest = h("section", { class: "hd-rest", "aria-label": "Everything else" });
  // What needs the owner first, then the day; what is fine closes the page. The Assistant is the head's button.
  hd.root = h("div", { class: "hd" },
    hd.needsSection,
    h("section", { class: "hd-day", "aria-labelledby": "hd-day-h" },
      h("div", { class: "hd-day__head" }, hd.dayHeading, hd.detail), hd.plot, hd.note, hd.next),
    hd.rest);
  parent.append(hd.root);
  const head = document.getElementById("page-title");
  head?.setAttribute("aria-live", "polite");  // the sentence is announced once, when it changes (A41 D2); the kit's render writes only then
  head?.setAttribute("aria-atomic", "true");
  // The page is not painted until the first read is drawn (revealPage), so the head says what it waits for: this line sits
  // under the skeleton and goes when the page is shown. It takes the purpose line's place, which a saying page doesn't have.
  hd.loading = h("p", { class: "hd-loading", role: "status" }, "Loading Home…");  // its own polite status: the head is busy, and says nothing until the sentence
  document.getElementById("page-subtitle")?.parentNode?.append(hd.loading);
  hd.lit = null;
  hd.marks = {};
  letRoomGo(hd);
}

export function leaveDashboard(state) {
  const head = document.getElementById("page-title");
  head?.removeAttribute("aria-live");  // another page's head doesn't announce
  head?.removeAttribute("aria-atomic");
  state.hd?.loading?.remove();
  if (state.hd) { letGo(state.hd); state.hd.unwatch?.(); }  // the room a held mark gave the page is Home's, not the next page's
  state.hd = null;  // a read still in flight renders nothing
}

// The page is first painted once the first read is drawn and Archivo is ready, so neither the data nor the font moves text
// the reader has begun to read (A41 D3, D4). The wait for the font is short; with no font API it is none.
const FONT_WAIT_MS = 1500;
function revealPage(hd) {
  if (hd.root.dataset.loaded !== undefined) return;
  const show = () => { hd.root.dataset.loaded = ""; hd.loading?.remove(); };
  const ready = globalThis.document?.fonts?.ready;
  if (!ready) return show();
  Promise.race([ready, new Promise((r) => setTimeout(r, FONT_WAIT_MS))]).then(show, show);
}

// Whether Needs you has anything to say: a calm Home goes straight to Today.
function showNeeds(hd) {
  const empty = !hd.needs.children.length && hd.decisions.hidden;
  hd.needsSection.hidden = empty;
  hd.root.classList.toggle("hd--calm", empty);
}

function light(hd, target) {
  for (const list of Object.values(hd.marks)) for (const el of list) el?.classList.remove("is-lit");
  hd.lit = target;
  if (target) hd.marks[target.lane]?.[target.index]?.classList?.add("is-lit");
}

// An ask or other row may disappear above the focused control. Restore asks by row ID and control, and the
// ruler by mark label, rather than pushing focus to an unrelated action at the old page-wide index.
const FOCUSABLE = "a[href], button, summary, textarea, [tabindex='0']";
function focusSpot(hd) {
  const el = document.activeElement;
  if (!el || !hd.root.contains(el)) return null;
  const row = el.closest(".ui-need[data-key]");
  if (row) {
    return { row: row.dataset.key, control: [...row.querySelectorAll(FOCUSABLE)].indexOf(el) };
  }
  if (el.matches(".hd-ruler__hit")) return { mark: el.getAttribute("aria-label") };
  return { index: [...hd.root.querySelectorAll(FOCUSABLE)].indexOf(el) };
}
function refocus(hd, spot) {
  if (!spot || hd.root.contains(document.activeElement)) return;
  let target;
  if (spot.row !== undefined) {
    const row = [...hd.needs.querySelectorAll(".ui-need[data-key]")].find((li) => li.dataset.key === spot.row);
    target = row?.querySelectorAll(FOCUSABLE)[spot.control] ?? (hd.needsSection.hidden ? hd.dayHeading : hd.needsHeading);
  } else if (spot.mark !== undefined) {
    target = [...hd.plot.querySelectorAll(".hd-ruler__hit")].find((hit) => hit.getAttribute("aria-label") === spot.mark) ?? hd.dayHeading;
  } else if (spot.index >= 0) {
    const all = [...hd.root.querySelectorAll(FOCUSABLE)];
    target = all[Math.min(spot.index, all.length - 1)];
  }
  target?.focus({ preventScroll: true });
}

// A mark's words sit above the ruler, and the ruler is under the reader's pointer or focus (A41 D3). drawRuler scrolls the
// page back by whatever the words moved the mark, which does nothing where the page can't scroll: words that take fewer
// lines than the last, at the page's top, or more lines on a page that fits the window. So while the reader is in the
// ruler the words keep the tallest room they have had (min-height, from the measured height), and a page too short to
// scroll back by what they grew is made that much taller than the window (the shell's own minimum height would swallow
// room added inside Home). Leaving the ruler (a mouse or focus going, or a press elsewhere: a tap that doesn't focus) gives
// the words their own height back (A41 D1: no gap of empty lines) and scrolls by what that moved the reader's mark: the
// control focus went to, what was pressed, what the mouse reached, else (out of the window, focus gone) the ruler. A mouse leaving into a box that holds the
// ruler (Home's own, the body: the gap between sections, which a stepped move crosses) lets nothing go until it reaches
// something else; that box starts above the words, and holding it, or the ruler, moved what the pointer was going to. The page keeps
// its window's height through the shrink, so at its end the browser doesn't clamp the scroll and move that mark. Where the
// page can't scroll up that far the words keep their room. After, the page's room is trimmed to its window. Both go whole when the window's width changes
// (a turned tablet: px measured for the old width) or Home is left. A height-only resize is a phone's toolbar.
function keepRoom(hd, change) {
  const was = hd.detail.getBoundingClientRect().height;
  hd.detail.style.minHeight = `${was}px`;
  change();
  const grew = hd.detail.getBoundingClientRect().height - was, page = document.documentElement;
  if (grew > 0 && window.scrollY + grew > page.scrollHeight - page.clientHeight) page.style.minHeight = `${page.clientHeight + window.scrollY + grew}px`;
}
const letGo = (hd) => { hd.detail.style.minHeight = ""; document.documentElement.style.minHeight = ""; };
const aside = (hd, el) => !!el?.getBoundingClientRect && el.isConnected && !hd.plot.contains(el) && !el.contains(hd.plot);  // beside the ruler, not around it
function leaveRuler(hd, to) {
  const held = hd.detail.style.minHeight, page = document.documentElement;
  const mark = aside(hd, to) ? to : hd.plot;
  if (held) {
    page.style.minHeight = `${window.scrollY + page.clientHeight}px`;
    const top = mark.getBoundingClientRect().top;
    holdPlace(() => { hd.detail.style.minHeight = ""; }, () => {
      const by = mark.getBoundingClientRect().top - top;
      if (by < 0 && window.scrollY + by < 0) { hd.detail.style.minHeight = held; return 0; }  // can't scroll up that far
      return by;
    });
  }
  if (page.style.minHeight) page.style.minHeight = `${window.scrollY + page.clientHeight}px`;
}
function letRoomGo(hd) {
  let mouseIn = false, width = window.innerWidth;
  const reached = (e) => {
    if (aside(hd, e.target)) { document.removeEventListener("pointerover", reached); leaveRuler(hd, e.target); }
    else if (hd.plot.contains(e.target)) document.removeEventListener("pointerover", reached);  // back in the ruler
  };
  hd.plot.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") mouseIn = true; });
  hd.plot.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch") return;
    mouseIn = false;
    if (hd.plot.contains(document.activeElement)) return;
    const to = e.relatedTarget || document.elementFromPoint?.(e.clientX, e.clientY);
    if (!to || aside(hd, to)) leaveRuler(hd, to);  // nothing: out of the window, the ruler is held
    else document.addEventListener("pointerover", reached, { passive: true });  // in the gap: wait for what it reaches
  });
  hd.plot.addEventListener("focusout", (e) => { if (!mouseIn && !hd.plot.contains(e.relatedTarget)) leaveRuler(hd, e.relatedTarget); });
  const pressed = (e) => { if (!hd.plot.contains(e.target)) leaveRuler(hd, e.target); };
  const resized = () => { if (window.innerWidth !== width) { width = window.innerWidth; letGo(hd); } };
  document.addEventListener("pointerdown", pressed, { passive: true });
  window.addEventListener?.("resize", resized, { passive: true });
  hd.unwatch = () => { for (const [t, fn] of [["pointerdown", pressed], ["pointerover", reached]]) document.removeEventListener(t, fn); window.removeEventListener?.("resize", resized); };
}

// Today (A40 D3). `today` null is /api/today not answering: its source's words in place of the ruler. A day that is read
// but has nothing dated says so; a lane that couldn't be read is named, never drawn as a quiet one.
function drawToday(hd, today, outside) {
  const model = dayRuler(today);
  hd.day = model ? today : null;
  hd.marks = {};
  const say = (lane, m) => keepRoom(hd, () => hd.detail.replaceChildren(h("b", {}, `${lane?.label ? `${lane.label}: ` : ""}${m.title}`), `, ${markWhen(m, hd.day)}`));
  if (!model) {
    hd.plot.replaceChildren(h("p", { class: "hd-day__down" }, sourceDown("Pi Hub")));
    hd.note.hidden = true;
  } else {
    if (model.lanes.length) {
      const drawn = drawRuler(hd.plot, model, hd.day, say);
      hd.marks = drawn.marks;
      sweepOnce(drawn.now, model.now);
    } else hd.plot.replaceChildren();
    hd.note.textContent = [noDay(model), downWords(model)].filter(Boolean).join(" ");
    hd.note.hidden = !hd.note.textContent;
  }
  hd.detail.hidden = !model?.lanes.length;  // nothing to point at, and no mark's words under a ruler that isn't there
  if (!model) hd.detail.textContent = PROMPT;
  const next = nextEvent(outside?.calendar);
  const note = outside?.calendar_stale ? calendarNote(outside) : "";
  hd.next.textContent = [note, next ? `Next: ${next}` : ""].filter(Boolean).join(" · ");
  hd.next.hidden = !hd.next.textContent;
  if (hd.lit) light(hd, hd.lit);
}

// The Decisions group into its own slot (A33), left in place when it is the same node, so a refresh doesn't move a row
// someone is answering. True when it shows open questions.
function showDecisions(hd, needs, onReload) {
  hd.reload = onReload;
  const node = drawDecisions(hd.asked, needs, onReload), shown = hd.decisions.firstChild, focused = shown?.contains(document.activeElement);
  // The last row answered: the kit leaves focus on the group's "Recorded: …" line. A read with nothing open keeps
  // that group, and focus with it, until focus moves on; the first read after that takes it away.
  if (!node && focused && !shown.querySelector(".ui-decision")) return false;
  if (shown !== node) {
    hd.decisionsHadFocus = focused;
    hd.decisions.replaceChildren(...(node ? [node] : []));
    if (!node) rescueFocus(hd);  // gone: nothing of it to restore by position, so straight to the heading
  }
  hd.decisions.hidden = !node;
  return !!node?.querySelector(".ui-decision");
}

// Focus that was inside a group that went, or was redrawn and not put back by position, goes to the Needs you heading,
// never to the top of the page, and the heading is brought into view if it is off screen.
function rescueFocus(hd) {
  if (hd.decisionsHadFocus && !hd.root.contains(document.activeElement)) {
    const heading = hd.needsSection.hidden ? hd.dayHeading : hd.needsHeading;  // the last ask went, and the section with it
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  hd.decisionsHadFocus = false;
}

// Home couldn't read the hub at all (now.js failed()). With nothing read yet, every section is drawn as it is when its
// own read fails (A8 D6): its source's words in place, never a skeleton left waiting. After a good load the sections
// stay as drawn (one missed refresh doesn't wipe the page, and the page's notice says the information is earlier); the
// head stops stating a current reading, the decisions shown stay marked not current (A33), and the systems' lamps give up
// their last reading: a lamp that said fine, or live, before the read failed says nothing of now.
export function dashboardUnread(state, onReload) {
  const hd = state.hd;
  if (!hd) return;
  if (!hd.drawn) {
    renderDashboard(state, { today: null, records: null, needs: null, now: null }, onReload);
    hd.drawn = false;  // source-down words are not a reading to keep: the next failure draws them again
    return;
  }
  const spot = focusSpot(hd);  // drawRest below rebuilds the Details summary; a refresh never moves focus (A41 D3)
  sayHome({ page: "home", label: "Home", asks: null });
  showDecisions(hd, null, hd.reload);
  hd.root.dataset.read = "failed";
  hd.needs.querySelector(".hd-need--lead")?.classList.remove("hd-need--lead");
  // The empty list was a calm claim about the last read; it can't be one about now. Asks and heads-up rows stay as drawn.
  if (!hd.hasAsks && !hd.needs.querySelector(".hd-needs__down") && hd.decisions.hidden) hd.needs.prepend(h("p", { class: "hd-needs__down" }, EARLIER_NEEDS));
  showNeeds(hd);
  // Kept ask rows are not a reading of now, and the head says the read failed: the column says they are as last read.
  if (hd.hasAsks && !hd.needsSection.querySelector(".hd-needs__earlier")) hd.needsSection.insertBefore(h("p", { class: "hd-needs__down hd-needs__earlier" }, EARLIER_ASKS), hd.needs);
  if (hd.day) { hd.note.textContent = EARLIER_DAY; hd.note.hidden = false; }  // the ruler is the earlier day, and its Now line is not now
  drawRest(hd.rest, ...hd.restArgs.slice(0, 2), { stale: true, skip: hd.restArgs[2] });
  refocus(hd, spot);
  rescueFocus(hd);
}

// One render of everything Home read. `src` holds each route's answer, null for one that didn't answer.
export function renderDashboard(state, src, onReload) {
  const hd = state.hd;
  if (!hd) return;
  const nowTs = Math.floor(Date.now() / 1000);
  const spot = focusSpot(hd);
  hd.decisionsHadFocus ||= hd.needsSection.contains(document.activeElement);  // an ask row or the kit's closing line had it: it must land somewhere
  delete hd.root.dataset.read;
  hd.needsSection.querySelector(".hd-needs__earlier")?.remove();  // this read is current

  drawToday(hd, src.today, src.outside);

  // The stale-print notice: the sentence says what the print was, and this says the source went quiet.
  const card = homePrinterCard(src.now, src.records);
  const quiet = printerNote(card, nowTs);
  if (hd.printerNote?.isConnected && quiet) hd.printerNote.replaceWith(quiet); else if (quiet) hd.root.prepend(quiet); else hd.printerNote?.remove();
  hd.printerNote = quiet;

  // Needs you (asks) and Heads up (conditions, A36 D6): ordered by tone; the badge counts asks only.
  const down = [src.needs ? couldntCheck(src.needs) : sourceDown("Needs you"), src.records ? "" : sourceDown(RECORDS)].filter(Boolean);
  const probs = !src.needs && !src.records ? null : needsOrder(mergeProblems(src.records || [], src.needs));
  state.probs = probs;
  const asks = probs ? probs.filter((p) => p.itemKind !== "heads_up") : null;
  const headsUp = probs ? probs.filter((p) => p.itemKind === "heads_up") : [];
  const note = down.length ? h("p", { class: "hd-needs__down" }, `${down.join(". ")}. It will keep trying.`) : null;
  hd.hasAsks = !!asks?.length;  // dashboardUnread: whether the list holds asks, or only the calm claim
  const asked = showDecisions(hd, src.needs, onReload);  // under the condition rows; never counted (A33)
  const ownerDecisions = Object.hasOwn(src.needs || {}, "decisions")
    ? (Array.isArray(src.needs.decisions?.open) ? (hd.asked.last?.length ?? 0) : null)
    : (!src.needs && hd.asked.owner ? null : undefined);
  const clause = weatherClause(src.outside?.weather);
  const rows = systemRows(src.records, coveredIds(probs));
  const unseen = rows ? { count: unreported(rows).length, all: rows.length > 0 && rows.every((r) => r.tone === "unknown") } : null;
  const said = sayHome(homeReading(src, { asks, headsUp, probs, decisions: ownerDecisions, weather: clause, quiet: unseen, named: HEADS_NAMED }));
  // The line names the conditions (A36 D6: "2 heads up: Wind advisory, Pi warm"), in the words the sentence uses.
  const headsOpen = !!hd.needs.querySelector(".hd-heads-up")?.open;  // a refresh keeps Heads up as the owner left it
  const headsSummary = `${headsUp.length} heads up: ${headsUp.slice(0, HEADS_NAMED).map((p) => conditionTitle(p, src.records)).join(", ")}${headsUp.length > HEADS_NAMED ? "…" : ""}`;
  const headsBefore = hd.needs.querySelector(".hd-heads-up > summary")?.textContent;
  // The kit draws each row's Details closed: a row the owner opened stays open when the list is drawn again.
  const openRows = new Set([...hd.needs.querySelectorAll(".ui-need[data-key]")].filter((li) => li.querySelector(".ui-need__details")?.open).map((li) => li.dataset.key));
  const worded = (list) => list.map((p) => ({ ...p, title: needTitle(p, src.records) }));
  hd.needs.replaceChildren(...[
    asks?.length ? renderProblems(worded(asks), onReload, { clearing: true }) : null,
    note,
    headsUp.length ? h("details", { class: "hd-heads-up", open: headsOpen || null }, h("summary", { class: "hd-summary" }, headsSummary), renderProblems(worded(headsUp), onReload)) : null,
  ].filter(Boolean));
  for (const li of hd.needs.querySelectorAll(".ui-need[data-key]")) if (openRows.has(li.dataset.key)) li.querySelector(".ui-need__details")?.setAttribute("open", "");
  showNeeds(hd);
  const headsNow = hd.needs.querySelector(".hd-heads-up > summary");
  if (headsBefore && headsNow && headsBefore !== headsNow.textContent) tint(headsNow);  // what the Heads up line says changed (A41 D2)
  const lis = new Map([...hd.needs.querySelectorAll(".ui-need")].map((el) => [el.dataset?.key, el]));
  markLeadAsk(asks, lis, src.records, src.needs?.unread);
  (probs || []).forEach((p) => {
    const li = lis.get(p.id), target = hd.day ? needMark(p, hd.day) : null;
    if (!li || !target) return;
    const on = () => light(hd, target), off = () => light(hd, null);
    for (const ev of ["mouseenter", "focusin"]) li.addEventListener(ev, on);
    for (const ev of ["mouseleave", "focusout"]) li.addEventListener(ev, off);
    li.addEventListener("click", (e) => { if (!e.target?.closest?.("a,button,summary")) light(hd, hd.lit === target ? null : target); });
  });

  // Everything else: the weather is listed here only when Home's sentence didn't carry it (A40 D6).
  hd.restArgs = [src.records, coveredIds(probs), saidWeather(said, clause) ? "weather" : ""];
  drawRest(hd.rest, ...hd.restArgs.slice(0, 2), { skip: hd.restArgs[2] });
  refocus(hd, spot);
  rescueFocus(hd);
  hd.drawn = true;  // a load has been drawn (dashboardUnread)
  revealPage(hd);
}
