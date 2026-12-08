// Home & network › Network: the internet, ad blocking and guest Wi-Fi. The devices are /devices (devices.js). A7 P1: the
// faceplate is the internet; the hops, the house's machines, ad blocking and guest Wi-Fi are sections of lamp rows.
import { api, ensure, h } from "./core.js";
import { faceplate, faceplateLoading, fillNeedsHere, lampRows, needsHere, sayHead, section } from "./page-parts.js";
import { openInRow } from "./section-links.js";
import { plainInternet } from "./wording.js";

export const every = 10;
export const says = true;  // A37 R1: the head is the reading, in the kit's words (the router draws it for a page that says so)

export function mount(state) {
  state.plate = h("div", {}, faceplateLoading("Internet", { plate: true }));
  state.needs = needsHere();
  state.extras = h("div", { class: "stack" });
  state.root.append(state.plate, state.needs, state.extras, openInRow("internet"));
}

const ms = (v) => (Number.isFinite(v) ? `${Math.round(v * 10) / 10} ms` : null);
// As Home's network panel: slow past 60 ms, no answer is bad.
const hop = (title, detail, v) => ({ title, detail, value: ms(v),
  ...(!Number.isFinite(v) ? { tone: "bad", word: "No answer" } : v > 60 ? { tone: "warn", word: "Slow" } : { tone: "ok", word: "OK" }) });
const mbps = (v) => (Number.isFinite(v) ? `${Math.round(v * 10) / 10} Mbps` : null);


// Paused protection still answers lookups and blocks none, so it is said plainly, not as a count (iPad, 1 Nov).
export function adBlocking(adguard) {
  if (!adguard?.available) return { title: "Ad blocking", detail: "AdGuard isn't answering.", tone: "unknown", word: "Unknown" };
  const counted = `${adguard.blocked.toLocaleString()} of ${adguard.queries.toLocaleString()} lookups blocked today`;
  return adguard.protection === false
    ? { title: "Ad blocking", detail: `AdGuard's protection is paused. ${counted}.`, tone: "warn", word: "Off" }
    : { title: "Ad blocking", detail: `${counted[0].toUpperCase()}${counted.slice(1)}.`, tone: "ok", word: "On" };
}

// The faceplate and the sources line from /api/now's network, so they can be checked without a browser. A missing or
// unknown reading is never shown as fine.
// The internet's standing from the monitor's reading: "ok", "slow" or "down", or null when the checks aren't answering
// (a failed read, status unknown, or no figures). Unknown is never ok.
function standing(net) {
  const answering = !!net && net.status !== "unknown" && (Number.isFinite(net.orbi_ms) || Number.isFinite(net.wan_ms));
  if (!answering) return null;
  if (net.status === "bad") return "down";
  return plainInternet(net).startsWith("Internet slow") ? "slow" : "ok";
}

// What the kit's sentence is given (A37 R2): facts, never words.
// - The monitor didn't answer (no figures, status unknown): "unavailable", never fine.
// - The hub didn't answer (`failed`: the /api/now read itself failed): the monitor was never asked, so Pi Hub is the source
//   that went quiet, and the last standing (`last`) is kept in the past tense, never said as current.
// - Ad blocking says only what was read: "on" and "paused" are answers, a protection state AdGuard didn't give is "unknown",
//   so the sentence claims neither on nor off.
export function internetReading(net, adguard, { failed = false, last = null } = {}) {
  if (failed) {
    return last ? { state: "stale", as_of: last.at, status: last.status, source: "Pi Hub" } : { state: "unavailable", unanswered: "Pi Hub" };
  }
  const status = standing(net);
  if (!status) return { state: "unavailable", source: "Network monitor" };
  const ad = !adguard ? "unknown" : !adguard.available ? "unavailable"
    : adguard.protection === true ? "on" : adguard.protection === false ? "paused" : "unknown";
  return { state: "live", source: "Network monitor", status, adguard: ad };
}

