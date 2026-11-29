// A35 M1b step H7, second half: Decisions, Evidence, the tab strip, no bare percentage, the router and Versions card, and the
// gate notes (qa-release, ui-ux-reviewer). The fixtures and the fake hub are tests/helpers/missions_page.mjs; the list, Overview,
// timer and poll tests are in test_missions_page.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { install, text } from './helpers/fake_dom.mjs';
import './helpers/kit.mjs';
import { SITE, sectionFor } from '../hub/static/js/site.js';
import { read, flush, FROM, event, overview, proposed, live, imp, decisions, ev, evidence, changes, list, fail, hub, open, withPage, D1 } from './helpers/missions_page.mjs';

// ---- Decisions ----

test('Decisions: the open ones through the kit\'s group, then the answered ones newest first with their provenance', () => withPage(hub(), {}, async (k) => {
  await k.load();
  assert.match(text(k.root.querySelector('.ui-tabs')), /Decisions2/);
  await k.tab('decisions');
  assert.equal(k.root.querySelector('[aria-selected="true"]').dataset.tab, 'decisions');
  assert.equal(k.root.querySelectorAll('.ui-decision').length, 2);
  assert.match(text(k.root.querySelector('.ui-decisions__title')), /Decisions \(2\)/);
  assert.match(k.panel(), /Raise the 900 s test limit\?/);
  const answered = k.root.querySelectorAll('.mission-answered .ui-row');
  assert.equal(answered.length, 2);
  assert.match(text(answered[0]), /Where does Activity live\?.*Answered: System.*Recorded by you/);
  assert.match(text(answered[1]), /Pick the stage order.*Answered: P0, P1.*from the imported plan/);
  assert.doesNotMatch(text(answered[1]), /Imported from azmusgb/);
  assert.match(k.panel(), /Answered \(2\)/);
}));

test('Decisions: nothing open is "Nothing is waiting for you", and no answered ones is said', () => withPage(hub({ decisions: decisions({ open: [], answered: [], total: 0 }) }), { search: '?tab=decisions' }, async (k) => {
  await k.load();
  assert.match(k.panel(), /Nothing is waiting for you\./);
  assert.match(k.panel(), /No decision has been answered yet\./);
  assert.equal(k.root.querySelectorAll('.ui-decision').length, 0);
}));

