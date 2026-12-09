// System › Versions (platform step 3; spec D1, D7): what is live where, read only from the release:<target> records
// each target's deploy writes. Read-only for every target; going back is Pi Hub's alone, and needs the owner.
import { api, askFirst, empty, h, post, toast, when, whoami } from "./core.js";
import { ageLabel } from "./freshness.js";
import { faceplate, faceplateLoading, fillNeedsHere, needsHere, section } from "./page-parts.js";
import { firstFew } from "./section-links.js";
import { phrase } from "./sections.js";
import { SITE } from "./site.js";

export const every = 60;

const REPO = {
  "pi-hub": "azmusgb/pi-hub", localai: "azmusgb/LocalAI", firmware: "azmusgb/bambuhelper-smart-display",
  netmon: "azmusgb/pi-hub", "mac-watch": "azmusgb/LocalAI", "x2d-bridge-mac": "azmusgb/bambuhelper-smart-display",
  "print-lab": "azmusgb/print-lab",
};
const BY = {
  "pi-hub-release": "Pi Hub's release runner", "safe-deploy": "Local AI's Safe Deploy", "ota-hook": "the OTA publish hook",
  "netmon-deploy": "netmon's deploy script", "mac-install": "the Mac installer",
  "lab-pull": "print-lab's lab pull",
};
// Atlas keeps snapshots of these repositories (LocalAI's Architecture page, platform step 10), one per live commit: a
// row links to "Architecture at this commit" there, in the shell (A4 "Atlas"). Other targets' repositories aren't
// snapshotted yet.
const ATLAS = {
  "pi-hub": "pi-hub", localai: "localai", "mac-watch": "localai", "print-lab": "print-lab",
  firmware: "bambuhelper-smart-display",
};
const CHIP = {
  live: ["Live", "ok"], behind: ["Behind", ""], ahead: ["Ahead", ""], unknown: ["", ""], drifted: ["Drifted", "warn"],
};

const short = (c) => (c || "").slice(0, 7);
// when() starts with "Today" or "Yesterday"; mid-sentence those read lower case.
const inLine = (ts) => when(ts).replace(/^(Today|Yesterday)\b/, (w) => w.toLowerCase());

// One view row per release record, in the order the hub lists them. Pure, so it is tested without a page.
export function versionRows(records = [], now = Date.now() / 1000) {
  return (records || []).filter((r) => r?.id?.startsWith("release:")).map((r) => {
    const d = r.detail || {};
    const last = d.last || {};
    const target = d.target || r.id.slice("release:".length);
    let [chip, tone] = CHIP[r.state] || [r.state, ""];
    // Never reported a commit: the kit's "Not reported" (a hollow unknown), not "Unknown", which is a failed comparison.
    if (r.state === "unknown" && !d.commit) {
      return { id: r.id, target, label: d.label || target, chip: phrase("unknown_release"), tone: "unknown", unknown: true,
        line: "Not publishing yet", note: "" };
    }
    // A commit whose standing against GitHub main isn't known (detail.main) is Unknown, never Live.
    if (r.state === "unknown") [chip, tone] = ["Unknown", "unknown"];
    // A failed or rolled-back last deploy says so in amber; drift, the record's own first word, outranks it.
    if ((last.result === "failed" || last.result === "rolled-back") && r.state !== "drifted") [chip, tone] = ["Deploy failed", "warn"];
    const standing = r.state === "unknown" && d.main?.state === "unknown" && last.result === "deployed";
    const href = d.commit && REPO[target] ? `https://github.com/${REPO[target]}/commit/${d.commit}` : "";
    const atlas = d.commit && ATLAS[target] && /^[0-9a-f]{40}$/.test(d.commit)
      ? `/assistant?to=${encodeURIComponent(`architecture?repo=${ATLAS[target]}&commit=${d.commit}`)}` : "";
    const parts = [d.deployed_at ? `deployed ${inLine(d.deployed_at)}` : "", BY[d.mechanism] ? `by ${BY[d.mechanism]}` : ""];
    const quiet = r.state === "live" && last.result === "deployed";
    return {
      id: r.id, target, label: d.label || target, chip, tone, unknown: false,
      commit: short(d.commit), href, atlas, dirty: !!d.dirty, line: parts.filter(Boolean).join(" "),
      // A48 (one repo): the monorepo commit the running deploy-branch commit was replayed from; "" before the cutover,
      // "unread" when the runner couldn't read the commit message (unknown, so never a commit beside it).
      monorepo: d.monorepo_commit_unread === true ? "unread"
        : /^[0-9a-f]{40}$/.test(d.monorepo_commit || "") ? short(d.monorepo_commit) : "",
      // Anything other than a clean, live deploy says what happened, in the record's own words. Unknown against GitHub
      // main says why first, then the hub's last good check of it.
      note: quiet ? "" : standing ? [reasonOf(r.headline), lastCheck(d, now)].filter(Boolean).join(". ")
        : [r.state === "behind" ? withoutSha(r.headline) : r.headline, last.result !== "deployed" ? r.cause : ""].filter(Boolean).join(". "),
    };
  });
}

