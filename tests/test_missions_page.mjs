// A35 M1b step H7: /missions and /missions/<initiative> (Overview, Decisions, Evidence), in a fake DOM with the kit's
// phrases and the hub's bodies as hub/missions/views.py shapes them. Every state in spec §10.5 is drawn, a read that
// failed is never drawn as empty or zero, every read the pages make has its failed-source case, and no percentage is
// written anywhere (§17.8). The §17.1 timer test, page half, is test_relabel_timer_turns_live_into_no_report_since.
// This file: the list, Overview, the timer, stale and failed states, and the poll. The Decisions, Evidence, tab strip, router
// and gate-note tests are in test_missions_tabs.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { text } from './helpers/fake_dom.mjs';
import './helpers/kit.mjs';
import { hhmm, meter, shownNow, stamp } from '../hub/static/js/mission-parts.js';
import { read, flush, iso, day, NOW, IMPORTED, FROM, rev, exec, event, overview, proposed, live, decisions, evidence, changes, list, fail, hub, open, withPage } from './helpers/missions_page.mjs';

// ---- /missions ----

test('/missions: a row per initiative with its title, status, revision provenance and open decisions', () => withPage(hub(), { path: '/missions', page: 'missions.js' }, async (k) => {
  await k.load();
  const rows = k.root.querySelectorAll('a.ui-row');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].getAttribute('href'), '/missions/a34');
  const t = text(rows[0]);
  assert.match(t, /Pi Hub draws the Assistant/);
  assert.match(t, /Active/);
  assert.match(t, new RegExp(`Imported from ${FROM}`));
  assert.match(t, /Revision 1, accepted/);
  assert.match(t, /2open decisions|2 open decisions/);
  assert.match(text(k.root.querySelector('.ui-faceplate')), /1\s*mission/);
  assert.deepEqual(k.state.sources.map((s) => s.name), ['Ledger']);
}));

test('/missions: a proposed import says so; a mission with no plan says that; zero open decisions is said in words, not a figure', () => withPage(hub({
  list: list({ missions: [
    { id: 'a34', title: 'A34', status: 'proposed', revision: rev(1, 'proposed'), decisions: { state: 'ok', open: 0, blocking: 0, answered: 0 }, provenance: IMPORTED },
    { id: 'b1', title: 'B1', status: 'proposed', revision: null, decisions: { state: 'ok', open: 0, blocking: 0, answered: 0 }, provenance: { trust: 'imported', source: 'importer', from: null } }] }) }),
{ path: '/missions', page: 'missions.js' }, async (k) => {
  await k.load();
  const [a, b] = k.root.querySelectorAll('a.ui-row').map(text);
  assert.match(a, /Proposed/);
  assert.match(a, /Revision 1, proposed/);
  assert.match(a, /No decisions open/);
  assert.match(b, /No plan imported yet/);
  assert.equal(k.root.querySelectorAll('.ui-row__figure').length, 0, 'no figure for no number');
}));

