// Shared by test_missions_page.mjs and test_missions_tabs.mjs (A35 M1b step H7): the hub's bodies as hub/missions/views.py
// shapes them, a fake hub, and a mounted page in a fake DOM. Split from one 815-line test file; nothing here is a test.

import { readFileSync } from 'node:fs';
import { install, text } from './fake_dom.mjs';
import './kit.mjs';
import { SITE, sectionFor } from '../../hub/static/js/site.js';
import { hhmm, shownNow, stamp } from '../../hub/static/js/mission-parts.js';


process.env.TZ = 'UTC';  // the pages write HH:MM in the browser's zone

export const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
export const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
export const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, '+00:00');
export const day = new Date();
export const NOW = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 9, 41);  // today, so a time is HH:MM, as in use
export const MANIFEST = { repo: 'azmusgb/pi-hub', path: 'docs/missions/a34.json', commit: '4ef3c14aaaaaaaa' };
export const IMPORTED = { trust: 'imported', source: 'importer', from: 'azmusgb/pi-hub@4ef3c14' };
export const FROM = 'azmusgb/pi-hub@4ef3c14';

// ---- the hub's bodies ----

export const rev = (n, status, extra = {}) => ({ n, status, at: iso(NOW - 3_600_000), summary: 'Imported plan', proposer: 'importer', requires_approval: false, provenance: IMPORTED, ...extra });
export const exec = (over = {}) => ({ id: 'x1', source: 'claude', level: 'hook', title: 'pi-hub fix/release-test-timing', tasks: [], model: 'Opus 5.5', branch: 'fix/release-test-timing', workstream: null,
  started_at: iso(NOW - 600_000), tool: null, shown: 'Working', state: 'working', live: true, since: iso(NOW - 20_000), provenance: { trust: 'reported', source: 'claude', at: iso(NOW - 20_000) }, ...over });
export const event = (seq, over = {}) => ({ seq, at: iso(NOW - seq * 1000), received_at: iso(NOW - seq * 1000), source: 'claude', type: 'task.started', entity: 't1', late: false, text: `Event ${seq}`, ...over });
export const overview = (over = {}) => ({ version: 1, as_of: iso(NOW), seq: 12, view: 'overview',
  initiative: { id: 'a34', title: 'Pi Hub draws the Assistant', intent: '', status: 'active', manifest: MANIFEST, provenance: IMPORTED },
  revision: rev(1, 'accepted'), proposed: [],
  stages: [{ id: 'a34:stage:p0', n: 0, title: 'Headroom', status: 'active', gates: [], provenance: IMPORTED }],
  counts: { tasks: { by_state: { planned: 19, active: 2, done: 2 }, of: 23, reported: 3 }, gates: { met: 0, of: 7 },
    decisions: { state: 'ok', open: 2, blocking: 1, answered: 14 }, evidence: { trusted: 1, owner: 0, reported: 6, imported: 9, of: 16 }, risks: { open: 1, mitigated: 0, of: 1 } },
  executions: [exec()], events: [event(12, { text: 'Started the timing fix' })],
  sources: [{ name: 'ledger', state: 'ok', as_of: iso(NOW) }, { name: 'manifest', state: 'ok', repo: MANIFEST.repo, commit: MANIFEST.commit }], ...over });
export const proposed = (n, extra = {}) => ({ ...rev(n, 'proposed'), changes: { add: 3 }, declared: 3, seen: 3, ...extra });
export const D1 = { id: 'd1', kind: 'choice', question: 'Raise the 900 s test limit?', options: ['No, fix the tests', 'Raise to 1200 s'], recommended: 'No, fix the tests', link: null, answered_at: null, answer: null, blocking: true };
export const D2 = { id: 'd2', kind: 'yesno', question: 'Keep the budget?', options: [], recommended: null, link: null, answered_at: null, answer: null, blocking: false };
export const live = (id, q, answer, at) => ({ id, kind: 'choice', question: q, options: [], answer, answered_at: at / 1000, when: iso(at), provenance: { trust: 'owner', source: 'owner', at: iso(at) } });
export const imp = (id, q, answer, when) => ({ id, kind: 'choice', question: q, options: [], answer, answered_at: when, when, provenance: IMPORTED });
export const decisions = (over = {}) => ({ version: 1, as_of: iso(NOW), seq: 12, view: 'decisions', state: 'ok', open: [D1, D2],
  answered: [live('d9', 'Where does Activity live?', 'System', NOW - 7_200_000), imp('a34:d1', 'Pick the stage order', ['P0', 'P1'], '2026-11-23')], total: 2, next: null, ...over });
