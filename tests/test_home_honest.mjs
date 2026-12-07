// Home never states a calm it did not read (UI review of the A40 build, finding 1): the headline for records that are
// all unknown, a stale source or a source that is down never says "Nothing needs you." alone; it says what is unknown, in
// a person's words, and the second line says only what the Heads up summary under Needs you does not (finding 4).
import test from "node:test";
import assert from "node:assert/strict";
import { text } from "./helpers/fake_dom.mjs";
import { withHead } from "./helpers/home_head.mjs";
import { renderDashboard } from "../hub/static/js/home-dashboard.js";

const NEEDS0 = { count: 0, heads_up_count: 0, unread: [], items: [] };
const AS_OF = Math.floor(Date.now() / 1000) - 3 * 3600;

test("every record unknown: the headline says none has reported, never 'Nothing needs you.'", () => {
  const h = withHead();
  try {
    const records = ["internet", "adguard", "backups"].map((id) => ({ id, state: "unknown" }));  // no severity: never answered
    renderDashboard(h.state, { today: null, records, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you here.", "No system has reported lately."]);
  } finally { h.done(); }
});

test("a stale source: the headline counts it and is not the calm sentence", () => {
  const h = withHead();
  try {
    const records = [{ id: "internet", state: "ok", severity: "ok", stale: true, as_of: AS_OF }, { id: "pc", state: "on", severity: "ok" }];
    renderDashboard(h.state, { today: null, records, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you here.", "One system hasn't reported lately."]);
    const two = [...records, { id: "backups", state: "ok", severity: "ok", stale: true, as_of: AS_OF }];
    renderDashboard(h.state, { today: null, records: two, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you here.", "Two systems haven't reported lately."]);
    assert.match(text(h.hd.rest), /Not reported: internet and backups\./, "the fine line names which");
  } finally { h.done(); }
});

test("a source that is down: the record list or Needs you not answering is never calm", () => {
  const h = withHead();
  try {
    renderDashboard(h.state, { today: null, records: null, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you here.", "Pi Hub's record list wasn't read."]);
    renderDashboard(h.state, { today: null, records: [{ id: "pc", state: "on", severity: "ok" }], needs: { ...NEEDS0, unread: ["Local AI"] }, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you here.", "Local AI wasn't read."]);
  } finally { h.done(); }
});

test("a calm read keeps the calm sentence, and nothing else is claimed", () => {
  const h = withHead();
  try {
    const records = [{ id: "internet", state: "ok", severity: "ok" }, { id: "pc", state: "on", severity: "ok" }];
    renderDashboard(h.state, { today: null, records, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you."]);
  } finally { h.done(); }
});

test("a record already under Needs you is not counted again as unreported", () => {
  const h = withHead();
  try {
    const records = [{ id: "pc", state: "on", severity: "ok", stale: true, as_of: AS_OF }];
    const needs = { count: 1, heads_up_count: 0, unread: [], items: [{ id: "x", kind: "ask", tone: "warn", title: "The PC", record: "pc", source: "Pi Hub" }] };
    renderDashboard(h.state, { today: null, records, needs, now: {} }, () => {});
    assert.deepEqual(h.said(), ["One thing needs you."]);
  } finally { h.done(); }
});

test("a printer alert's standalone heading never borrows the detail's pronoun", () => {
  const h = withHead();
  try {
    for (const effect of ["It stops the print.", "It pauses the print.", ""]) {
      const title = "X2D: The front door is open";
      const detail = [effect, "Alert 0300-800C."].filter(Boolean).join(" ");
      const alert = { id: "pi:source:hms:0300-800C", record: "hms", source: "Pi Hub", title, detail,
        kind: "ask", tone: "bad", ack: true, link: "/workshop" };
      const needs = { ...NEEDS0, count: 1, decisions: { open: [] }, items: [alert] };
      const records = [{ id: "hms", state: "stopped", severity: "problem" }];
      renderDashboard(h.state, { today: null, records, needs, now: {} }, () => {});
      assert.deepEqual(h.said(), ["One thing needs you."]);
      const row = h.hd.needs.querySelector(".ui-need");
      assert.ok(text(row).includes(title));
      assert.ok(text(row).includes(detail));
      assert.ok(row.classList.contains("hd-need--lead"));
      assert.equal(new URL(row.querySelector("a").getAttribute("href")).pathname, "/workshop");
      assert.ok(row.querySelector(".ui-need__ack"));
      const other = { id: "x", source: "Pi Hub", title: "Movie drive", detail: "The movie drive dropped out.",
        kind: "ask", tone: "bad", link: "/drives" };
      const mixed = { ...needs, count: 2, items: [alert, other] };
      renderDashboard(h.state, { today: null, records, needs: mixed, now: {} }, () => {});
      assert.deepEqual(h.said(), ["Two things need you.", "The movie drive dropped out."]);
      assert.deepEqual(h.hd.needs.querySelectorAll(".ui-need").map((el) => el.dataset.key), [alert.id, other.id]);
      renderDashboard(h.state, { today: null, records, needs: { ...mixed, unread: ["Local AI"] }, now: {} }, () => {});
      assert.deepEqual(h.said(), ["Two things need you.", "Local AI wasn't read."]);
    }
  } finally { h.done(); }
});

// A failed refresh after a good load (UI review finding 2): what was drawn stays, but nothing on it claims to be now.
const START = 1_793_854_800;
const DAY = { day: "2026-11-05", start: START, end: START + 86_400, now: START + 15.5 * 3600,
  lanes: [{ id: "printer", label: "X2D", source: "Bambuddy", available: true,
    marks: [{ start: START + 3600, end: START + 7200, kind: "ok", title: "Clip: Finished" }] }],
  counts: { finished: 1, failed: 0, power: 0, updates: 0 } };

test("after a failed refresh the empty Needs you list says it is earlier information, and Today says it is not current", async () => {
  const { dashboardUnread } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  try {
    const records = [{ id: "internet", state: "ok", severity: "ok" }];
    renderDashboard(h.state, { today: DAY, records, needs: NEEDS0, now: {} }, () => {});
    assert.equal(h.hd.note.hidden, true, "a current day carries no note");
    dashboardUnread(h.state, () => {});
    assert.doesNotMatch(text(h.hd.needs), /Nothing needs you/, "no calm claim after a miss");
    assert.match(text(h.hd.needs), /^Nothing needed you when last read\.$/);
    assert.equal(h.hd.note.hidden, false);
    assert.match(text(h.hd.note), /^This is the day as last read\.$/);
    assert.ok(h.hd.root.querySelector(".hd-ruler"), "the ruler stays");
    renderDashboard(h.state, { today: DAY, records, needs: NEEDS0, now: {} }, () => {});
    assert.equal(h.hd.note.hidden, true, "a good read clears the note");
    assert.doesNotMatch(text(h.hd.needs), /when last read/);
  } finally { h.done(); }
});

test("after a failed refresh a list with asks keeps them, and one with only heads up says earlier information too", async () => {
  const { dashboardUnread } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  try {
    const heads = { id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather", detail: "Wind advisory", record: "weather" };
    renderDashboard(h.state, { today: null, records: [], needs: { count: 0, heads_up_count: 1, unread: [], items: [heads] }, now: {} }, () => {});
    dashboardUnread(h.state, () => {});
    assert.match(text(h.hd.needs), /Nothing needed you when last read\./);
    assert.ok(h.hd.needs.querySelector("details.hd-heads-up"), "the heads-up line is kept");
    const ask = { id: "a", kind: "ask", tone: "warn", title: "First ask", link: "/workshop" };
    renderDashboard(h.state, { today: null, records: [], needs: { count: 1, items: [ask], unread: [] }, now: {} }, () => {});
    dashboardUnread(h.state, () => {});
    assert.doesNotMatch(text(h.hd.needs), /Nothing needed you/);
    assert.equal(h.hd.needs.querySelectorAll(".ui-need").length, 1);
  } finally { h.done(); }
});

// UI review: a failed refresh keeps the ask rows, and the head already says the read failed, so a kept row with no mark
// looked current. The Needs you column says "As last read." under its heading, only while a failed read keeps asks.
test("kept ask rows are marked as last read after a failed refresh, and only then", async () => {
  const { dashboardUnread } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  const marks = () => h.hd.needsSection.querySelectorAll(".hd-needs__earlier");
  try {
    const ask = { id: "a", kind: "ask", tone: "warn", title: "First ask", link: "/workshop" };
    const heads = { id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather", detail: "Wind advisory", record: "weather" };
    dashboardUnread(h.state, () => {});  // nothing was ever read: no rows are kept, the source's own words stand
    assert.equal(marks().length, 0, "a first read that failed keeps no rows");
    renderDashboard(h.state, { today: null, records: [], needs: { count: 1, items: [ask], unread: [] }, now: {} }, () => {});
    assert.equal(marks().length, 0, "a good read is current");
    dashboardUnread(h.state, () => {});
    assert.equal(marks().length, 1, "the failed read keeps the ask, and says so");
    assert.equal(text(marks()[0]), "As last read.");
    assert.equal(h.hd.needsSection.children.indexOf(marks()[0]), h.hd.needsSection.children.indexOf(h.hd.needsHeading) + 1, "under the heading, above the rows");
    dashboardUnread(h.state, () => {});
    assert.equal(marks().length, 1, "a second failed read does not stack another");
    renderDashboard(h.state, { today: null, records: [], needs: { count: 1, items: [ask], unread: [] }, now: {} }, () => {});
    assert.equal(marks().length, 0, "the next good read takes it away");
    renderDashboard(h.state, { today: null, records: [], needs: { count: 0, heads_up_count: 1, unread: [], items: [heads] }, now: {} }, () => {});
    dashboardUnread(h.state, () => {});
    assert.equal(marks().length, 0, "only heads up kept: its own earlier-information line says it");
  } finally { h.done(); }
});

// A print that finishes on another day (UI review finding 3): the sentence never says "done about 1:20 AM" as if it were
// tonight. The kit's clock hook is used; its 60-character limit then drops the finish time from the sentence (a kit gap:
// no phrase for another day), so the ruler's words carry it.
test("the sentence never gives another day's finish time as a bare clock time", async () => {
  const { composeHome, homeReading } = await import("../hub/static/js/home-reading.js");
  const h = withHead();
  try {
    const at = new Date(2026, 10, 25, 22, 0, 0), ms = at.getTime();
    const card = (minutes) => ({ state: "printing", progress: 45, percent: 45, minutes_left: minutes, job_name: "Clip.gcode.3mf", as_of: ms / 1000,
      actions: [], telemetry: { status: "live", source: "Bambuddy", observed_at: at.toISOString() } });
    const said = (minutes) => composeHome(homeReading({ needs: NEEDS0, now: { printer: card(minutes) }, records: [] }, { asks: [], headsUp: [], probs: [] }), ms).sentences[1];
    // The clock is written in the reader's locale (the Pi's Node runs en-GB: "23:00"), so the expected time is made the same way.
    const tonight = new Date(ms + 60 * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    assert.equal(said(60), `The X2D is 45% through its print, done about ${tonight}.`, "tonight stays as it was");
    assert.doesNotMatch(said(240), /done about \d/, "2:00 AM tomorrow is not a bare time");
    assert.match(said(240), /^The X2D is 45% through its print\.$|tomorrow/);
  } finally { h.done(); }
});

// One place per condition (UI review finding 4): the Heads up line names it, the second line does not repeat it, and no
// string of Home's own says "Label: label:".
test("a bad heads-up condition is named in the Heads up line alone, with no doubled colon", () => {
  const h = withHead();
  try {
    const records = [{ id: "internet", state: "down", severity: "problem", headline: "down" }];
    renderDashboard(h.state, { today: null, records, needs: NEEDS0, now: {} }, () => {});
    assert.deepEqual(h.said(), ["Nothing needs you."]);
    assert.equal(text(h.hd.needs.querySelector("summary")), "1 heads up: The internet is down");
    // a record state the table has no words for keeps its own "Label: state", said as "Label state" in the line
    renderDashboard(h.state, { today: null, records: [{ id: "obico", state: "warning", severity: "attention", headline: "Blurry picture" }], needs: NEEDS0, now: {} }, () => {});
    const line = text(h.hd.needs.querySelector("summary"));
    assert.equal(line, "1 heads up: Failure detection blurry picture");
    assert.doesNotMatch(line, /:.*:/, "one colon, ours");
    for (const s of h.said()) assert.doesNotMatch(s, /:.*:/);
  } finally { h.done(); }
});

test("conditions the Heads up line cuts off are still said, and a bad ask is not repeated in the second line", () => {
  const h = withHead();
  try {
    const heads = (n, tone = "warn") => ({ id: `h${n}`, source: "Other", tone, kind: "heads_up", title: `Condition ${n}`, detail: "" });
    const items = [heads(1), heads(2), heads(3), heads(4, "bad")];
    renderDashboard(h.state, { today: null, records: [], needs: { count: 0, heads_up_count: 4, unread: [], items }, now: {} }, () => {});
    assert.equal(text(h.hd.needs.querySelector("summary")), "4 heads up: Condition 4, Condition 1, Condition 2…", "bad first, then three");
    assert.deepEqual(h.said(), ["Nothing needs you.", "Condition 3."], "the one the line cut off");
    const ask = { id: "a", source: "Print lab", tone: "bad", kind: "ask", title: "The X2D stopped the print", link: "/workshop" };
    renderDashboard(h.state, { today: null, records: [], needs: { count: 1, heads_up_count: 0, unread: [], items: [ask] }, now: {} }, () => {});
    assert.equal(h.said()[0], "One thing needs you.");
    assert.doesNotMatch(h.said().join(" "), /stopped the print/, "the ask row says it; the second line does not restate it");
    assert.equal(text(h.hd.needs.querySelector(".ui-need")).includes("The X2D stopped the print"), true, "the row still does");
  } finally { h.done(); }
});

// Calm Home (UI review finding 5): an empty Needs you column draws nothing; the sentence already says it.
test("calm: the Needs you section is not drawn, Today takes the width, and it returns the moment something is there", async () => {
  const { dashboardUnread } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  try {
    const records = [{ id: "internet", state: "ok", severity: "ok" }];
    renderDashboard(h.state, { today: DAY, records, needs: NEEDS0, now: {} }, () => {});
    assert.equal(h.hd.needsSection.hidden, true, "no heading and no line that repeats the sentence");
    assert.ok(h.hd.root.classList.contains("hd--calm"));
    assert.equal(text(h.hd.needs), "");
    assert.ok(h.hd.root.querySelector(".hd-ruler"));

    const ask = { id: "a", kind: "ask", tone: "warn", title: "First ask", link: "/workshop" };
    renderDashboard(h.state, { today: DAY, records, needs: { count: 1, items: [ask], unread: [] }, now: {} }, () => {});
    assert.equal(h.hd.needsSection.hidden, false);
    assert.equal(h.hd.root.classList.contains("hd--calm"), false);

    const heads = { id: "pi:Weather", source: "Pi Hub", tone: "warn", kind: "heads_up", title: "Weather", detail: "Wind advisory", record: "weather" };
    renderDashboard(h.state, { today: DAY, records, needs: { count: 0, heads_up_count: 1, unread: [], items: [heads] }, now: {} }, () => {});
    assert.equal(h.hd.needsSection.hidden, false, "a heads-up line is something");
    assert.equal(h.hd.needs.querySelector(".ui-needs__empty"), null, "and the kit's calm line is not drawn above it");

    renderDashboard(h.state, { today: DAY, records, needs: NEEDS0, now: {} }, () => {});
    assert.equal(h.hd.needsSection.hidden, true);
    dashboardUnread(h.state, () => {});
    assert.equal(h.hd.needsSection.hidden, false, "a failed refresh says so where Needs you was");
    assert.match(text(h.hd.needs), /^Nothing needed you when last read\.$/);
    assert.equal(h.hd.root.classList.contains("hd--calm"), false);
  } finally { h.done(); }
});

test("a source that is down is not calm: the section says so", () => {
  const h = withHead();
  try {
    renderDashboard(h.state, { today: null, records: [{ id: "internet", state: "ok", severity: "ok" }], needs: null, now: {} }, () => {});
    assert.equal(h.hd.needsSection.hidden, false);
    assert.match(text(h.hd.needs), /Needs you isn't answering/);
  } finally { h.done(); }
});

test("the Today prompt is one short line, not instruction text that wraps on a phone", async () => {
  const h = withHead();
  try {
    const hint = text(h.hd.detail);
    assert.ok(hint.length <= 34, `"${hint}" is ${hint.length} characters`);
    assert.doesNotMatch(hint, /point at|tab to/, "no list of input methods");
    assert.match(hint, /mark/);
  } finally { h.done(); }
});

// UI review: the loading line sat outside the head's live region (the h1 is busy, so it says nothing until the sentence),
// so a screen reader heard nothing while the page waited. It is its own polite status, once, and not inside the h1, whose
// own announcement of the sentence would otherwise be a second one.
test("the loading line is announced once, as a status of its own, outside the head's live region", () => {
  const h = withHead();
  try {
    const line = h.dom.document.getElementById("page-subtitle").parentNode.childNodes.find((n) => /hd-loading/.test(n.className || ""));
    assert.equal(line.getAttribute("role"), "status");
    assert.equal(line.getAttribute("aria-live"), null, "role=status is the one live setting; not a second one");
    assert.equal(h.h1.getAttribute("aria-busy"), "true", "the sentence waits (busy) and is announced when it lands");
    assert.ok(!h.h1.querySelectorAll("*").some((n) => /hd-loading/.test(n.className || "")), "not inside the h1's live region");
    renderDashboard(h.state, { today: null, records: [], needs: NEEDS0, now: {} }, () => {});
    assert.equal(line.parentNode, null, "removed once the sentence lands");
  } finally { h.done(); }
});

// A41 D3 follow-up: the page is not painted until the first read is drawn, so the head says what it waits for.
test("the head says 'Loading Home…' from mount until the first read is drawn, and leaving clears it", async () => {
  const { leaveDashboard } = await import("../hub/static/js/home-dashboard.js");
  const h = withHead();
  try {
    const line = () => h.dom.document.getElementById("page-subtitle").parentNode.childNodes.filter((n) => /hd-loading/.test(n.className || ""));
    assert.equal(line().length, 1, "there from mount, with the skeleton");
    assert.equal(text(line()[0]), "Loading Home…");
    renderDashboard(h.state, { today: null, records: [], needs: NEEDS0, now: {} }, () => {});
    assert.equal(line().length, 0, "gone once the page is shown");
  } finally { h.done(); }
  const g = withHead();
  try {
    leaveDashboard(g.state);
    assert.equal(g.dom.document.getElementById("page-subtitle").parentNode.childNodes.filter((n) => /hd-loading/.test(n.className || "")).length, 0, "leaving before the first read clears it");
  } finally { g.done(); }
});
