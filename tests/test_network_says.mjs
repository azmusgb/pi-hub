// A37 R1/R2: the Network page's head is the kit's sentence for the internet. Pi Hub passes facts (status, ad blocking);
// the words are ApplianceSay's. A check that doesn't answer is "unavailable", never fine, and a failed ad-blocking read
// says nothing about ad blocking rather than claiming it is on or off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { install } from './helpers/fake_dom.mjs';
import './helpers/kit.mjs';

const kit = () => {
  const mod = { exports: {} };
  new Function('module', readFileSync(new URL('../hub/static/ui/say.js', import.meta.url), 'utf8'))(mod);
  return mod.exports;
};
const ok = { status: 'ok', orbi_ms: 2, wan_ms: 13.5, dns_ms: 5, orbi_down_mbps: 1.3, orbi_up_mbps: 3.8 };
const on = { available: true, protection: true, blocked: 4, queries: 40 };

test('Network says its reading: the page opts in, and the facts become the kit\'s sentences', async () => {
  const dom = install();
  try {
    const page = await import('../hub/static/js/network.js');
    assert.equal(page.says, true, 'the router draws the sentence only for a page that says so');
    const say = (net, adguard) => kit().compose({ page: 'internet', reading: page.internetReading(net, adguard) }, { now: Date.now() }).sentences;
    assert.deepEqual(say(ok, on), ['The internet is fine and ad blocking is on.']);
    assert.deepEqual(say(ok, { ...on, protection: false }), ['The internet is fine, but ad blocking is off.']);
    assert.deepEqual(say({ ...ok, wan_ms: 140 }, on), ['The internet is slow and ad blocking is on.']);
    assert.deepEqual(say({ ...ok, status: 'bad', wan_ms: null }, on), ['The internet is down.']);
    // The ad-blocking read failed: the sentence does not claim it is on or off. AdGuard not answering is said.
    assert.deepEqual(say(ok, null), ['The internet is fine.']);
    // AdGuard answered but gave no protection state (the helper's null: it could not read it): neither on nor off.
    assert.deepEqual(say(ok, { ...on, protection: null }), ['The internet is fine.']);
    assert.deepEqual(say(ok, { available: false }), ['The internet is fine.', "AdGuard isn't answering."]);
  } finally { dom.uninstall(); }
});

test('Network says nothing is fine when the checks do not answer: a failed read, unknown, or no figures at all', async () => {
  const dom = install();
  try {
    const page = await import('../hub/static/js/network.js');
    const say = (net) => kit().compose({ page: 'internet', reading: page.internetReading(net, on) }, { now: Date.now() }).sentences;
    for (const net of [null, undefined, { status: 'unknown', wan_ms: 9 }, { status: 'ok' }]) {
      assert.deepEqual(say(net), ["Network checks aren't answering."], JSON.stringify(net));
    }
  } finally { dom.uninstall(); }
});

test('Network: a failed read of the hub names the hub, and keeps the last standing in the past tense', async () => {
  const dom = install();
  try {
    const page = await import('../hub/static/js/network.js');
    const k = kit();
    const at = Date.now() - 5 * 60 * 1000;
    const none = k.compose({ page: 'internet', reading: page.internetReading(null, null, { failed: true }) }, { now: Date.now() }).sentences;
    assert.deepEqual(none, ["Pi Hub isn't answering.", 'The internet wasn\'t read.'], 'the monitor was never asked, so it is not blamed');
    const kept = k.compose({ page: 'internet', reading: page.internetReading(null, null, { failed: true, last: { status: 'ok', at } }) },
      { now: Date.now(), ago: globalThis.ApplianceNeeds?.ago }).sentences;
    assert.match(kept[0], /^The internet was fine /, 'past tense, never "is fine"');
    assert.doesNotMatch(kept.join(' '), /\bis fine\b/);
  } finally { dom.uninstall(); }
});

test('Network page: load() writes the sentence into the head, and a later failed read keeps it in the past tense', async () => {
  let nowAnswers = true;
  const dom = install({ fetch: (url) => {
    if (url.startsWith('/api/now')) return nowAnswers ? { network: ok } : new Error('down');
    if (url.startsWith('/api/network/adguard')) return { available: true, protection: true, blocked: 4, queries: 40 };
    if (url.startsWith('/api/wifi')) return { set: false };
    return { items: [], count: 0 };
  } });
  try {
    const mod = { exports: {} };
    new Function('module', readFileSync(new URL('../hub/static/ui/say.js', import.meta.url), 'utf8'))(mod);
    globalThis.ApplianceSay = mod.exports;
    const parts = await import('../hub/static/js/page-parts.js');
    const page = await import('../hub/static/js/network.js');
    const header = dom.document.createElement('header');
    const h1 = Object.assign(dom.document.createElement('h1'), { id: 'page-title', className: 'brand' });
    header.append(h1);
    dom.document.body.append(header);
    parts.pageHead(h1, null, { label: 'Internet', says: true, key: 'network' });
    const state = { root: dom.root() };
    page.mount(state);
    assert.equal(h1.getAttribute('aria-busy'), 'true', 'loading until the first answer');
    await page.load(state);
    const said = () => h1.querySelectorAll('.ui-say__s').map((el) => (el.textContent || '').trim());
    assert.deepEqual(said(), ['The internet is fine and ad blocking is on.']);
    assert.equal(h1.getAttribute('aria-busy'), null);
    nowAnswers = false;
    await page.load(state);
    assert.match(said()[0], /^The internet was fine /, 'a failed read is the past tense, not "is fine" and not the monitor blamed');
  } finally { delete globalThis.ApplianceSay; dom.uninstall(); }
});
