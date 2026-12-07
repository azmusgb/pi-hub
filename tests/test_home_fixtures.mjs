import assert from 'node:assert/strict';
import test from 'node:test';
import { CASES, longMark, TODAY } from './browser/home-fixtures.mjs';
import { dayRuler } from '../hub/static/js/home-day.js';

test('Home ruler fixtures keep a busy day at midnight and near the end of the day', t => {
  const midnight = new Date(2026, 11, 6, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now: midnight });
  const atMidnight = [TODAY(), CASES.busy_long().today, longMark().today];
  t.mock.timers.setTime(new Date(2026, 11, 6, 23, 55).getTime());
  assert.deepEqual([TODAY(), CASES.busy_long().today, longMark().today], atMidnight);

  const busy = dayRuler(atMidnight[1]);
  const prints = busy.lanes.find(lane => lane.id === 'printer').marks;
  const releases = busy.lanes.find(lane => lane.id === 'updates').marks;
  assert.equal(prints.length, 7);
  assert.ok(prints.every(mark => mark.solid > 0), 'print spans must not collapse against midnight');
  assert.equal(new Set(releases.map(mark => mark.from)).size, 14, 'release points must not stack against midnight');
  assert.ok(busy.now > 10 && busy.now < 90, 'this interaction fixture exercises the interior of the ruler');
});