// A headline without the running commit the row's line already shows: "aaaaaaa is running; 3 commits behind …" is
// "3 commits behind …", and A21's "aaaaaaa is live; bbbbbbb is not deployed" is "bbbbbbb is not deployed".
const withoutSha = (headline) => String(headline || "").replace(/^[0-9a-f]{7,40} is (running|live); /, "");

// The record's reason, without that commit: "aaaaaaa is running; whether it is GitHub main's latest isn't known:
// couldn't fetch GitHub main" is "Couldn't fetch GitHub main".
function reasonOf(headline) {
  const said = withoutSha(headline);
  const why = said.match(/isn't known: (.+)$/)?.[1] || said;
  return why ? why[0].toUpperCase() + why.slice(1) : "";
}

// The hub's last good check of GitHub main (upstream_*, never an unknown main's own numbers), shown as stale with its
// age. upstream_behind is about the running commit; with none for it, only GitHub main's commit is said.
function lastCheck(d, now) {
  if (!d.upstream_sha || !Number.isFinite(d.upstream_checked_at)) return "";
  const n = d.upstream_behind, sha = short(d.upstream_sha);
  const where = n === 0 ? `at GitHub main ${sha}` : Number.isInteger(n) && n > 0
    ? `${n} commit${n === 1 ? "" : "s"} behind GitHub main ${sha}` : `GitHub main was ${sha}`;
  return `Last checked ${ageLabel(now - d.upstream_checked_at)}: ${where}.`;
}

// Pi Hub's own history (the release runner's log), with "Go back to this" for a retained live version.
// A version by its change (A7 P5, decision 4). The release script records "PR title #N"; versions recorded before it
// did still say "Merge pull request #N from owner/branch", so those are named from the branch: never the merge line.
export function versionName(x) {
  const subject = String(x?.subject || "").trim();
  const m = subject.match(/^Merge pull request #(\d+) from [^/\s]+\/(\S+)/);
  if (m) {
    const words = m[2].replace(/^(feat|fix|docs|chore|refactor|test)[/-]/i, "").replace(/[/_-]+/g, " ").trim();
    return `${words ? words[0].toUpperCase() + words.slice(1) : "Change"} #${m[1]}`;
  }
  return subject.replace(/\s*\((#\d+)\)$/, " $1") || x?.sha || "A version";
}

export function historyRows(releases) {
  const STATUS = { live: ["Live", "ok"], failed: ["Didn't pass", "bad"], "rolled-back": ["Went back", "warn"] };
  return (releases?.log || []).map((x) => {
    const [label, tone] = STATUS[x.status] || [x.status, "warn"];
    return { ...x, label, tone, running: x.sha === releases.current,
      canGoBack: x.status === "live" && x.sha !== releases.current && (releases.on_pi || []).includes(x.sha) };
  });
}

// A lamp-right row (A7 P3): the part and its commit on the left; its state on the right. Behind and Ahead are plain
// words, with no lamp colour: neither is wrong by itself.
const chipEl = (word, tone) => (word ? h("span", { class: tone ? `ui-chip ui-chip--${tone}` : "ui-chip" }, word) : null);

function rowEl(v) {
  return h("li", { class: "ui-row ui-row--lamp", dataset: { target: v.target } },
    h("div", {},
      h("span", { class: "ui-row__title" }, v.label),
      h("span", { class: "ui-row__detail" }, v.unknown ? v.line
        : [v.href ? h("a", { href: v.href, target: "_blank", rel: "noopener" }, h("code", {}, v.commit)) : h("code", {}, v.commit || "—"),
          v.dirty ? " + local changes" : "", v.monorepo === "unread" ? " (source commit unknown)"
            : v.monorepo ? [" (monorepo ", h("code", {}, v.monorepo), ")"] : "",
          v.line ? ` ${v.line}` : "",
          v.atlas ? [" · ", h("a", { href: v.atlas, "data-link": true }, "Architecture at this commit")] : ""]),
      v.note ? h("span", { class: "ui-row__detail version-note" }, v.note) : null),
    chipEl(v.chip, v.tone));
}

// The faceplate (A7 P1): how many parts run what they last reported, from the same rows. Records that can't be read are
// unknown, never "all live".
export function versionsPlate(rows) {
  if (!rows) {
    return faceplate({ name: "Versions", lamp: ["unknown", "Not answering"], readout: "—",
      caption: "Couldn't read the release records just now." });
  }
  const known = rows.filter((v) => !v.unknown);
  if (!known.length) {
    return faceplate({ name: "Versions", lamp: ["unknown", "No reports yet"], readout: "—",
      caption: "Each part's own deploy reports here when it finishes. None has reported yet." });
  }
  const live = known.filter((v) => v.chip === "Live").length;
  const look = known.filter((v) => v.tone === "warn" || v.tone === "bad").length;
  // Never "No problems" while a counted part's standing isn't known: the lamp is unknown and says how many.
  const unsure = known.filter((v) => v.tone === "unknown").length;
  return faceplate({
    name: "Versions",
    lamp: look ? ["warn", `${look} need${look === 1 ? "s" : ""} a look`] : unsure ? ["unknown", `${unsure} not known`] : ["ok", "No problems"],
    readout: `${live} of ${known.length}`, unit: "live", size: "md",
    caption: "Each part's own deploy reports here when it finishes. A failed deploy, or a part running something other than its report, also shows in Needs you.",
  });
}

export function mount(state) {
  state.plate = h("div", {}, faceplateLoading("Versions"));
  state.needs = needsHere();
  state.list = h("div");
  state.notice = h("p", { class: "ui-notice ui-notice--warn", role: "status", hidden: true });
  state.history = h("div");
  state.root.append(state.notice, state.plate, state.needs,
    section("What is live where", state.list),
    section("Pi Hub versions", state.history),
    missionsCard());
}

// The card that opens Missions (A35 M1b decision 14; the page list's `card:versions` reach): one linked row, named and
// described by the page list.
function missionsCard() {
  const page = SITE.page("missions");
  if (!page) return null;
  return section(page.label, h("ul", { class: "ui-rows ui-rows--grid" }, h("li", {},
    h("a", { class: "ui-row", href: page.path, "data-link": true },
      h("span", { class: "ui-row__name" }, h("span", { class: "ui-row__title" }, page.label)),
      h("span", { class: "ui-row__detail" }, page.purpose)))), { cls: "missions-card" });
}

// Asks inline under its button (A7 P7), naming the version by its change (decision 4).
async function goBack(state, x, trigger) {
  if (!(await askFirst(trigger, `The hub goes back to “${versionName(x)}” and restarts. Pages reload in about a minute.`, { confirm: "Go back" }))) return;
  try {
    const r = await post("/api/settings/rollback", { to: x.sha });
    toast(r.message);
  } catch (e) {
    toast(e.message || "Couldn't go back.");
  }
  state.force = true;
  load(state);
}

async function loadHistory(state) {
  const me = await whoami().catch(() => null);
  if (me?.role !== "owner") {
    state.history.replaceChildren(h("p", { class: "ui-section__note" }, "Sign in as the owner in Settings to see Pi Hub's earlier versions and go back to one."));
    return;
  }
  const d = await api("/api/settings").catch(() => null);
  if (!d?.releases) {
    state.history.replaceChildren(h("p", { class: "ui-section__note" }, "Couldn't read Pi Hub's versions just now."));
    return;
  }
  const rows = historyRows(d.releases);
  state.history.replaceChildren(
    h("p", { class: "ui-section__note" }, "New versions run the hub's tests on the Pi and go live only if every page and API answers. If one fails its checks, the hub goes back to the version before by itself."),
    ...(rows.length ? firstFew(rows.map((x) => h("li", { class: "ui-row ui-row--lamp" },
      h("div", {}, h("span", { class: "ui-row__title" }, versionName(x)), h("span", { class: "ui-row__detail" }, `${x.message} ${when(x.ts)}`)),
      chipEl(x.running ? "Running" : x.label, x.running ? "ok" : x.tone === "ok" ? "" : x.tone),
      x.canGoBack ? h("button", { class: "ui-btn", onclick: (e) => goBack(state, x, e.currentTarget) }, "Go back to this") : null)), { n: 3, noun: "versions" })
      : [empty("No versions recorded yet.")]));
}

export async function load(state) {
  const [recs] = await Promise.all([api("/api/records").catch(() => null), fillNeedsHere(state.needs, "/versions")]);
  const rows = recs ? versionRows(recs.records) : null;
  if (rows) state.rows = rows;
  state.sources = [rows ? { name: "Release records", tone: "ok" } : { name: "Release records", tone: "bad", word: "aren't answering" }];
  state.notice.hidden = !!rows || !state.rows;
  state.notice.textContent = rows ? "" : state.rows ? "Couldn't read the release records. This is the last list." : "";
  state.plate.replaceChildren(versionsPlate(rows));
  if (state.rows?.length) state.list.replaceChildren(h("ul", { class: "ui-rows" }, state.rows.map(rowEl)));
  else state.list.replaceChildren(h("p", { class: "meta" }, rows ? "No release records yet." : "Couldn't read the release records just now."));
  await loadHistory(state);
}
