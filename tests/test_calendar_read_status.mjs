import test from "node:test";
import assert from "node:assert/strict";
import { calendarNote } from "../hub/static/js/home-day.js";

test("the calendar distinguishes unread, retained, and successful empty reads", () => {
  assert.equal(calendarNote(null), "Calendar unavailable");
  assert.equal(calendarNote({ calendar: null }), "Calendar unavailable");
  assert.equal(calendarNote({ calendar: [], calendar_stale: true }), "Calendar as last read");
  assert.equal(calendarNote({ calendar: [{ title: "Visit" }], calendar_stale: true }), "Calendar as last read");
  assert.equal(calendarNote({ calendar: [] }), "");
});
