// PT-05: outages the hub couldn't read are "Unknown", never a green "None".
import test from 'node:test';
import assert from 'node:assert/strict';
import { install, text } from './helpers/fake_dom.mjs';

test('Outages: an unread event log is an unknown lamp and says so; an empty log is None', async () => {
  const dom = install();
  try {
    const { outagesCard } = await import('../hub/static/js/health.js');
    for (const unread of [null, undefined]) {
      const card = outagesCard(unread);
      assert.equal(card.querySelector('.ui-chip').className, 'ui-chip ui-chip--unknown');
      assert.equal(text(card.querySelector('.ui-chip')), 'Unknown');
      assert.match(text(card), /couldn't read its event log/);
      assert.doesNotMatch(text(card), /Nothing has gone down/);
    }
    const none = outagesCard([]);
    assert.equal(none.querySelector('.ui-chip').className, 'ui-chip ui-chip--ok');
    assert.equal(text(none.querySelector('.ui-chip')), 'None');
    assert.match(text(none), /Nothing has gone down in the last 30 days/);
    const one = outagesCard([{ what: 'Plex', start: 1000, end: 1600, ongoing: false }]);
    assert.equal(text(one.querySelector('.ui-chip')), '1 in 30 days');
  } finally { dom.uninstall(); }
});
