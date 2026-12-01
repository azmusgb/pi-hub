// Source responses on System: a failed /api/freshness read is drawn as its own row, never as bare text in the <dl>
// (a <dl> may hold only <div>, <dt> and <dd>; axe "definition-list" failed intermittently on /system).
import test from 'node:test';
import assert from 'node:assert/strict';
import { install, text } from './helpers/fake_dom.mjs';
import { mountFreshness, refreshFreshness } from '../hub/static/js/freshness.js';

const LEGAL = new Set(['DIV', 'DT', 'DD']);

function page(env) {
  const section = mountFreshness('health');
  const root = env.root();
  root.append(section);
  return { freshness: section, state: { root } };
}

test('a failed first read puts a labelled row in the list, not bare text', async () => {
  const env = install({ fetch: { '/api/freshness': new Error('down') } });
  try {
    const p = page(env);
    await refreshFreshness(p);
    const dl = p.freshness.querySelector('dl');
    assert.ok(dl.childNodes.length > 0, 'the failure is shown');
    for (const n of dl.childNodes) assert.ok(n.tagName && LEGAL.has(n.tagName), `only div/dt/dd in a dl, got ${n.tagName ?? 'text'}`);
    for (const row of dl.children) {
      if (row.tagName === 'DIV') for (const c of row.childNodes) assert.ok(c.tagName === 'DT' || c.tagName === 'DD', 'a row holds dt/dd only');
    }
    assert.match(text(dl), /Couldn’t check source responses/);
    assert.equal(dl.querySelector('[data-stale="true"]') !== null, true, 'drawn as stale/unconfirmed, not fine');
  } finally { env.uninstall(); }
});

test('a good read after a failed one replaces the failure row', async () => {
  let ok = false;
  const env = install({ fetch: { '/api/freshness': () => (ok ? { as_of: 1000, readings: [{ label: 'Printer', state: 'current', confirmed_at: 1000, max_age: 60, reading: 'idle' }] } : new Error('down')) } });
  try {
    const p = page(env);
    await refreshFreshness(p);
    ok = true;
    await refreshFreshness(p);
    const dl = p.freshness.querySelector('dl');
    assert.doesNotMatch(text(dl), /Couldn’t check source responses/);
    assert.match(text(dl), /Printer/);
  } finally { env.uninstall(); }
});
