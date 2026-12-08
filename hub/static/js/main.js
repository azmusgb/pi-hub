import { mountFreshness, refreshFreshness, renderFreshness } from "./freshness.js";
// The hub's router: one shell, a page module per address, each refreshing itself while it's open.
import { mountNav, setCurrentArea, updateNavigation } from "./navigation.js";
import { api, ensure, h, loadOnce, toast } from "./core.js";
import { holdMark } from "./hold-place.js";
import * as nowPage from "./now.js";
import { initCommandPalette } from "./command-palette.js";
import * as moviesPage from "./movies.js";
import * as workshopPage from "./workshop.js";
import * as labPage from "./lab.js";
import * as printPage from "./print.js";
import * as quickPage from "./quick.js";
import * as listsPage from "./lists.js";
import * as healthPage from "./health.js";
import * as backupsPage from "./backups.js";
import * as alertsPage from "./alerts.js";
import * as settingsPage from "./settings.js";
import * as scanPage from "./scan.js";
import * as rulesPage from "./rules.js";
import * as drivesPage from "./drives.js";
import * as weatherPage from "./weather.js";
import * as documentsPage from "./documents.js";
import * as networkPage from "./network.js";
import * as devicesPage from "./devices.js";
import * as mapPage from "./map.js";
import * as versionsPage from "./versions.js";
import * as missionsPage from "./missions.js";
import * as missionPage from "./mission.js";
import * as assistantPage from "./assistant.js";
import { modelsPage, PURPOSES as READ_PURPOSES, statusPage, TITLES as READ_TITLES } from "./assistant-pages.js";
import * as taskPage from "./assistant-run.js";
import { pageStrip, revealCurrent } from "./system-strip.js";
import { setTheme } from "./theme-switch.js";
import { pageHead } from "./page-parts.js";
import { renderSources } from "./sources.js";
import { assistantHref, assistantButton, TOOLS } from "./sections.js";
import { SITE, sectionFor } from "./site.js";
import { watchShell } from "./shell-update.js";

// The Assistant opens /assistant in the shell (A4) with the open page and its key facts (set as the person reaches for
// it, so they are the ones on screen). Its one persistent entry is the head's button; a page may carry a contextual
// "Ask" link (Home's), marked data-ask-assistant. On /assistant itself they carry no facts: they return to the frame.
const ASK = ".top-assistant, [data-ask-assistant]";
const fillAsk = (e) => {
  const a = e.target.closest?.(ASK);
  if (!a || !current || a.hasAttribute("aria-disabled")) return;
  a.href = current.key === "assistant" ? "/assistant" : assistantHref(location.hostname, current.title, current.state.facts);
};
for (const ev of ["pointerdown", "focusin", "click"]) document.addEventListener(ev, fillAsk, true);
document.addEventListener("click", (e) => { if (e.target.closest?.(ASK)?.hasAttribute("aria-disabled")) e.preventDefault(); }, true);
// `pc_off` or `assistant_down` while the PC is off or Local AI is down; checked now, every minute, and when the page
// comes back into view (a phone wakes with an hour-old answer otherwise). The last answer is applied again to a link a
// page draws after it.
let assistantNow = assistantButton();
function applyAssistant() {
  const { label, disabled } = assistantNow;
  for (const a of document.querySelectorAll(ASK)) {
    const name = a.dataset.askLabel || "Assistant";
    a.querySelector("span").textContent = disabled ? label : name;
    a.setAttribute("aria-label", disabled ? label : name);
    // Without an href a link drops out of the tab order and screen readers stop reading it: keep both while it's off.
    if (disabled) { a.setAttribute("aria-disabled", "true"); a.removeAttribute("href"); a.setAttribute("role", "link"); a.tabIndex = 0; }
    else if (a.hasAttribute("aria-disabled")) { a.removeAttribute("aria-disabled"); a.removeAttribute("role"); a.removeAttribute("tabindex"); a.href = "/assistant"; }
  }
}
async function checkAssistant() {
  const r = await api("/api/assistant").catch(() => null);
  assistantNow = assistantButton(r?.state, r?.pc);
  applyAssistant();
}
checkAssistant();
setInterval(checkAssistant, 60_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkAssistant(); });