test('Decisions: the live table unreadable is the kit\'s own error, never an empty group, with the imported answers still drawn', () => withPage(hub({ decisions: decisions({ state: 'unavailable', open: [], answered: [imp('a34:d1', 'Pick the stage order', 'P0', '2026-11-23')], total: 1 }) }), { search: '?tab=decisions' }, async (k) => {
  await k.load();
  assert.match(k.panel(), /Decisions couldn't be read/);
  assert.doesNotMatch(k.panel(), /Nothing is waiting for you/);
  assert.match(k.panel(), /Pick the stage order/);
}));

test('Decisions: paging appends the next answered ones; a failed page says so and keeps the rows', () => {
  const page2 = decisions({ answered: [imp('a34:d2', 'An older question', 'Yes', '2026-11-20')], total: 3, next: null });
  let fails = true;
  return withPage(hub({ decisions: (u) => (u.searchParams.get('offset') ? (fails ? fail(503) : page2) : decisions({ total: 3, next: 2 })) }), { search: '?tab=decisions' }, async (k) => {
    await k.load();
    assert.equal(k.buttons('Show more answers').length, 1);
    k.buttons('Show more answers')[0].click();
    await flush();
    assert.equal(k.toast(), "Couldn't load more. Try again.");
    assert.equal(k.root.querySelectorAll('.mission-answered .ui-row').length, 2);
    fails = false;
    k.buttons('Show more answers')[0].click();
    await flush();
    assert.equal(k.root.querySelectorAll('.mission-answered .ui-row').length, 3);
    assert.match(k.panel(), /An older question/);
    assert.equal(k.buttons('Show more answers').length, 0);
    assert.ok(k.calls.some((c) => c.url.includes('offset=2')));
  });
});

test('Decisions: the tab read failing is its own state with a way out, and Overview stays drawn', () => {
  let ok = false;
  return withPage(hub({ decisions: () => (ok ? decisions() : fail(503)) }), { search: '?tab=decisions' }, async (k) => {
    await k.load();
    assert.match(k.panel(), /Decisions can't be read/);
    assert.match(k.panel(), /The ledger can't be read\./);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /Pi Hub draws the Assistant/);
    ok = true;
    k.buttons('Try again')[0].click();
    await flush();
    assert.equal(k.root.querySelectorAll('.ui-decision').length, 2);
  });
});

test('Decisions: while the hub is not answering the group is the kit\'s "Not current", and a stale list is not drawn as fresh', () => {
  let down = false;
  return withPage(hub({ changes: () => (down ? new Error('x') : changes()) }), { search: '?tab=decisions' }, async (k) => {
    await k.load();
    down = true;
    await k.load();
    assert.match(k.panel(), /Not current: couldn't refresh the decisions/);
    assert.equal(k.root.querySelectorAll('.ui-decision').length, 2, 'the rows last read are kept');
  });
});

test('Decisions: an answer is written by the kit\'s own route and recorded only from what the hub holds', () => {
  const posts = [];
  return withPage(hub({ other: undefined }), { search: '?tab=decisions' }, async (k) => {
    const base = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      if (String(url).startsWith('/api/decisions/')) {
        posts.push([String(url), JSON.parse(opts.body)]);
        return new Response(JSON.stringify({ ok: true, recorded: true, decision: { ...D1, answered_at: 1795431000, answer: 'No, fix the tests' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return base(url, opts);
    };
    await k.load();
    k.root.querySelector('[data-decision="d1"]').querySelectorAll('button').find((b) => b.textContent.startsWith('No, fix the tests')).click();
    await flush();
    assert.deepEqual(posts, [['/api/decisions/d1/answer', { answer: 'No, fix the tests' }]]);
    assert.match(k.panel(), /Recorded: No, fix the tests/);
  });
});

// ---- Evidence ----

test('Evidence: by trust, then kind, each row with its provenance; the history below with its filters', () => withPage(hub(), { search: '?tab=evidence' }, async (k) => {
  await k.load();
  const heads = k.root.querySelectorAll('#mission-panel h3').map(text);
  assert.deepEqual(heads, ['Trusted: read by Pi Hub', 'Reported by sessions', 'Imported from a reviewed file']);
  const rows = k.root.querySelectorAll('.ui-section')[0].querySelectorAll('.ui-row');
  assert.match(text(rows[0]), /Release 653dc50 is live.*Checked 09:40/);
  assert.match(text(rows[1]), /PR #315 opened.*Reported 09:40/);
  assert.doesNotMatch(text(rows[2]), /Imported from/);
  assert.match(k.panel(), /Showing 3 of 3, by trust and then kind\./);
  assert.deepEqual(k.root.querySelectorAll('.ui-chips button').map(text), ['All events', 'Sessions', 'Imports', 'Owner', 'Decisions', 'GitHub']);
  assert.equal(k.root.querySelector('.ui-chips [aria-pressed="true"]').textContent, 'All events');
  const history = k.root.querySelectorAll('.ui-section')[1].querySelectorAll('.ui-row');
  assert.match(text(history[1]), /Revision proposed.*Import/);
  assert.doesNotMatch(text(history[1]), /Imported from/);
}));

test('Evidence: no evidence is said, and is not an error', () => withPage(hub({ evidence: evidence({ evidence: { rows: [], total: 0, next: null }, events: { rows: [], next_before: null, group: null } }) }), { search: '?tab=evidence' }, async (k) => {
  await k.load();
  assert.match(k.panel(), /No evidence has been recorded for this mission yet\./);
  assert.match(k.panel(), /No events yet\./);
}));

test('Evidence: a filter asks the hub for that group, and an empty group says so', () => withPage(hub({ evidence: (u) => (u.searchParams.get('group') === 'github'
  ? evidence({ events: { rows: [], next_before: null, group: 'github' } }) : evidence()) }), { search: '?tab=evidence' }, async (k) => {
  await k.load();
  k.buttons('GitHub')[0].click();
  await flush();
  assert.equal(k.root.querySelector('.ui-chips [aria-pressed="true"]').textContent, 'GitHub');
  assert.match(k.panel(), /No events in this group\./);
  assert.ok(k.calls.some((c) => c.url.includes('view=evidence') && c.url.includes('group=github')));
}));

test('Evidence: paging appends more evidence and earlier events, each with its failed case', () => {
  let fails = true;
  const first = evidence({ evidence: { rows: [ev('e1', 'trusted', 'release', 'Release one')], total: 2, next: 1 }, events: { rows: [event(12)], next_before: 12, group: null } });
  const more = evidence({ evidence: { rows: [ev('e2', 'trusted', 'release', 'Release two')], total: 2, next: null }, events: { rows: [event(5, { text: 'Early event' })], next_before: null, group: null } });
  return withPage(hub({ evidence: (u) => (u.searchParams.get('offset') || u.searchParams.get('before') ? (fails ? fail(503) : more) : first) }), { search: '?tab=evidence' }, async (k) => {
    await k.load();
    for (const label of ['Show more evidence', 'Show earlier events']) {
      k.buttons(label)[0].click();
      await flush();
      assert.equal(k.toast(), "Couldn't load more. Try again.", label);
      assert.equal(k.buttons(label).length, 1, `${label} stays`);
    }
    fails = false;
    k.buttons('Show more evidence')[0].click();
    await flush();
    assert.match(k.panel(), /Release two/);
    assert.match(k.panel(), /Showing 2 of 2/);
    k.buttons('Show earlier events')[0].click();
    await flush();
    assert.match(k.panel(), /Early event/);
    assert.ok(k.calls.some((c) => c.url.includes('offset=1')) && k.calls.some((c) => c.url.includes('before=12')));
  });
});

test('Evidence: the tab read failing is its own state; a body of the wrong shape is unreadable', async () => {
  for (const reply of [fail(503), new Error('x'), { version: 1, evidence: 'x' }]) {
    await withPage(hub({ evidence: reply }), { search: '?tab=evidence' }, async (k) => {
      await k.load();
      assert.match(k.panel(), /Evidence can't be read/);
      assert.doesNotMatch(k.panel(), /No evidence has been recorded/);
      assert.equal(k.buttons('Try again').length, 1);
    });
  }
});

test('the tab strip: three tabs, arrow keys move between them, and the tab chosen stays in the address', () => withPage(hub(), {}, async (k) => {
  await k.load();
  const tabs = k.root.querySelectorAll('[role="tab"]');
  assert.deepEqual(tabs.map((t) => t.dataset.tab), ['overview', 'decisions', 'evidence']);
  assert.deepEqual(tabs.map((t) => t.getAttribute('tabindex')), ['0', '-1', '-1']);
  assert.equal(k.root.querySelector('#mission-panel').getAttribute('aria-labelledby'), 'mission-tab-overview');
  const saved = globalThis.history;
  const seen = [];
  globalThis.history = { replaceState: (_s, _t, url) => seen.push(url) };
  try {
    tabs[0].dispatchEvent({ type: 'keydown', key: 'ArrowRight', preventDefault() {} });
    await flush();
    assert.equal(k.root.querySelector('[aria-selected="true"]').dataset.tab, 'decisions');
    assert.equal(k.root.querySelector('#mission-panel').getAttribute('aria-labelledby'), 'mission-tab-decisions');
    assert.equal(document.activeElement.dataset.tab, 'decisions');
    assert.deepEqual(seen, ['/missions/a34?tab=decisions']);
  } finally { if (saved === undefined) delete globalThis.history; else globalThis.history = saved; }
}));

// ---- §17.8 ----

test('test_no_bare_percentage_in_rendered_dom', async () => {
  const bare = /\d\s*%/;
  const scan = (k, where) => {
    for (const el of k.root.querySelectorAll('*')) {
      for (const [name, value] of el.attributes) {
        if (name === 'style') continue;  // the meter's fill width is geometry, not words
        assert.doesNotMatch(value, bare, `${where}: ${el.tagName} ${name}`);
      }
    }
    assert.doesNotMatch(k.all(), bare, `${where}: text`);
    for (const m of k.root.querySelectorAll('[role="meter"]')) {
      const max = Number(m.getAttribute('aria-valuemax')), now = Number(m.getAttribute('aria-valuenow'));
      assert.ok(Number.isInteger(max) && Number.isInteger(now) && now <= max, `${where}: a meter is n of m`);
      assert.match(m.getAttribute('aria-label'), new RegExp(`^${now} of ${max} `), `${where}: its label carries both numbers`);
    }
  };
  await withPage(hub(), {}, async (k) => {
    await k.load();
    scan(k, 'overview');
    assert.ok(k.root.querySelectorAll('[role="meter"]').length >= 2);
    await k.tab('decisions'); scan(k, 'decisions');
    await k.tab('evidence'); scan(k, 'evidence');
  });
  await withPage(hub(), { path: '/missions', page: 'missions.js' }, async (k) => { await k.load(); scan(k, 'list'); });
  // Even a denominator that makes a tidy fraction (n of 100) is "n of 100", never a percent sign.
  await withPage(hub({ overview: overview({ counts: { ...overview().counts, gates: { met: 50, of: 100 } } }) }), {}, async (k) => {
    await k.load();
    scan(k, 'half');
    assert.match(text(k.root.querySelector('.ui-faceplate')), /50 of 100\s*gates met/);
  });
});

// ---- the router, the server's list, the Versions card, the shell ----

test('the two pages are in the router, in the offline shell, and System lights for a mission', () => {
  const main = read('hub/static/js/main.js'), sw = read('hub/static/sw.js');
  assert.match(main, /^  "\/missions": \["missions", missionsPage\],$/m);
  assert.match(main, /^  "\/missions\/<initiative>": \["mission", missionPage\],$/m);
  for (const f of ['missions.js', 'mission.js', 'mission-parts.js']) assert.ok(sw.includes(`"/static/js/${f}"`), `${f} is in the shell`);
  assert.equal(sectionFor('/missions'), 'system');
  assert.equal(sectionFor('/missions/a34'), 'system');
  assert.equal(sectionFor('/missions/'), '');
  assert.equal(sectionFor('/missions/A_B'), '');
  assert.equal(SITE.page('mission').path, '/missions/<initiative>');
});

test('Versions opens Missions from a card named and described by the page list', async () => {
  const dom = install({ fetch: { '/api/records': { records: [] }, '/api/needs': { items: [] }, '/api/me': { role: 'owner' }, '/api/settings': { releases: { log: [] } } } });
  try {
    const versions = await import('../hub/static/js/versions.js');
    const root = dom.root();
    versions.mount({ root });
    const card = root.querySelector('.missions-card a.ui-row');
    assert.equal(card.getAttribute('href'), '/missions');
    assert.equal(card.getAttribute('data-link'), '');
    assert.match(text(card), /Missions/);
    assert.match(text(card), new RegExp(SITE.page('missions').purpose));
  } finally { dom.uninstall(); }
});


// ---- the H7 gate notes (qa-release, ui-ux-reviewer) ----

test('a mission with no plan is not labelled Imported, in the list or on its plate', async () => {
  await withPage(hub({ list: list({ missions: [{ id: 'b1', title: 'B1', status: 'proposed', revision: null, decisions: { state: 'ok', open: 0, blocking: 0, answered: 0 }, provenance: { trust: 'imported', source: 'importer', from: null } }] }) }),
    { path: '/missions', page: 'missions.js' }, async (k) => {
      await k.load();
      assert.doesNotMatch(k.all(), /Imported/);
      assert.equal(k.root.querySelectorAll('.ui-prov').length, 0);
    });
  await withPage(hub({ overview: overview({ revision: null, proposed: [], initiative: { ...overview().initiative, manifest: null } }) }), {}, async (k) => {
    await k.load();
    assert.doesNotMatch(text(k.root.querySelector('.ui-faceplate')), /Imported/);
    assert.equal(k.root.querySelectorAll('.ui-faceplate .ui-prov').length, 0);
    assert.match(text(k.root.querySelector('.ui-faceplate')), /No plan has been imported yet\./);
  });
});

test('the plan\'s source is said once on Overview (the plate); rows say only what differs from it', () => withPage(hub(), {}, async (k) => {
  await k.load();
  assert.equal((k.all().match(/Imported from/g) || []).length, 1);
  assert.match(text(k.root.querySelector('.ui-faceplate')), new RegExp(`Imported from ${FROM}`));
  assert.doesNotMatch(k.panel(), /Plan, revision/);
  const gates = k.root.querySelectorAll('.ui-row--lamp').find((r) => text(r.querySelector('.ui-row__title')) === 'Gates');
  assert.deepEqual(gates.querySelectorAll('.ui-row__detail').map((d) => d.querySelector('.ui-meter') ? 'meter' : text(d)), ['0 of 7 met', 'meter'], 'the meter sits under its figure');
}));

test('Evidence: kinds are words, grouped under their trust, and Overview\'s evidence line with no breakdown says so', async () => {
  await withPage(hub({ evidence: evidence({ evidence: { rows: [ev('e2', 'reported', 'doc', 'A note'), ev('e1', 'reported', 'pr', 'PR #315 opened'), ev('e3', 'reported', 'pr', 'PR #316 opened')], total: 3, next: null } }) }), { search: '?tab=evidence' }, async (k) => {
    await k.load();
    const kinds = k.root.querySelectorAll('#mission-panel h4').map(text);
    assert.deepEqual(kinds, ['Document', 'Pull request'], 'one heading per kind, under the trust heading');
    assert.doesNotMatch(k.panel(), /\bPr\b|\bDoc\b/);
  });
  await withPage(hub({ overview: overview({ counts: { ...overview().counts, evidence: { of: 5 } } }) }), {}, async (k) => {
    await k.load();
    assert.match(k.panel(), /Evidence.*5 in all; the breakdown couldn't be read/);
    assert.doesNotMatch(k.panel(), /Evidence.* of 5/);
  });
});

test('an unreadable mission draws the Sources line, one statement, and a full stop before the reason', async () => {
  await withPage(hub({ overview: fail(503) }), {}, async (k) => {
    await k.load();
    assert.deepEqual(k.state.sources, [{ name: 'Ledger', tone: 'bad', word: "can't be read" }]);
    assert.match(k.all(), /This mission can't be read\. The ledger can't be read\./);
    assert.equal(k.root.querySelectorAll('.ui-faceplate').length, 0, 'no "Not read" plate beside the notice that says it');
  });
  await withPage(hub({ list: fail(503) }), { path: '/missions', page: 'missions.js' }, async (k) => {
    await k.load();
    assert.match(k.all(), /Missions can't be read\. The ledger can't be read\./);
    assert.equal(k.root.querySelectorAll('.ui-faceplate').length, 0);
  });
});

test('the stale notice leaves the age out under a minute and gives it after', () => {
  let down = false;
  return withPage(hub({ changes: () => (down ? fail(503) : changes()) }), {}, async (k) => {
    await k.load();
    down = true;
    await k.load();
    assert.match(k.all(), /as of 09:41\)?\./);
    assert.doesNotMatch(k.all(), /second/);
    k.mod.draw(k.state, k.state.clock.local + 150_000);
    assert.match(k.all(), /as of 09:41 \(2 minutes ago\)\./);
  });
});

test('event rows keep their source and their mark apart', () => withPage(hub(), {}, async (k) => {
  await k.load();
  assert.match(k.all(), /Claude Code · Reported \d\d:\d\d/);
}));