test('/missions: no initiative at all is "No missions yet", not an error', () => withPage(hub({ list: list({ missions: [] }) }), { path: '/missions', page: 'missions.js' }, async (k) => {
  await k.load();
  assert.match(k.all(), /No missions yet/);
  assert.doesNotMatch(k.all(), /can't be read/);
}));

for (const [why, reply, words] of [
  ['the ledger is down (503)', fail(503), /The ledger can't be read/], ['the hub is silent', new Error('network'), /Pi Hub isn't answering/],
  ['not the owner (403)', fail(403), /Sign in as the owner/], ['a newer contract', list({ version: 2 }), /older than Pi Hub/],
  ['a body that is not a list', { version: 1, missions: 'x' }, /couldn't be read/],
]) {
  test(`/missions: ${why} is "Missions can't be read", never "No missions yet"`, () => withPage(hub({ list: reply }), { path: '/missions', page: 'missions.js' }, async (k) => {
    await k.load();
    assert.match(k.all(), /Missions can't be read/);
    assert.match(k.all(), words);
    assert.doesNotMatch(k.all(), /No missions yet/);
    assert.equal(k.root.querySelectorAll('a.ui-row').length, 0);
    assert.equal(k.state.sources[0].tone, 'bad');
    if (!/403/.test(why)) assert.equal(k.buttons('Try again').length, 1);
  }));
}

test('/missions: a failed refresh keeps the last rows, says how old they are, and a refused one drops them', () => {
  let n = 0;
  return withPage(hub({ list: () => (++n === 1 ? list() : fail(503)) }), { path: '/missions', page: 'missions.js' }, async (k) => {
    await k.load();
    await k.load();
    assert.equal(k.root.querySelectorAll('a.ui-row').length, 1);
    assert.match(k.all(), /Couldn't refresh\. This is what Pi Hub last said, as of 09:41/);
    assert.match(k.state.sources[0].word, /last read 09:41/);
  });
});

test('/missions: a decisions table that could not be read is not a count of zero', () => withPage(hub({
  list: list({ missions: [{ ...list().missions[0], decisions: { state: 'unavailable' } }] }) }), { path: '/missions', page: 'missions.js' }, async (k) => {
  await k.load();
  assert.match(text(k.root.querySelector('a.ui-row')), /Decisions couldn't be read/);
  assert.equal(k.root.querySelectorAll('.ui-row__figure').length, 0);
  assert.match(text(k.root.querySelector('.ui-faceplate')), /Decisions not read/);
}));

test('/missions: loading is drawn before the first answer', () => withPage(hub(), { path: '/missions', page: 'missions.js' }, async (k) => {
  assert.equal(k.root.querySelectorAll('.ui-skeleton').length > 0, true);
  assert.equal(k.root.querySelector('.ui-faceplate').getAttribute('aria-busy'), 'true');
}));

// ---- Overview ----

test('Overview: gates as "n of m" with the plan\'s provenance, every count with its denominator, the sources line', () => withPage(hub(), {}, async (k) => {
  await k.load();
  const plate = text(k.root.querySelector('.ui-faceplate'));
  assert.match(plate, /Pi Hub draws the Assistant/);
  assert.match(plate, /0 of 7\s*gates met/);
  assert.match(plate, new RegExp(`Imported from ${FROM}`));
  assert.match(plate, /Revision 1, accepted/);
  const p = k.panel();
  assert.match(p, /Stage.*P0 Headroom/);
  assert.match(p, /Gates.*0 of 7 met/);
  assert.match(p, /Tasks.*2 active · 2 done of 23 tasks/);
  assert.match(p, /3 with a state a session reported/);
  assert.match(p, /Decisions.*2 open \(1 blocking\) · 14 answered/);
  assert.match(p, /Evidence.*1 trusted · 6 reported · 9 imported of 16/);
  assert.match(p, /Risks.*1 open of 1/);
  const meters = k.root.querySelectorAll('.ui-meter');
  assert.deepEqual(meters.map((m) => [m.getAttribute('aria-label'), m.getAttribute('aria-valuenow'), m.getAttribute('aria-valuemax')]),
    [['0 of 7 gates met', '0', '7'], ['2 of 23 tasks done', '2', '23']]);
  assert.deepEqual(k.state.sources, [{ name: 'Ledger', tone: 'ok', word: 'as of 09:41' }, { name: 'Plan', tone: 'ok', word: 'azmusgb/pi-hub@4ef3c14' }]);
  assert.equal(k.root.querySelectorAll('[role="tab"]').length, 3);
  assert.equal(k.root.querySelector('[aria-selected="true"]').dataset.tab, 'overview');
}));

test('Overview: a plan with no gates, tasks, evidence or risks says so; no target is a meter', () => withPage(hub({ overview: overview({
  counts: { tasks: { by_state: {}, of: 0, reported: 0 }, gates: { met: 0, of: 0 }, decisions: { state: 'ok', open: 0, blocking: 0, answered: 0 }, evidence: { trusted: 0, owner: 0, reported: 0, imported: 0, of: 0 }, risks: { open: 0, mitigated: 0, of: 0 } },
  stages: [], executions: [], events: [] }) }), {}, async (k) => {
  await k.load();
  const p = k.panel();
  for (const w of [/No stages in this plan/, /No gates in this plan/, /No tasks in this plan/, /No decisions yet/, /No evidence yet/, /No risks in this plan/,
    /No session or run is attached/, /Nothing has happened on this mission yet/]) assert.match(p, w);
  assert.equal(k.root.querySelectorAll('.ui-meter').length, 0);
  assert.doesNotMatch(text(k.root.querySelector('.ui-faceplate')), /0 of 0/);
}));

test('Overview: a counts block that is missing or the wrong type is "Couldn\'t be read", never 0', () => withPage(hub({ overview: overview({
  counts: { tasks: null, gates: {}, decisions: { state: 'unavailable' }, evidence: { of: 'x' }, risks: undefined } }) }), {}, async (k) => {
  await k.load();
  const p = k.panel();
  assert.equal((p.match(/Couldn't be read/g) || []).length, 5);
  assert.doesNotMatch(p, /\b0 open|0 of/);
  assert.equal(k.root.querySelectorAll('.ui-tabs .count').length, 0, 'no count on the tab for a count not read');
}));

test('Overview: an imported plan not yet accepted is Proposed, with Accept revision 1 as the one primary action', () => withPage(hub({ overview: overview({
  initiative: { ...overview().initiative, status: 'proposed' }, revision: rev(1, 'proposed'), proposed: [proposed(1)] }) }), {}, async (k) => {
  await k.load();
  const plate = k.root.querySelector('.ui-faceplate');
  assert.match(text(plate), /Proposed/);
  assert.match(text(plate), /Revision 1, proposed: imported, not accepted yet/);
  const primary = k.root.querySelectorAll('.ui-btn--primary');
  assert.deepEqual(primary.map(text), ['Accept revision 1']);
  assert.deepEqual(k.buttons('Reject').map(text), ['Reject']);
}));

test('Overview: Accept revision n posts the owner verb for the revision seen, and the page reads again', () => {
  const posts = [];
  let accepted = false;
  return withPage(hub({
    overview: () => (accepted ? overview() : overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] })),
    owner: (_u, o) => { posts.push(JSON.parse(o.body)); accepted = true; return { ok: true, changed: true, revision: { n: 1, status: 'accepted' }, seq: 13 }; },
    changes: () => changes({ seq: 13, views: ['overview', 'evidence'] }) }), {}, async (k) => {
    await k.load();
    k.buttons('Accept revision 1')[0].click();
    await flush();
    assert.deepEqual(posts, [{ verb: 'revision.accept', revision: 1 }]);
    assert.equal(k.toast(), 'Accepted revision 1.');
    assert.equal(k.root.querySelectorAll('.ui-btn--primary').length, 0, 'accepted: nothing to accept');
    assert.match(k.root.querySelector('.ui-faceplate').textContent, /Revision 1, accepted/);
  });
});

test('Overview: a tap in flight disables both buttons and says what it waits for; a double tap sends once', () => {
  let release;
  const posts = [];
  return withPage(hub({ overview: overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] }),
    owner: (_u, o) => { posts.push(o.body); return new Promise((r) => { release = () => r({ ok: true, changed: false }); }); } }), {}, async (k) => {
    await k.load();
    const accept = k.buttons('Accept revision 1')[0];
    accept.click();
    await flush();
    k.buttons('Accept revision 1')[0].click();
    await flush();
    assert.equal(posts.length, 1);
    assert.ok(k.buttons('Accept revision 1')[0].disabled && k.buttons('Reject')[0].disabled);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /Recording…/);
    release();
    await flush();
  });
});

test('Overview: a failed tap keeps the buttons and says "Not recorded. Try again."; a moved revision says where it is now (409)', async () => {
  for (const [reply, words] of [[fail(500), /Not recorded\. Try again\./], [fail(409, { error: 'conflict', detail: 'Revision 1 is accepted, not proposed.' }), /Revision 1 is accepted, not proposed\. Showing it as it is now\./]]) {
    await withPage(hub({ overview: overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] }), owner: reply }), {}, async (k) => {
      await k.load();
      k.buttons('Accept revision 1')[0].click();
      await flush();
      assert.match(text(k.root.querySelector('.ui-faceplate')), words);
      assert.equal(k.buttons('Accept revision 1')[0].disabled, false, 'the way out stays');
      assert.equal(k.toast(), '');
    });
  }
});