// Every page the shell draws: its address, the key its styles and freshness line go by, and its module. The address
// and the name are the page list's (site.js); a test keeps this table and the list's Pi Hub pages equal. /assistant is
// the Assistant's door: its row in the list is drawn with the Assistant's frame (step 14), so it is named here.
const ROUTES = {
  "/": ["now", nowPage],
  "/wall": ["now", nowPage],
  "/workshop": ["workshop", workshopPage],
  "/lab": ["workshop", labPage],
  "/quick": ["workshop", quickPage],
  "/media": ["movies", moviesPage],
  "/documents": ["documents", documentsPage],
  "/scan": ["scan", scanPage],
  "/print": ["print", printPage],
  "/lists": ["lists", listsPage],
  "/drives": ["drives", drivesPage],
  "/devices": ["devices", devicesPage],
  "/network": ["network", networkPage],
  "/weather": ["weather", weatherPage],
  "/system": ["health", healthPage],
  "/backups": ["backups", backupsPage],
  "/versions": ["versions", versionsPage],
  "/missions": ["missions", missionsPage],
  "/missions/<initiative>": ["mission", missionPage],
  "/alerts": ["alerts", alertsPage],
  "/rules": ["rules", rulesPage],
  "/settings": ["settings", settingsPage],
  "/map": ["map", mapPage],
  "/assistant": ["assistant", assistantPage],
};
const ASSISTANT = TOOLS.find((t) => t.id === "assistant");
const PAGES = Object.fromEntries(Object.entries(ROUTES).map(([path, [key, mod]]) =>
  [path, { key, mod, title: path === "/assistant" ? ASSISTANT.name : SITE.pageAt(path).label }]));
// The Assistant pages Pi Hub draws itself (A34 P1a, P2n). The kit's page list still names them as the Assistant's, so they
// are named here, with the list's own labels; a task is /assistant/run/<id>, one page for every id.
PAGES["/assistant/status"] = { key: "assistant-status", mod: statusPage, title: READ_TITLES.status, purpose: READ_PURPOSES.status };
PAGES["/assistant/models"] = { key: "assistant-models", mod: modelsPage, title: READ_TITLES.models, purpose: READ_PURPOSES.models };
const TASK_PAGE = { key: "assistant-run", mod: taskPage, title: taskPage.TITLE, purpose: taskPage.PURPOSE };
// A mission is /missions/<initiative>, one page for every id as the hub takes it (the kit's `<value>` address, matched as a
// pattern: the literal row in ROUTES is the page's own, never an address).
const MISSION = "/missions/<initiative>";
const MISSION_PAGE = { ...PAGES[MISSION], purpose: SITE.pageAt(MISSION).purpose };
const pageFor = (path) => PAGES[path === MISSION ? "" : path] || (/^\/assistant\/run\/[^/]+$/.test(path) ? TASK_PAGE
  : /^\/missions\/[a-z0-9][a-z0-9-]{1,39}$/.test(path) ? MISSION_PAGE : null);

// In-app navigation to an address the hub doesn't have (the server answers a typed or bookmarked one with a 404 page).
const NOT_FOUND = { key: "not-found", title: "Page not found", mod: {
  mount(state) {
    state.root.append(h("section", { class: "not-found" },
      h("p", {}, "There’s no page at this address on Pi Hub."),
      h("p", { class: "not-found-actions" },
        h("a", { class: "ui-btn ui-btn--primary", href: "/", "data-link": true }, "Open Home"),
        h("a", { class: "ui-btn", href: "/system", "data-link": true }, "System"))));
  },
  async load() {},
} };

// The one line under the title: the page's purpose in the list; the Assistant's is its line in the tool list.
const purposeOf = (path) => (path === "/assistant" ? ASSISTANT.purpose : SITE.headingFor(path)?.purpose || "");

const updateSubtitle = () => {
  const el = document.getElementById("page-subtitle");
  if (el) {
    const path = location.pathname;
    // A page that says its reading has no purpose line (A37 R1); the router's pageHead() decides that.
    el.textContent = document.getElementById("page-title")?.classList.contains("ui-say") ? "" : purposeOf(path);
  }
};
document.addEventListener("DOMContentLoaded", updateSubtitle);
// Hook into pushState/popstate for SPA navigation
window.addEventListener("popstate", updateSubtitle);

