// Home as now.js mounts it, under the page head that says the sentence (the kit's ui-say), for the tests that read what Home
// said: withHead() returns the head, the dashboard's state and a `said()` of the sentences written.
import { readFileSync } from "node:fs";
import { install, text } from "./fake_dom.mjs";
import "./kit.mjs";
import { pageHead } from "../../hub/static/js/page-parts.js";
import { mountDashboard } from "../../hub/static/js/home-dashboard.js";
import * as nowPage from "../../hub/static/js/now.js";

const sayMod = { exports: {} };
new Function("module", readFileSync(new URL("../../hub/static/ui/say.js", import.meta.url), "utf8"))(sayMod);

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