test('Overview: Reject asks first, naming the revision; "no" sends nothing', async () => {
  const asked = [];
  await withPage(hub({ overview: overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] }) }), { confirm: async (_t, o) => { asked.push(o); return false; } }, async (k) => {
    await k.load();
    k.buttons('Reject')[0].click();
    await flush();
    assert.match(asked[0].what, /Revision 1 is rejected/);
    assert.equal(k.calls.filter((c) => c.method === 'POST').length, 0);
  });
  await withPage(hub({ overview: overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] }) }), {}, async (k) => {
    await k.load();
    k.buttons('Reject')[0].click();
    await flush();
    assert.deepEqual(k.calls.filter((c) => c.method === 'POST').map((c) => c.body), [{ verb: 'revision.reject', revision: 1 }]);
  });
});

test('Overview: a second proposed revision waits behind the first, its action disabled with the reason', () => withPage(hub({ overview: overview({
  revision: rev(1, 'proposed'), proposed: [proposed(1), proposed(2)] }) }), {}, async (k) => {
  await k.load();
  assert.equal(k.root.querySelectorAll('.ui-btn--primary').length, 1);
  assert.match(k.panel(), /Revision 2.*Decide the earlier revision first\./);
  assert.equal(k.buttons('Accept revision 2')[0].disabled, true);
}));

