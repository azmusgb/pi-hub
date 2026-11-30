// Home never states a calm it did not read (UI review of the A40 build, finding 1): the headline for records that are
// all unknown, a stale source or a source that is down never says "Nothing needs you." alone; it says what is unknown, in
// a person's words, and the second line says only what the Heads up summary under Needs you does not (finding 4).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { install, text } from "./helpers/fake_dom.mjs";
import "./helpers/kit.mjs";
import { pageHead } from "../hub/static/js/page-parts.js";
import { mountDashboard, renderDashboard } from "../hub/static/js/home-dashboard.js";
import * as nowPage from "../hub/static/js/now.js";

const sayMod = { exports: {} };
new Function("module", readFileSync(new URL("../hub/static/ui/say.js", import.meta.url), "utf8"))(sayMod);

export function withHead() {
  const dom = install();
  globalThis.ApplianceSay = sayMod.exports;
  const header = dom.document.createElement("header");
  const h1 = Object.assign(dom.document.createElement("h1"), { id: "page-title", className: "brand" });
  const sub = Object.assign(dom.document.createElement("p"), { id: "page-subtitle", className: "top-sub" });
  header.append(h1, sub);
  dom.document.body.append(header);
  pageHead(h1, sub, { label: "Home", purpose: "Your home at a glance", says: nowPage.says, key: "now" });
  const state = {};
  mountDashboard(state, dom.root());
  return { dom, h1, state, hd: state.hd, said: () => h1.querySelectorAll(".ui-say__s").map(text),
    done() { delete globalThis.ApplianceSay; dom.uninstall(); } };
}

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