const view = document.getElementById("view");
function isWall(path = location.pathname, search = location.search) {
  return path === "/wall" || new URLSearchParams(search).has("wall");
}
let current = null;
let timer = null;

if (isWall()) {
  document.documentElement.dataset.wall = "1";
  document.body.classList.add("wall");
}

// Theme: each device picks Auto (follow the device), Light or Dark. The wall display goes light by day, dark by night.
const THEMES = ["auto", "light", "dark"];
const LABEL = { auto: "Auto", light: "Light", dark: "Dark" };
const dark = window.matchMedia("(prefers-color-scheme: dark)");
let sun = null;  // [sunrise, sunset] in minutes after midnight, from the weather
function pref() { try { return localStorage.getItem("hub-theme") || "auto"; } catch { return "auto"; } }
function minutes(label) {
  const m = /^(\d+)(?::(\d+))?\s*(AM|PM)$/i.exec(label || "");
  if (!m) return null;
  return ((Number(m[1]) % 12) + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] || 0);
}
function fetchSun() {
  fetch("/api/outside").then((r) => r.json()).then((o) => {
    const d = o.weather?.days?.[0];
    const rise = minutes(d?.sunrise), set = minutes(d?.sunset);
    if (rise != null && set != null) sun = [rise, set];
    applyTheme();
  }).catch(() => {});
}
export function applyTheme() {
  let theme = pref();
  if (isWall()) {
    const now = new Date(), t = now.getHours() * 60 + now.getMinutes();
    const [rise, set] = sun || [7 * 60, 19 * 60];
    theme = t >= rise && t < set ? "light" : "dark";
  } else if (theme === "auto") {
    theme = dark.matches ? "dark" : "light";
  }
  setTheme(document.documentElement, theme);
  document.querySelector('meta[name="theme-color"]').content = theme === "light" ? "#f2f3f1" : "#1a1d1c";
  const b = document.getElementById("theme-btn");
  if (b) b.textContent = `Theme: ${LABEL[pref()]}`;
}
dark.addEventListener?.("change", applyTheme);
document.getElementById("theme-btn")?.addEventListener("click", () => {
  const next = THEMES[(THEMES.indexOf(pref()) + 1) % THEMES.length];
  try { localStorage.setItem("hub-theme", next); } catch {}
  applyTheme();
});
if (isWall()) {
  fetchSun();
}
setInterval(applyTheme, 60000);
applyTheme();

function tick() {
  if (current) renderFreshness(current);
  renderSources(document.getElementById("page-sources"), current?.state.sources);
  const d = new Date();
  const c = document.getElementById("clock");
  c.textContent = d.toLocaleString([], { weekday: "long", hour: "numeric", minute: "2-digit" });
  c.dateTime = d.toISOString();
  const updated = document.getElementById("updated");
  if (current?.signInRequired) updated.textContent = current.lastOk ? "Sign in to refresh · showing earlier information" : `Sign in to check ${current.title}`;
  else if (current?.error) updated.textContent = current.lastOk ? "Couldn’t refresh · showing earlier information" : "Page unavailable · retrying automatically";
  else if (current?.lastOk) {
    const s = Math.round((Date.now() - current.lastOk) / 1000);
    updated.textContent = s < 30 ? "Page checked just now" : `Page checked ${Math.max(1, Math.round(s / 60))} min ago`;
  } else updated.textContent = "Checking this page…";
}

// Short enough that a hung request can't leave a page on "Loading…" for good (refresh() won't start again while a
// load is still running). A page with a known slow source sets its own `loadDeadline` (Storage).
const LOAD_DEADLINE_MS = 45_000;

// The notice sits above the page: showing or clearing it must not move what is on screen (A41 D3). The mark is what the
// reader is on: the focused control when it is inside the page (text between the page's top and that control can change
// height in the same layout, such as a note that wraps), else the page's own top. Whatever the change moved the mark by, the
// scroll moves by too, and the browser's own anchoring (which would add its own move) is held off for the one layout.
// markPage takes the mark; a refresh takes it before the page redraws (load() redraws, and lines above the control can go
// when a good read follows a failed one), and holdScroll uses it only while the reader hasn't touched or keyed since.
const tops = (el) => el.getBoundingClientRect().top;
function markPage(page) {
  const pageRoot = page.state.root;
  const active = document.activeElement;
  const control = active && active !== pageRoot && pageRoot.contains(active) ? active : null;
  return { control, page: tops(pageRoot), controlTop: control ? tops(control) : 0, y: window.scrollY, id: control ? focusId(pageRoot, control) : null };
}