test('Overview: a named source that is not answering is said by name, and an unknown one is "not read yet"', () => withPage(hub({ overview: overview({
  sources: [{ name: 'ledger', state: 'ok', as_of: iso(NOW) }, { name: 'github', state: 'unavailable' }, { name: 'localai', state: 'unknown' }] }) }), {}, async (k) => {
  await k.load();
  assert.match(text(k.root.querySelector('div')), /GitHub isn't answering\. What it adds to this page isn't current\./);
  assert.deepEqual(k.state.sources.slice(1), [{ name: 'GitHub', tone: 'bad', word: "isn't answering" }, { name: 'Local AI', tone: 'unknown', word: 'not read yet' }]);
}));

test('Overview: the GitHub source shows when it last checked', () => withPage(hub({ overview: overview({
  sources: [{ name: 'ledger', state: 'ok', as_of: iso(NOW) }, { name: 'github', state: 'ok', last_pass_at: iso(NOW - 60_000) }] }) }), {}, async (k) => {
  await k.load();
  assert.deepEqual(k.state.sources[1], { name: 'GitHub', tone: 'ok', word: 'checked 09:40' });
}));

test('Overview: executions carry shown() labels and provenance; an imported row never claims to be live', () => withPage(hub({ overview: overview({ executions: [
  exec({ id: 'a' }),
  exec({ id: 'b', title: 'Local AI run', source: 'localai', level: 'full', model: null, branch: null, shown: 'Last known 08:58 (PC asleep)', state: 'running', live: false, since: iso(NOW - 2_580_000) }),
  exec({ id: 'c', title: 'Finished session', shown: 'Turn finished 09:30', state: 'turn_finished', live: false, since: iso(NOW - 660_000) }),
  exec({ id: 'd', title: 'Waiting session', shown: 'Waiting for you since 09:20', state: 'waiting_owner', live: false, since: iso(NOW - 1_260_000) }),
  exec({ id: 'e', title: 'Quiet session', shown: 'No report yet', state: 'unknown', live: false, since: null }),
  exec({ id: 'f', title: 'Tool session', shown: 'Running a tool for 4 min', state: 'running_tool', live: true, since: iso(NOW - 240_000) })] }) }), {}, async (k) => {
  await k.load();
  const rows = k.root.querySelectorAll('.ui-row--lamp').filter((r) => /session|run|fix/i.test(text(r)) && r.querySelector('.ui-chip'));
  const by = Object.fromEntries(rows.map((r) => [text(r.querySelector('.ui-row__title')), text(r)]));
  assert.match(by['pi-hub fix/release-test-timing'], /Claude Code · fix\/release-test-timing · Opus 5\.5 \(reported\)/);
  assert.match(by['pi-hub fix/release-test-timing'], /Working Live/);
  assert.match(by['Local AI run'], /Last known 08:58 \(PC asleep\).*Last known/);
  assert.match(by['Finished session'], /Turn finished 09:30.*Reported 09:30/);
  assert.match(by['Waiting session'], /Waiting for you/);
  assert.match(by['Quiet session'], /No report yet.*No report yet/);
  assert.match(by['Tool session'], /Running a tool for 4 min/);
  // Only the two live ones have a live lamp and the kit's live mark.
  assert.equal(k.root.querySelectorAll('.ui-chip--live').length, 2);
  assert.equal(k.root.querySelectorAll('.ui-prov[data-level="live"]').length, 2);
  // Imported rows (the plan, its stage) are hollow marks, never "Live".
  for (const p of k.root.querySelectorAll('.ui-prov[data-level="imported"]')) assert.match(p.textContent, /^Imported from /);
}));

