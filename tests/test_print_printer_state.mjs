// Print says one thing about the HP DeskJet (DESIGN.md, "Honest states"): the faceplate's lamp, the Sources line at the
// foot and the form's help are read from the same printer state, so they can't disagree. A read that failed is unknown,
// never ok, never broken, and never advice about a printer nothing is known about.
import test from 'node:test';
import assert from 'node:assert/strict';
import { install, text } from './helpers/fake_dom.mjs';

const answer = (state) => ({ printer: state === undefined ? {} : { name: 'HP DeskJet 4200', state }, ink: [{ name: 'Black', level: 80 }], jobs: { waiting: [], done: [] } });

// The page as the shell runs it: mount, load, failed() when the load throws, then the Sources line main.js draws.
async function page(routes) {
  const dom = install({ fetch: routes });
  globalThis.matchMedia ||= () => ({ matches: false });
  (await import('../hub/static/js/core.js')).forgetMe();
  const m = await import('../hub/static/js/print.js');
  const { renderSources } = await import('../hub/static/js/sources.js');
  const state = { root: dom.root() };
  m.mount(state);
  try { await m.load(state); } catch (e) { m.failed(state, e); }
  const foot = dom.root();
  renderSources(foot, state.sources);
  const lamp = state.root.querySelector('.ui-faceplate__nameplate .ui-chip');
  const source = foot.querySelectorAll('.ui-chip');
  assert.equal(source.length, 1, 'one source: the printer');
  return { dom, state, lamp, source: source[0], plate: text(state.root.querySelector('.ui-faceplate')),
    help: text(state.root.querySelector('#print-help')), button: state.root.querySelector('button[type="submit"]') };
}

const tone = (chip) => chip.className.match(/ui-chip--(ok|warn|bad|unknown)/)?.[1];
const CHECK_IT = /is on|turn(ed)? on|connected to your home network/i;

for (const st of ['Ready', 'Printing']) {
  test(`Print: ${st} is ok on the plate and in Sources, with no word after the source's name`, async () => {
    const p = await page({ '/api/print': answer(st) });
    try {
      assert.equal(tone(p.lamp), 'ok');
      assert.equal(text(p.lamp), st);
      assert.equal(p.source.className, 'ui-chip ui-chip--ok');
      assert.equal(text(p.source), 'The printer');
      assert.doesNotMatch(p.help, CHECK_IT);
    } finally { p.dom.uninstall(); }
  });
}

test('Print: Not found is not ok in Sources; the chip has the plate\'s tone and says the state', async () => {
  const p = await page({ '/api/print': answer('Not found') });
  try {
    assert.equal(text(p.lamp), 'Not found');
    assert.equal(tone(p.lamp), 'bad');
    assert.equal(tone(p.source), tone(p.lamp), 'Sources agrees with the plate');
    assert.equal(text(p.source), 'The printer: not found');
    assert.equal(p.button.disabled, true);
  } finally { p.dom.uninstall(); }
});

test('Print: Paused is not ok in Sources, and the help says paused, not "check it is on"', async () => {
  const p = await page({ '/api/print': answer('Paused') });
  try {
    assert.equal(text(p.lamp), 'Paused');
    assert.notEqual(tone(p.source), 'ok');
    assert.equal(tone(p.source), tone(p.lamp), 'Sources agrees with the plate');
    assert.equal(text(p.source), 'The printer: paused');
    assert.match(p.help, /paused/i);
    assert.doesNotMatch(p.help, CHECK_IT, 'a paused printer is on');
    assert.equal(p.button.disabled, true);
  } finally { p.dom.uninstall(); }
});

test('Print: the hub did not answer, so the printer is unknown everywhere and nothing says to check it', async () => {
  const p = await page({});  // every request fails: 503 from the stub
  try {
    assert.equal(tone(p.lamp), 'unknown');
    assert.equal(p.source.className, 'ui-chip ui-chip--unknown', 'not ok, and not broken: nothing is known about the printer');
    assert.equal(text(p.source), "The printer: couldn't check");
    assert.doesNotMatch(p.plate, CHECK_IT, 'the plate gives no advice about a printer it could not read');
    assert.doesNotMatch(p.plate, /can't reach the printer|isn't answering|not answering/i, 'the hub failed, not the printer');
    assert.doesNotMatch(p.help, CHECK_IT);
    assert.doesNotMatch(p.help, /^Ready|Choose a/, 'a failed read never enables or invites Print');
    assert.equal(p.button.disabled, true);
  } finally { p.dom.uninstall(); }
});

test('Print: an answer with no printer state is unknown, never ok and never broken', async () => {
  for (const d of [answer(undefined), answer(''), answer(null)]) {
    const p = await page({ '/api/print': d });
    try {
      assert.equal(tone(p.lamp), 'unknown');
      assert.equal(tone(p.source), 'unknown');
      assert.doesNotMatch(p.help, CHECK_IT);
      assert.equal(p.button.disabled, true);
    } finally { p.dom.uninstall(); }
  }
});

test('Print: a file chosen before the first answer does not say the printer is unavailable', async () => {
  const dom = install({ fetch: {} });
  try {
    globalThis.matchMedia ||= () => ({ matches: false });
    const m = await import('../hub/static/js/print.js');
    const state = { root: dom.root() };
    m.mount(state);
    state.updateButton();
    assert.equal(text(state.root.querySelector('#print-help')), 'Checking the printer…');
  } finally { dom.uninstall(); }
});

test('Print: a good read after a failed one is ok again in every place', async () => {
  let up = false;
  const p = await page((url) => (up && url.startsWith('/api/print') ? answer('Ready') : undefined));
  try {
    assert.equal(tone(p.source), 'unknown');
    up = true;
    const m = await import('../hub/static/js/print.js');
    await m.load(p.state);
    assert.deepEqual(p.state.sources, [{ name: 'The printer', tone: 'ok' }]);
    assert.equal(tone(p.state.root.querySelector('.ui-faceplate__nameplate .ui-chip')), 'ok');
    assert.doesNotMatch(text(p.state.root.querySelector('#print-help')), /couldn't|paused|unavailable/i);
  } finally { p.dom.uninstall(); }
});