// What a control is, so a redraw that replaced it can find its new copy: the same tag with the same words (or, when the
// words changed, the same first class), and the same place among those.
const wordsOf = (el) => (el.getAttribute("aria-label") || el.textContent || el.value || "").trim().slice(0, 60);
const sameKind = (el, id) => el.tagName === id.tag && (wordsOf(el) === id.words || (id.cls && el.classList.contains(id.cls)));
function focusId(root, el) {
  const id = { tag: el.tagName, words: wordsOf(el), cls: el.classList[0] || "", nth: 0 };
  id.nth = [...root.querySelectorAll(el.tagName)].filter((c) => sameKind(c, { ...id, cls: "" })).indexOf(el);
  if (id.nth < 0) id.nth = 0;
  return id;
}
function refocus(root, id) {
  const exact = [...root.querySelectorAll(id.tag)].filter((c) => sameKind(c, { ...id, cls: "" }));
  const likely = exact.length ? exact : [...root.querySelectorAll(id.tag)].filter((c) => sameKind(c, id));
  return likely[Math.min(id.nth, likely.length - 1)] || null;
}

// The earlier mark stands only while the reader hasn't scrolled, touched or keyed since it was taken.
function holdScroll(page, change, taken = null) {
  holdMark(page.state.root, taken && !taken.userMoved() ? taken : markPage(page), change);
}

async function refresh() {
  const page = current;
  if (!page?.mod.load) return;
  // A refresh asked for while a load is running is not lost: one more runs when that load ends (below). A slow load
  // used to swallow the timer's tick, and the page's next read was two intervals away.
  if (page.loading) { page.again = true; return; }
  page.loading = true;
  page.again = false;
  page.state.root.setAttribute("aria-busy", "true");
  const mark = markPage(page);
  let userMoved = false;
  const moveEvents = ["wheel", "touchmove", "keydown", "pointerdown"];
  const note = () => { userMoved = true; };
  // A scroll with no wheel, touch or key event first (a scrollbar drag, find-in-page, an anchor jump, a screen reader) is the
  // reader's move too. Only scrolls before the answer count: a redraw's own clamping lands after the listener is gone.
  const scrolled = () => { if (Math.abs(window.scrollY - mark.y) > 0.5) userMoved = true; };
  for (const t of moveEvents) window.addEventListener(t, note, { passive: true, capture: true });
  window.addEventListener("scroll", scrolled, { passive: true });
  mark.userMoved = () => userMoved;
  const retry = page.notice.querySelector("button");
  if (retry) { retry.disabled = true; retry.textContent = "Checking…"; }
  try {
    const { skipped } = await loadOnce(page, () => page.mod.load(page.state), page.mod.loadDeadline || LOAD_DEADLINE_MS);
    if (page !== current || skipped) return;
    page.lastOk = Date.now();
    page.error = false;
    page.signInRequired = false;
    // A page that redrew its controls leaves focus on nothing: put it back on the new copy of what the reader had, unless
    // they have moved on since (a key, a touch, a scroll) or focus went somewhere on purpose.
    const lost = mark.control && !mark.control.isConnected && (!document.activeElement || document.activeElement === document.body);
    if (lost && !userMoved && mark.id) refocus(page.state.root, mark.id)?.focus({ preventScroll: true });
    holdScroll(page, () => { page.notice.hidden = true; page.state.root.classList.remove("offline"); }, mark);
  } catch (e) {
    if (page !== current) return;
    console.error("Unable to refresh page", e);
    page.error = true;
    const wasSignedOut = page.signInRequired;
    page.signInRequired = e?.status === 401;
    page.state.facts = "";  // never hand the Assistant facts the page couldn't confirm
    holdScroll(page, () => {
      page.state.root.classList.add("offline");
      const labSignIn = page.mod === labPage && labPage.signInOffer(page.state, e);
      if (!labSignIn || !wasSignedOut) page.mod.failed?.(page.state, e);
      if (labSignIn) { page.notice.hidden = true; return; }
      page.notice.hidden = false;
      if (page.signInRequired) {
        // A background check must not replace the link while someone is using it.
        if (!wasSignedOut) page.notice.replaceChildren(
          h("h2", {}, `Sign in to use ${page.title}`),
          h("p", {}, page.lastOk ? "Earlier information is still shown. Sign in as the owner to refresh it." : page.mod === quickPage ? "Quick Print needs the owner’s sign-in to show jobs." : "Sign in as the owner to view this page."),
          h("a", { href: "/settings#group-people", class: "ui-btn ui-btn--primary", "data-link": true }, "Open Settings to sign in"));
        return;
      }
      page.notice.replaceChildren(
        h("h2", {}, page.lastOk ? "This page couldn’t refresh" : `Couldn’t load ${page.title.toLowerCase()}`),
        h("p", {}, page.lastOk ? "Earlier information is still shown. We’ll keep trying." : "The hub or one of its services didn’t answer. Check your home network or Tailscale connection, then retry."),
        h("button", { class: "ghost", type: "button", onclick: () => refresh() }, "Retry now"));
    }, mark);
  } finally {
    for (const t of moveEvents) window.removeEventListener(t, note, { capture: true });
    window.removeEventListener("scroll", scrolled);
    page.loading = false;
    page.state.root.setAttribute("aria-busy", "false");
    if (page === current) { tick(); refreshFreshness(page); }
    if (page === current && page.again) refresh();
  }
}