test('Overview: recent events say who and when, with a source label each, and text from a session stays text', () => withPage(hub({ overview: overview({ events: [
  event(14, { text: '<img src=x onerror=alert(1)>' }), event(13, { source: 'owner', type: 'revision.accepted', text: null }), event(12, { source: 'importer', type: 'revision.proposed', text: null }),
  event(11, { source: 'github', type: 'check.completed', text: null }), event(10, { late: true, text: 'Late report' })] }) }), {}, async (k) => {
  await k.load();
  const rows = k.root.querySelectorAll('.ui-section').find((s) => text(s.querySelector('h2')) === 'Recent').querySelectorAll('.ui-row');
  assert.equal(rows.length, 5);
  assert.match(text(rows[0]), /<img src=x onerror=alert\(1\)>/);
  assert.equal(k.root.querySelectorAll('img').length, 0);
  assert.match(text(rows[1]), /Revision accepted.*Recorded by you/);
  assert.match(text(rows[2]), /Revision proposed.*Import/);
  assert.doesNotMatch(text(rows[2]), /Imported from/, 'the plan says where it came from once');
  assert.match(text(rows[3]), /GitHub · .*Checked/);
  assert.match(text(rows[4]), /Claude Code · reported late.*Reported/);
}));

// ---- §17.1 page half: the timer ----

test('test_relabel_timer_turns_live_into_no_report_since', () => withPage(hub(), {}, async (k) => {
  await k.load();
  const t0 = k.state.clock.local, reads = k.calls.length;
  const sess = () => k.root.querySelectorAll('.ui-row--lamp').find((r) => text(r).includes('release-test-timing'));
  assert.match(text(sess()), /Working Live/);
  assert.equal(sess().querySelectorAll('.ui-chip--live').length, 1);
  k.mod.relabel(k.state, t0 + 90_000);  // 110 s since its last report: still inside the 2-minute window
  assert.match(text(sess()), /Working Live/);
  k.mod.relabel(k.state, t0 + 100_000);  // 120 s: the window is over
  assert.match(text(sess()), /No report since 09:40/);
  assert.doesNotMatch(text(sess()), /Working|Live/);
  assert.equal(sess().querySelectorAll('.ui-chip--live').length, 0);
  assert.equal(sess().querySelectorAll('.ui-prov[data-level="live"]').length, 0);
  assert.match(text(sess().querySelector('.ui-chip')), /No report/);
  assert.equal(k.calls.length, reads, 'relabelled by the timer, with no new read');
  k.mod.relabel(k.state, t0 + 3_600_000);  // an hour on, still the same words and the same time
  assert.match(text(sess()), /No report since 09:40/);
}));