// The plate (A37 R4): the head says the reading, so the plate keeps the lamp and the traffic, and no readout or caption.
export function internetPlate(net) {
  const status = standing(net);
  if (!status) return faceplate({ name: "Internet", lamp: ["unknown", "Not answering"], plate: true });
  return faceplate({
    name: "Internet", plate: true,
    lamp: status === "down" ? ["bad", "Internet down"] : status === "slow" ? ["warn", "Internet slow"] : ["ok", "Internet OK"],
    readings: [["Down, right now", mbps(net.orbi_down_mbps)], ["Up, right now", mbps(net.orbi_up_mbps)]],
  });
}

export function networkSources(net, adguard) {
  const up = !!net && net.status !== "unknown";
  return [up ? { name: "Network monitor", tone: "ok" } : { name: "Network monitor", tone: "bad", word: "isn't answering" },
    adguard?.available ? { name: "AdGuard", tone: "ok" } : { name: "AdGuard", tone: "bad", word: "isn't answering" }];
}

// A read that failed (`wifi` is null) is its own state: it says so, it is not left out as if no Wi-Fi were set.
export function wifiSection(state, wifi) {
  if (!wifi) return section("Guest Wi-Fi", lampRows([{ title: "Guest Wi-Fi", detail: "The join code couldn't be read. It returns when the hub can read it.", tone: "unknown", word: "Unknown" }]));
  if (!wifi.set) return null;
  return section("Guest Wi-Fi", h("div", { class: "wifi-content" },
    // The code holds the password: only a signed-in household member gets it (the password is null otherwise).
    wifi.password != null
      ? h("img", { src: `/api/wifi/qr.svg?v=${encodeURIComponent(wifi.ssid)}`, alt: `QR code to join ${wifi.ssid}`, class: "wifi-qr", width: 96, height: 96 })
      : null,
    h("div", {}, h("p", { class: "wifi-name" }, wifi.ssid),
      wifi.password != null
        ? h("p", { class: "meta" }, "Scan to join")
        : h("button", { type: "button", class: "ui-btn", onclick: async () => { if (await ensure("household")) load(state); } }, "Sign in to show the join code"))));
}

// The head: the internet's reading as the kit's sentence. Pi Hub passes facts; the words are ApplianceSay's.
function say(reading) {
  const kit = globalThis.ApplianceSay;
  if (!kit) return;  // an old cached shell without say.js: the router left the plain title
  sayHead(kit.compose({ page: "internet", reading }, { now: Date.now(), ago: globalThis.ApplianceNeeds?.ago }), "network");
}

export async function load(state) {
  let nowFailed = false;
  const [now, adguard, wifi] = await Promise.all([
    api("/api/now").catch(() => { nowFailed = true; return null; }),
    api("/api/network/adguard").catch(() => null),
    api("/api/wifi").catch(() => null),
    fillNeedsHere(state.needs, "/network"),
  ]);
  const net = now?.network;
  state.facts = net ? plainInternet(net) : "";
  state.sources = networkSources(net, adguard);
  state.plate.replaceChildren(internetPlate(net));
  // The last standing the hub read is kept, so a read that fails later says it in the past tense instead of going blank.
  const stood = standing(net);
  if (stood) state.last = { status: stood, at: Date.now() };
  say(internetReading(net, adguard, { failed: nowFailed, last: state.last }));
  const up = !!net && net.status !== "unknown";
  state.extras.replaceChildren(...[
    up ? section("From the house to the internet", lampRows([
      hop("Router", "The Orbi", net.orbi_ms),
      hop("AT&T line", "From the router to AT&T", net.att_ms),
      hop("Internet", "Out to the wider internet", net.wan_ms),
      hop("Name lookups", "Turning names into addresses", net.dns_ms),
    ])) : null,
    up ? section("In the house", lampRows([
      hop("Windows PC", "Local AI and Paperless", net.win_ms),
      Number.isFinite(net.printer_ms) ? hop("3D printer", "The X2D", net.printer_ms) : null,
    ])) : null,
    section("Ad blocking", lampRows([adBlocking(adguard)])),
    wifiSection(state, wifi),
  ].filter(Boolean));
}
