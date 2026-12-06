// A44: emphasize one current ask without changing the row, the order or the action.
import test from "node:test";
import assert from "node:assert/strict";
import { install } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { dashboardUnread, mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";

const ask = (id, fields = {}) => ({ id, title: id, source: "Print lab", tone: "warn", kind: "ask",
  as_of: new Date().toISOString(), more: "Original detail", link: "/lab", action: { key: "fix_plan", link: "/lab" }, ...fields });
const frame = (items, records = [], unread = []) =>
  ({ today: null, records, needs: { items, unread, count: items.length, decisions: { open: [] } } });

function setup(t) {
  const env = install();
  t.after(env.uninstall);
  const state = {};
  mountDashboard(state, env.root());
  return { hd: state.hd, draw: (src) => renderDashboard(state, src, () => {}), fail: () => dashboardUnread(state, () => {}) };
}

const keys = (hd, selector) => [...hd.needs.querySelectorAll(selector)].map((row) => row.dataset.key);
const lead = (hd) => keys(hd, ".hd-need--lead");

test("lead is the first current actionable row without changing kit order, key or destination", (t) => {
  const { hd, draw } = setup(t);
  draw(frame([
    ask("second"), ask("old-lab", { tone: "bad", as_of: "2026-01-01T00:00:00Z" }), ask("unknown", { tone: "bad", record: "backups" }),
    ask("stale", { tone: "bad", record: "printer" }),
    ask("not-a-link", { tone: "bad", link: "", action: null }),
    ask("first", { tone: "bad" }), ask("advisory", { kind: "heads_up" }),
  ], [{ id: "printer", state: "paused", stale: true }, { id: "backups", state: "unknown" }]));
  assert.deepEqual(keys(hd, ".ui-need"), ["old-lab", "unknown", "stale", "not-a-link", "first", "second", "advisory"]);
  assert.deepEqual(lead(hd), ["first"]);
  const row = hd.needs.querySelector(".hd-need--lead");
  assert.equal(new URL(row.querySelector("a").getAttribute("href")).pathname, "/lab");
  assert.equal(row.querySelectorAll("a").length, 1);
  assert.equal(row.querySelector(".ui-need__details").open, false);
});

test("partial and full read failures do not promote stored, unavailable or heads-up rows", (t) => {
  const { hd, draw, fail } = setup(t);
  const lab = ask("lab"), assistant = ask("assistant", { source: "Local AI", tone: "bad" });
  draw(frame([lab, assistant], [], ["Local AI"]));
  assert.deepEqual(lead(hd), ["lab"], "other current sources still count");
  fail();
  assert.deepEqual(lead(hd), []);
  assert.ok(hd.needs.querySelector('[data-key="lab"]'), "earlier row remains visible, not emphasized");
  draw(frame([lab, assistant], [{ id: "mac_lab", state: "mac_silent" }], ["Local AI"]));
  assert.deepEqual(lead(hd), []);
  draw(frame([ask("heads", { kind: "heads_up" })]));
  assert.deepEqual(lead(hd), []);
  assert.ok(hd.needs.querySelector(".hd-heads-up"), "heads up remains in its own section");
  draw(frame([]));
  assert.equal(hd.needsSection.hidden, true);
});

test("refresh preserves focus and the open Details on the same ask; a cleared last ask lands on Today", (t) => {
  const { hd, draw } = setup(t);
  const a = ask("a"), b = ask("b");
  draw(frame([a, b]));
  const details = hd.needs.querySelector('[data-key="b"] details');
  details.setAttribute("open", "");
  details.querySelector("summary").focus();
  draw(frame([b]));
  const kept = hd.needs.querySelector('[data-key="b"] details');
  assert.equal(document.activeElement, kept.querySelector("summary"));
  assert.ok(kept.hasAttribute("open"), "the retained ask stays open");
  assert.deepEqual(lead(hd), ["b"]);
  draw(frame([]));
  assert.equal(document.activeElement, hd.dayHeading);
});