test('shownNow: a past statement never turns live, a tool counts its minutes, and a read that failed is "Last known"', () => {
  const T = NOW;
  const turn = exec({ shown: 'Turn finished 09:30', state: 'turn_finished', live: false, since: iso(T - 660_000) });
  assert.deepEqual(shownNow(turn, T + 7_200_000), { label: 'Turn finished 09:30', state: 'turn_finished', live: false });
  // The hub writes its own zone's HH:MM; the page writes the same instant in the browser's.
  assert.equal(shownNow(exec({ shown: 'Turn finished 04:12', state: 'turn_finished', live: false, since: iso(T - 29 * 60_000) }), T).label, `Turn finished ${hhmm(T - 29 * 60_000)}`);
  assert.equal(shownNow(exec({ shown: 'No report yet', state: 'unknown', live: false, since: null }), T).label, 'No report yet');
  const tool = exec({ shown: 'Running a tool for under 1 min', state: 'running_tool', live: true, since: iso(T) });
  assert.equal(shownNow(tool, T + 30_000).label, 'Running a tool for under 1 min');
  assert.equal(shownNow(tool, T + 9 * 60_000).label, 'Running a tool for 9 min');
  assert.equal(shownNow(tool, T + 9 * 60_000).live, true, 'no window while a tool runs (§7.5)');
  const work = exec({ since: iso(T) });
  assert.deepEqual(shownNow(work, T + 119_000), { label: 'Working', state: 'working', live: true });
  assert.deepEqual(shownNow(work, T + 120_000), { label: `No report since ${hhmm(T)}`, state: 'silent', live: false });
  assert.deepEqual(shownNow(work, T + 1_000, true), { label: `Last known ${hhmm(T)} (Pi Hub isn't answering)`, state: 'unknown', live: false });
  assert.equal(shownNow(exec({ since: null }), T).live, false, 'a live claim with no time to count from is not one');
  assert.equal(stamp('nonsense'), '');
  assert.equal(stamp('2026-11-23'), new Date(2026, 10, 23).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }), 'a date with no time is that day, not midnight UTC');
  assert.doesNotMatch(stamp('2026-11-23'), /\d:\d\d/);
  assert.equal(hhmm(NaN), '');
});

// ---- stale, refused, missing, out of date, loading ----

