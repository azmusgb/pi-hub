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

// Choose a file the way the browser does: the input's files, then its change event.
const PDF = { name: 'letter.pdf', size: 120000 };
function choose(state, f = PDF) {
  const input = state.root.querySelector('#print-file');
  input.files = [f];
  input.dispatchEvent({ type: 'change' });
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
    choose(state);
    assert.match(text(state.root.querySelector('#print-chosen')), /^letter\.pdf, 0\.1 MB$/, 'the file was chosen');
    assert.equal(text(state.root.querySelector('#print-help')), 'Checking the printer…');
    assert.equal(state.root.querySelector('button[type="submit"]').disabled, true, 'nothing is known yet, so Print stays off');
  } finally { dom.uninstall(); }
});

test('Print: a good read after a failed one is ok again in every place', async () => {
  let up = false;
  const p = await page((url) => (up && url.startsWith('/api/print') ? answer('Ready') : undefined));
  try {
    assert.equal(tone(p.source), 'unknown');
    choose(p.state);
    assert.equal(p.button.disabled, true, 'a valid file does not enable Print while the printer is unknown');
    up = true;
    const m = await import('../hub/static/js/print.js');
    await m.load(p.state);
    assert.equal(p.button.disabled, false, 'Print is back on for the chosen file once the printer reads Ready');
    assert.equal(text(p.state.root.querySelector('#print-help')), 'Ready to print your selected file.');
    assert.deepEqual(p.state.sources, [{ name: 'The printer', tone: 'ok' }]);
    assert.equal(tone(p.state.root.querySelector('.ui-faceplate__nameplate .ui-chip')), 'ok');
    assert.doesNotMatch(text(p.state.root.querySelector('#print-help')), /couldn't|paused|unavailable/i);
  } finally { p.dom.uninstall(); }
});

// The form calls load() itself after a send and after a cancel, and only toasts when it throws: the shell's failed() does
// not run. An answer the page can't draw must change nothing, so the lamp, the Sources line, the help and the Print
// button never come from two different answers.
for (const [what, broken] of [
  ['ink it cannot draw', { ...answer('Ready'), ink: [null] }],
  ['a queue row it cannot draw', { ...answer('Ready'), jobs: { waiting: [null], done: [] } }],
]) {
  test(`Print: an answer with ${what}, read by the form's own load(), lands whole or not at all`, async () => {
    let next = answer('Paused');
    const p = await page((url) => (url.startsWith('/api/print') ? next : undefined));
    try {
      choose(p.state);
      const { load } = await import('../hub/static/js/print.js');
      const was = { help: text(p.state.root.querySelector('#print-help')) };  // what the Paused answer drew
      assert.match(was.help, /paused/i);
      const { renderSources } = await import('../hub/static/js/sources.js');
      next = broken;
      await assert.rejects(load(p.state), 'the page says it could not draw the answer');
      const foot = p.dom.root();
      renderSources(foot, p.state.sources);
      const lamp = p.state.root.querySelector('.ui-faceplate__nameplate .ui-chip');
      const seen = { lamp: [tone(lamp), text(lamp)], source: text(foot.querySelector('.ui-chip')), help: text(p.state.root.querySelector('#print-help')),
        printOff: p.button.disabled, queueOpen: p.state.queue.open === true };
      assert.deepEqual(seen, { lamp: ['bad', 'Paused'], source: 'The printer: paused', help: was.help, printOff: true, queueOpen: false },
      'every place still shows the last answer that was drawn: never Ready beside an older plate');
    } finally { p.dom.uninstall(); }
  });
}

// "Paused" is lpstat's "disabled": the hub's print queue for the DeskJet, not the DeskJet itself (hub/printing.py). The
// plate says so beside the lamp, and the help under the form says only what it means for Print.
test('Print: Paused is explained on the plate as the hub\'s print queue, and the help does not repeat it', async () => {
  const p = await page({ '/api/print': answer('Paused') });
  try {
    const caption = text(p.state.root.querySelector('.ui-faceplate__caption'));
    assert.equal(caption, "The hub's print queue is paused. Print is off until the queue is resumed.");
    assert.equal(p.help, 'Print is off while the print queue is paused.');
    assert.notEqual(p.help, caption);
    assert.doesNotMatch(`${caption} ${p.help}`, /DeskJet/, 'the queue is paused, not the printer');
    assert.equal(text(p.source), 'The printer: paused');
    assert.equal(tone(p.source), 'bad');
  } finally { p.dom.uninstall(); }
});

// With no printer found, lpstat's job list fails the same way and comes back empty: that is not a count of 0
// (DESIGN.md: never invent a number). Jobs it did list are real lines and stay.
test('Print: Not found with no jobs listed draws no count; jobs that were listed are still counted', async () => {
  const none = await page({ '/api/print': answer('Not found') });
  try {
    const plate = none.state.root.querySelector('.ui-faceplate');
    assert.equal(text(plate.querySelector('.ui-readout')), '—');
    assert.doesNotMatch(text(plate), /\b0\b|waiting to print/, 'an unread queue is not "0 waiting to print"');
  } finally { none.dom.uninstall(); }
  const two = await page({ '/api/print': { ...answer('Not found'), jobs: { waiting: [{ id: 'HP-41', number: '41', when: 'now' }, { id: 'HP-42', number: '42', when: 'now' }], done: [] } } });
  try {
    assert.equal(text(two.state.root.querySelector('.ui-readout')), '2 waiting to print', 'a true reading is not blanked');
  } finally { two.dom.uninstall(); }
  const ready = await page({ '/api/print': answer('Ready') });
  try {
    assert.equal(text(ready.state.root.querySelector('.ui-readout')), '0 waiting to print', 'a found printer with an empty queue is a real 0');
  } finally { ready.dom.uninstall(); }
});

// The help is role="status": writing the same words again every 10 s refresh can be announced again.
test('Print: a refresh with the same answer does not write the help line again; a changed answer writes it once', async () => {
  let next = answer('Paused');
  const p = await page((url) => (url.startsWith('/api/print') ? next : undefined));
  try {
    const help = p.state.root.querySelector('#print-help');
    let own;
    for (let o = Object.getPrototypeOf(help); o && !own; o = Object.getPrototypeOf(o)) own = Object.getOwnPropertyDescriptor(o, 'textContent');
    const writes = [];
    Object.defineProperty(help, 'textContent', { configurable: true, get() { return own.get.call(this); }, set(v) { writes.push(v); own.set.call(this, v); } });
    const { load } = await import('../hub/static/js/print.js');
    await load(p.state);
    await load(p.state);
    assert.deepEqual(writes, [], 'the same words are not written again');
    next = answer('Ready');
    await load(p.state);
    await load(p.state);
    assert.deepEqual(writes, ['Choose a PDF, photo or text file to enable Print.']);
  } finally { p.dom.uninstall(); }
});
