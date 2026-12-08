// PT-02: when the National Weather Service read failed, Weather says warnings couldn't be checked. It is never drawn
// as "no warnings".
import test from 'node:test';
import assert from 'node:assert/strict';
import { install, text } from './helpers/fake_dom.mjs';

const WX = { place: 'Springfield', units: 'F', sunset: '6:02 PM', alerts: [],
  now: { temp: 61, feels: 59, sky: 'Partly cloudy', icon: 'partly-day', wind: 8, gusts: 9, humidity: 40, uv: 3 },
  hours: [{ label: '3 PM', temp: 62, icon: 'partly-day', rain: 0 }],
  days: [{ date: '2026-11-05', high: 64, low: 44, sky: 'Partly cloudy', icon: 'partly-day', rain: 30 }] };

test('Weather: a failed warnings read is a notice, an unknown lamp and a source that is not ok', async () => {
  const dom = install();
  try {
    const { weatherView } = await import('../hub/static/js/weather.js');
    const v = weatherView({ weather: { ...WX, alerts: null, alerts_unread: true }, place_set: true });
    assert.equal(v.parts[0].className, 'ui-notice ui-notice--warn');
    assert.equal(v.parts[0].getAttribute('role'), 'status');
    assert.match(text(v.parts[0]), /warnings couldn't be checked/);
    const plate = v.parts.find((p) => p.className?.startsWith('ui-faceplate'));
    assert.equal(plate.querySelector('.ui-chip').className, 'ui-chip ui-chip--unknown');
    assert.equal(text(plate.querySelector('.ui-chip')), 'Warnings not checked');
    assert.equal(text(plate.querySelector('.ui-readout')), '61°', 'the forecast still shows');
    assert.deepEqual(v.sources.map((s) => [s.name, s.tone]), [['Open-Meteo', 'ok'], ['National Weather Service', 'bad']]);
  } finally { dom.uninstall(); }
});

test('Weather: a good read with no warnings draws no notice and no lamp', async () => {
  const dom = install();
  try {
    const { weatherView } = await import('../hub/static/js/weather.js');
    const v = weatherView({ weather: WX, place_set: true });
    assert.ok(!v.parts.some((p) => /ui-notice/.test(p.className || '')));
    assert.ok(!v.parts.find((p) => p.className?.startsWith('ui-faceplate')).querySelector('.ui-chip'));
  } finally { dom.uninstall(); }
});