test('stale: a failed poll keeps the page, says its age, turns live into "Last known", and disables the action with the reason', () => {
  let down = false;
  return withPage(hub({ overview: overview({ revision: rev(1, 'proposed'), proposed: [proposed(1)] }), changes: () => (down ? fail(503) : changes()) }), {}, async (k) => {
    await k.load();
    assert.match(k.panel(), /Working Live/);
    down = true;
    await k.load();
    const t = k.all();
    assert.match(t, /Couldn't refresh: The ledger can't be read\. This is what Pi Hub last said, as of 09:41/);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /Last known: Active/);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /Last read 09:41/);
    assert.doesNotMatch(k.panel(), /Working Live/);
    assert.match(k.panel(), /Last known 09:40 \(Pi Hub isn't answering\)/);
    assert.ok(k.buttons('Accept revision 1')[0].disabled);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /Pi Hub isn't answering, so nothing can be recorded\./);
    assert.deepEqual(k.state.sources[0], { name: 'Ledger', tone: 'warn', word: 'last read 09:41' });
    down = false;
    await k.load();
    assert.doesNotMatch(k.all(), /Couldn't refresh/);
    assert.equal(k.buttons('Accept revision 1')[0].disabled, false);
  });
});

test('the mission can\'t be read: each way it can fail has its own words, and none draws a plate of zeros', async () => {
  for (const [reply, words, action] of [[fail(503), /The ledger can't be read\./, 'Try again'], [new Error('x'), /Pi Hub isn't answering\./, 'Try again'],
    [fail(403), /Sign in as the owner/, 'Open Settings'], [fail(404), /There is no mission at this address\./, 'Open Missions'],
    [overview({ version: 2 }), /older than Pi Hub/, 'Try again'], [{ version: 1, nope: true }, /answer couldn't be read/, 'Try again']]) {
    await withPage(hub({ overview: reply }), {}, async (k) => {
      await k.load();
      assert.match(k.all(), /This mission can't be read/);
      assert.match(k.all(), words);
      assert.match(k.panel(), new RegExp(action));
      assert.doesNotMatch(k.all(), /\b0 of|No stages|No gates|No evidence/);
      assert.equal(k.root.querySelector('.ui-tabs').hidden, true, 'no tabs without a mission');
    });
  }
});

test('an address that is not a mission id is "no mission", with no read made', () => withPage(hub(), { path: '/missions/NOT_A_SLUG' }, async (k) => {
  await k.load();
  assert.match(k.all(), /There is no mission at this address\./);
  assert.equal(k.calls.length, 0);
}));

test('loading: the plate and the panel are skeletons, busy, before the first answer', () => withPage(hub(), {}, async (k) => {
  assert.equal(k.root.querySelector('.ui-faceplate').getAttribute('aria-busy'), 'true');
  assert.ok(k.root.querySelector('#mission-panel .ui-skeleton'));
  assert.equal(k.root.querySelector('.ui-tabs').hidden, true);
}));

test('a refused or newer-contract answer after a good one drops what was drawn: no owner data is kept for a signed-out page', async () => {
  for (const reply of [fail(401), changes({ version: 2 })]) {
    await withPage(hub({ changes: reply }), {}, async (k) => {
      await k.load();
      await k.load();
      assert.match(k.all(), /This mission can't be read/);
      assert.doesNotMatch(k.all(), /Pi Hub draws the Assistant|2 active/);
    });
  }
});

// ---- the poll ----

test('the poll asks for what changed after the overview\'s seq; a quiet answer reads nothing else', () => withPage(hub(), {}, async (k) => {
  await k.load();
  const before = k.calls.length;
  await k.load();
  assert.deepEqual(k.calls.slice(before).map((c) => c.url), ['/api/missions/a34/changes?after=12']);
}));

test('the poll reads the overview again when it says it changed, and the executions come from the poll', () => {
  let seq = 12;
  return withPage(hub({ overview: () => overview({ seq, events: [event(seq, { text: `Event ${seq}` })] }),
    changes: () => changes({ seq: 13, views: ['overview', 'evidence'], executions: [exec({ title: 'Moved on' })] }) }), {}, async (k) => {
    await k.load();
    seq = 13;
    await k.load();
    assert.match(k.panel(), /Event 13/);
    assert.equal(k.state.seq, 13);
    assert.deepEqual(k.calls.slice(-2).map((c) => c.url), ['/api/missions/a34/changes?after=12', '/api/missions/a34?view=overview']);
  });
});

test('a changes answer with an `after` past the log (reset) reads every view again', () => withPage(hub({ changes: changes({ reset: true, views: ['overview', 'decisions', 'evidence'] }) }), {}, async (k) => {
  await k.load();
  await k.tab('decisions');
  const before = k.calls.length;
  await k.load();
  const urls = k.calls.slice(before).map((c) => c.url);
  assert.ok(urls.includes('/api/missions/a34?view=overview') && urls.some((u) => u.includes('view=decisions')), urls.join(' '));
}));

test('a changes body of the wrong shape is "unreadable": the page goes stale, it does not take the body as no change', () => withPage(hub({ changes: { version: 1, seq: 'x' } }), {}, async (k) => {
  await k.load();
  await k.load();
  assert.match(k.all(), /Couldn't refresh: Pi Hub's answer couldn't be read\./);
}));


test('meter: a known count is the kit\'s gauge; an unknown or empty one draws nothing', () => withPage(hub({}), {}, async () => {
  const m = meter(2, 23, '2 of 23 tasks done');
  assert.equal(m.getAttribute('role'), 'meter');
  assert.equal(m.getAttribute('aria-valuenow'), '2');
  assert.equal(m.querySelector('i').style.width, '8.7%');
  assert.equal(meter(40, 7, 'x of y').getAttribute('aria-valuenow'), '7', 'a count above its total is held to the total');
  for (const [n, of] of [[0, 0], [1, NaN], [NaN, 7], [undefined, 7], [1, undefined], [1, -3]]) assert.equal(meter(n, of, 'x'), null, `${n} of ${of}`);
}));