async function show(path, { focus = false } = {}) {
  const moved = SITE.redirectFor(path);
  if (moved) { history.replaceState({}, "", moved + location.search); path = moved; }
  const page = pageFor(path) || NOT_FOUND;  // the server answers unknown paths itself; this is in-app navigation
  const section = sectionFor(path);
  const wallMode = path === "/wall" || new URLSearchParams(location.search).has("wall");
  if (wallMode) {
    document.documentElement.dataset.wall = "1";
    document.body.classList.add("wall");
    if (!sun) fetchSun();
  } else {
    delete document.documentElement.dataset.wall;
    document.body.classList.remove("wall");
  }
  applyTheme();
  shownPath = location.pathname + location.search;
  clearInterval(timer);
  current?.mod.leave?.(current.state);
  view.replaceChildren();
  const root = document.createElement("div");
  root.className = `page page-${page.key}`;
  const notice = h("section", { class: "page-notice", role: "status" }, h("p", {}, `Loading ${page.title.toLowerCase()}…`));
  view.append(notice, root);
  const context = new URLSearchParams(location.search);
  const state = { root, context };
  // Every area's pages carry their strip instead of a breadcrumb: the strip already says where you are. Only a page
  // with no strip that was opened from Home (the Assistant) gets the way back.
  const strip = pageStrip(path);
  if (strip) {
    if (strip.classList.contains("system-strip")) {
      view.prepend(h("p", { class: "system-scroll-hint" }, "Scroll for more System pages."));
    }
    view.prepend(strip);
    revealCurrent(strip);
  }
  const parents = !strip && context.get("from") === "home" && page.key !== "now" ? [["/", "Home"]] : [];
  if (parents.length) view.prepend(h("nav", { class: "page-trail", "aria-label": "Breadcrumb" },
    ...parents.map(([href, label]) => h("a", { href, "data-link": true }, label)),
    h("span", { "aria-hidden": "true" }, " / "), h("span", { "aria-current": "page" }, page.title)));
  current = { ...page, state, notice, lastOk: 0 };
  const shown = current;
  tick();
  // Every page is headed by its own name (A22 2.3); the area is shown by position, and the browser tab reads "Page · Area".
  const { heading, title } = SITE.headingFor(path) || { heading: page.title, title: page.title };
  document.title = `${wallMode ? "Wall display" : title} · Pi Hub`;
  // The head: the plain title and purpose, or, on a page that says its reading, the sentence (A37 R1). The wall keeps
  // its own head. `page.purpose`: the Assistant pages Pi Hub draws, which the list doesn't name as Pi Hub's yet.
  pageHead(document.getElementById("page-title"), document.getElementById("page-subtitle"),
    { label: heading, purpose: page.purpose || purposeOf(path), says: page.mod.says === true && !wallMode, key: page.key, main: view });
  setCurrentArea(section);  // "" on an unknown address and "assistant" on the Assistant's pages: no area is marked
  for (const a of document.querySelectorAll(".top-assistant")) {
    if (section === "assistant") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  page.mod.mount(state);
  applyAssistant();
  current.freshness = mountFreshness(page.key);
  if (current.freshness) view.append(current.freshness);
  await refresh();
  if (shown !== current) return;
  timer = setInterval(refresh, (page.mod.every || 15) * 1000);
  if (focus) view.focus({ preventScroll: true });
}

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a || e.defaultPrevented || !a.hasAttribute("href") || e.metaKey || e.ctrlKey || e.shiftKey || a.target === "_blank") return;
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  if (url.pathname === location.pathname && url.search === location.search && url.hash) {
    history.pushState({}, "", url.pathname + url.search + url.hash);
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
    return;
  }
  const query = new URLSearchParams(url.search);
  const destination = url.pathname + (query.size ? `?${query}` : "") + url.hash;
  // On /assistant, a link to /assistant goes to the open frame (a hand-off by message, which keeps what is typed in it)
  // or replaces the page in place: Back still leaves the Assistant in one step (A4 requirement 7).
  const handOff = url.pathname === "/assistant" && location.pathname === "/assistant";
  if (handOff && current?.mod.retarget?.(current.state, url)) return;
  // A deploy has taken over since this page loaded (shell-update.js): load the new version with this step.
  if (shell.stale()) { location.assign(destination); return; }
  if (handOff) {
    history.replaceState({}, "", destination);
    show(url.pathname, { focus: true });
    return;
  }
  if (destination !== location.pathname + location.search + location.hash) history.pushState({}, "", destination);
  show(url.pathname, { focus: true });
  window.scrollTo({ top: 0 });
});