export const ev = (id, trust, kind, summary) => ({ id, kind, trust, source: trust === 'imported' ? 'importer' : 'github', summary, observed_at: iso(NOW - 60_000), data: {},
  provenance: trust === 'imported' ? IMPORTED : { trust: 'reported', source: 'github', at: iso(NOW - 60_000) } });
export const evidence = (over = {}) => ({ version: 1, as_of: iso(NOW), seq: 12, view: 'evidence',
  evidence: { rows: [ev('e1', 'trusted', 'release', 'Release 653dc50 is live'), ev('e2', 'reported', 'pr', 'PR #315 opened'), ev('e3', 'imported', 'doc', 'Plan imported')], total: 3, next: null },
  events: { rows: [event(12), event(11, { source: 'importer', type: 'revision.proposed', text: null })], next_before: null, group: null }, ...over });
export const changes = (over = {}) => ({ version: 1, as_of: iso(NOW + 15_000), seq: 12, after: 12, reset: false, views: [], events: [], truncated: false, executions: [exec()], ...over });
export const list = (over = {}) => ({ version: 1, as_of: iso(NOW), seq: 12, view: 'list', missions: [{ id: 'a34', title: 'Pi Hub draws the Assistant', status: 'active', revision: rev(1, 'accepted'),
  decisions: { state: 'ok', open: 2, blocking: 1, answered: 14 }, provenance: IMPORTED }], ...over });
export const fail = (status, body = { detail: 'No.' }) => ({ __status: status, body });

// The hub: `over` replaces a read by name (a body, a function of (url, opts), a fail(), or an Error to throw).
export function hub(over = {}) {
  const base = { list: list(), overview: overview(), decisions: decisions(), evidence: evidence(), changes: changes(), owner: { ok: true, changed: true, revision: { n: 1, status: 'accepted' } } };
  return async (url, opts = {}) => {
    const u = new URL(url, 'http://hub.test');
    const name = u.pathname === '/api/missions' ? 'list' : u.pathname.endsWith('/changes') ? 'changes' : u.pathname.endsWith('/owner') ? 'owner'
      : u.pathname.startsWith('/api/missions/') ? u.searchParams.get('view') : 'other';
    const r = name in over ? over[name] : base[name];
    return typeof r === 'function' ? r(u, opts) : r;
  };
}

export async function open(handler, { path = '/missions/a34', page = 'mission.js', search = '', confirm = true } = {}) {
  const dom = install({ confirm });
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    const r = await handler(String(url), opts);
    if (r instanceof Error) throw r;
    if (r === undefined) return new Response('{"detail":"no"}', { status: 503, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(r.__status ? r.body : r), { status: r.__status || 200, headers: { 'content-type': 'application/json' } });
  };
  Object.assign(globalThis.location, { pathname: path, search });
  const toast = document.createElement('div');
  toast.id = 'toast';
  document.body.append(toast);
  const mod = await import(`../../hub/static/js/${page}`);
  const root = dom.root();
  const state = { root, context: new URLSearchParams(search) };
  mod.mount(state);
  const k = {
    dom, mod, state, root, calls, toast: () => text(toast),
    load: async () => { await mod.load(state); await flush(); },
    panel: () => text(root.querySelector('#mission-panel')), all: () => text(root),
    tab: async (key) => { root.querySelector(`#mission-tab-${key}`).click(); await flush(); },
    buttons: (label) => root.querySelectorAll('button').filter((b) => b.textContent.startsWith(label)),
    done() { mod.leave?.(state); dom.uninstall(); },
  };
  return k;
}
export const withPage = (handler, opts, fn) => (async () => { const k = await open(handler, opts); try { await fn(k); } finally { k.done(); } })();