// Jumping to a section (#group-…) is also a history step; only a new page address re-renders.
let shownPath = location.pathname + location.search;
window.addEventListener("popstate", () => {
  if (location.pathname + location.search === shownPath) return;
  if (shell.stale()) location.reload(); else show(location.pathname);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) { refresh(); stayAwake(); } });

async function stayAwake() {
  try { if (isWall() && "wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch {}
}

// The front gate (hub/gate.py) sends a signed-out visit to any tool here with ?signin=owner&next=…: sign in, then go
// back to that tool. Only https addresses on the house's names are followed, as on the server.
export function safeNext(url) {
  try {
    const u = new URL(url);
    const ours = u.hostname.endsWith(".rahe-home.duckdns.org");
    return u.protocol === "https:" && ours && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

async function gateSignIn() {
  const q = new URLSearchParams(location.search);
  if (q.get("signin") !== "owner") return;
  const next = safeNext(q.get("next") || "");
  const hash = location.hash;  // the gate's redirect carried the tool's #fragment; replaceState would drop it
  history.replaceState({}, "", location.pathname);
  if (!(await ensure("owner")) || !next) return;
  // Already signed in here, but the tool sent us back: the tool's gate cookie is missing or stale. Ask for a fresh hand-off once; if the
  // tool still sends us back within a minute, say so instead of bouncing.
  let tries = [];
  try { tries = JSON.parse(sessionStorage.getItem("gateTries") || "[]").filter((t) => Date.now() - t < 60000); } catch { /* private mode */ }
  if (tries.length >= 2) { toast("This browser isn't keeping the sign-in for the other tools. Check that it allows cookies for this site.", "bad"); return; }
  try { sessionStorage.setItem("gateTries", JSON.stringify([...tries, Date.now()])); } catch { /* private mode */ }
  const r = await fetch("/api/gate/renew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ next }) }).catch(() => null);
  const to = r && r.ok ? safeNext((await r.json().catch(() => ({}))).next) : null;
  if (to) location.replace(new URL(to).hash ? to : to + hash);
  else toast(`Couldn't sign in to the other tools. Open https://${location.host} and try again.`, "bad");
}

const shell = "serviceWorker" in navigator
  ? watchShell(navigator.serviceWorker, navigator.serviceWorker.register("/sw.js").catch(() => null))
  : { stale: () => false };
tick();
setInterval(tick, 15000);
mountNav(document.querySelector(".ui-shell"));
show(location.pathname);
updateNavigation();
setInterval(updateNavigation, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) updateNavigation(); });
stayAwake();
gateSignIn();
initCommandPalette();


