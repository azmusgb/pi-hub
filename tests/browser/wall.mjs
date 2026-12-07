// Wall display browser check (wall fits any screen, 26 Oct): the wall at phone, tablet, laptop, TV and portrait-monitor
// sizes. Fails on horizontal scrolling anywhere, vertical scrolling from tablet size up, a clock that wraps, a control
// under 44 px, a missing Needs you tile, Needs you out of a phone's first screen, the printer tile not getting the most
// room while it prints, serious/critical axe findings, or Home not listing a need the wall's "more on Home" link leaves out.
// On a one-screen size it also fails when Needs you scrolls in its tile or cuts a row off, when the camera leaves the
// printer tile, or when rows were dropped before the next hours and the Favourite controls stepped aside.
// Usage (from the Mac): cd tests/browser && npm install && npx playwright install chromium
//   node wall.mjs http://127.0.0.1:8131 --stub [--shots=DIR]   (stubbed data: idle, printing and night)
//   node wall.mjs http://10.0.0.80                              (the Pi's live data, read only)
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const BASE = args.find((a) => !a.startsWith('--')) || 'http://10.0.0.80';
const STUB = args.includes('--stub');
const SHOTS = (args.find((a) => a.startsWith('--shots=')) || '').slice(8) || new URL('./out/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

export const SIZES = [
  ['phone', 390, 844], ['phone-land', 844, 390], ['ipad-port', 820, 1180], ['ipad-land', 1180, 820],
  ['laptop', 1280, 800], ['tv1080', 1920, 1080], ['portrait-screen', 1080, 1920],
];
// One screen, no scrolling: 768 px or more on the short side, or landscape 1024 × 700 and up.
const fits = (w, h) => (Math.min(w, h) >= 768) || (w >= 1024 && h >= 700 && w > h);

// ---- Stubbed data (only with --stub): the shapes the hub's APIs return, with made-up values.
const HOURS = ['10 AM', '11 AM', '12 PM', '1 PM', '2 PM', '3 PM', '4 PM', '5 PM'].map((label, i) => ({
  time: `2026-10-26T${String(10 + i).padStart(2, '0')}:00`, label, temp: 58 + i, rain: i === 5 ? 20 : 0, icon: i === 5 ? 'partly-day' : 'clear-day' }));
const OUTSIDE = {
  weather: { place: 'Home', units: 'F', now: { temp: 64, feels: 62, sky: 'Clear', icon: 'clear-day', raining: false },
    hours: HOURS, days: [{ high: 71, low: 52, sunrise: '7:12 AM', sunset: '6:05 PM' }], soon: '', alerts: [] },
  calendar: [{ title: 'Bins out', all_day: true, start: 1793000000 }, { title: 'Dentist', all_day: false, start: 1793034000 }],
};
const NETWORK = { status: 'ok', orbi_ms: 1.7, att_ms: 2.1, wan_ms: 9.3, dns_ms: 28.9, win_ms: 2.8, printer_ms: 2.9, orbi_down_mbps: 85, orbi_up_mbps: 4.2 };
const PRINTERS = {
  idle: { state: 'idle', headline: 'Ready', detail: 'Ready for next print', nozzle_temp: 27, bed_temp: 24, ams_humidity: 43, actions: [] },
  printing: { state: 'printing', progress: 62, headline: 'Printing, 62%', left: '41 min', minutes_left: 41, nozzle_temp: 210, nozzle_target: 210,
    bed_temp: 60, bed_target: 60, ams_humidity: 43, layer_num: 93, total_layers: 150, job_name: 'hex-tile_E-022.gcode.3mf', actions: ['pause'] },
};
const now = (printer) => ({ status_available: true, summary: 'All good at home', issues: [], printer, network: NETWORK,
  movies: { tone: 'ok' }, home: { tone: 'ok' }, workshop: { display: 'On' }, pi: { tone: 'ok' }, reminders: [], setup_left: null });
// A bedroom lamp listed first: the Workshop card must still find the Workshop room's light, not "any light".
const HOME = { connected: true, favourites: ['light-1'], accessories: [
  { id: 'lamp-1', name: 'Govee Lamp', kind: 'light', room: 'Bedroom', on: false },
  { id: 'light-1', name: 'Workshop Light', kind: 'light', room: 'Workshop', on: true, brightness: 100 }] };
// The house as the owner's has it: one favourite lamp outside the workshop, so the house column carries the taller
// Favourite controls tile (the Workshop light card above is short, and hid a Needs you tile that scrolled, 19 Nov).
const HOME_FAVOURITE = { connected: true, favourites: ['lamp-1'], accessories: [
  { id: 'lamp-1', name: 'Floor Lamp', kind: 'light', room: 'Bedroom', on: false, brightness: 52 }] };
const NEEDS = { count: 0, unread: [], items: [
  // A long detail (the print lab's judging steps, 28 Oct) must cut off, not widen the page.
  { source: 'Bambuddy', tone: 'attention', title: 'Judge the print', detail: 'Look at: fronts under one low side light, ruler on the face: count the ridges and note their heights from the bed; then twist each pair apart by hand. Photos help.', link: 'tool:bambuddy' },
  ...[1, 2, 3].map((n) => ({ source: 'Printer', tone: 'warn', title: `Extra thing ${n}`, detail: 'Filler to pass the five-item cap.', link: '/workshop' })),
  { source: 'Printer', tone: 'attention', title: 'Clear the plate', detail: 'Finished hex-tile E-021 · 1 h 4 min', link: '/workshop' },
  { source: 'Local AI', tone: 'warn', title: 'Approve the E-023 print', detail: 'The lab has a new experiment ready for the X2D.', link: '/workshop' },
  { source: 'Pi Hub', tone: 'warn', title: 'Sixth', detail: 'x', link: '/' }, { source: 'Pi Hub', tone: 'warn', title: 'Seventh', detail: 'x', link: '/' }] };
NEEDS.count = NEEDS.items.length;
const FEW = { count: 2, unread: [], items: NEEDS.items.slice(0, 2) };
const CAMERA_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#2b2f36"/><stop offset="1" stop-color="#101216"/></linearGradient></defs>
  <rect width="1280" height="720" fill="url(#g)"/><path d="M180 600 L1100 600 L980 420 L300 420 Z" fill="#3a3f47"/>
  <g fill="#c9a24a"><rect x="560" y="470" width="70" height="50" rx="6"/><rect x="650" y="470" width="70" height="50" rx="6"/></g>
  <rect x="600" y="230" width="90" height="140" rx="8" fill="#5a5f68"/><path d="M630 370 l15 40 l15 -40 Z" fill="#9aa0a8"/></svg>`;

async function stub(page, printer, needs = NEEDS, camera = true, home = HOME) {
  const json = (body) => (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/now', json(now(PRINTERS[printer])));
  await page.route('**/api/outside', json(OUTSIDE));
  await page.route('**/api/home', json(home));
  await page.route('**/api/camera', json(camera ? { ok: true, source: 'Pi' } : { ok: false }));
  await page.route('**/api/needs', json(needs));
  await page.route('**/api/camera.jpg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: CAMERA_SVG }));
}

const problems = [];
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const runs = STUB
  ? [...SIZES.map(([n, w, h]) => ({ n, w, h, printer: 'idle', at: '2026-10-26T12:48:00', shot: `after-${n}` })),
     ...SIZES.map(([n, w, h]) => ({ n, w, h, printer: 'printing', at: '2026-10-26T12:48:00', shot: n === 'tv1080' ? 'after-tv1080-printing' : null })),
     { n: 'tv1080', w: 1920, h: 1080, printer: 'printing', at: '2026-10-26T22:48:00', shot: 'after-tv1080-night' },
     { n: 'laptop', w: 1280, h: 800, printer: 'idle', at: '2026-10-26T12:48:00', shot: 'after-laptop-all-clear', clear: true },
     ...SIZES.map(([n, w, h]) => ({ n, w, h, printer: 'printing', at: '2026-10-26T12:48:00', noCamera: true, shot: n === 'tv1080' || n === 'phone' ? `after-${n}-no-camera` : null })),
     // The desk layout (an iPad at the desk, 28 Oct): both orientations, printing and idle.
     ...SIZES.filter(([n]) => n.startsWith('ipad')).flatMap(([n, w, h]) => ['printing', 'idle'].map((printer) =>
       ({ n, w, h, printer, desk: true, at: '2026-10-26T12:48:00', shot: `after-desk-${n}-${printer}` }))),
     // A full Needs you list beside the Favourite controls tile, printing: the one-screen sizes.
     ...SIZES.filter(([, w, h]) => fits(w, h)).map(([n, w, h]) => ({ n, w, h, printer: 'printing', favourite: true, at: '2026-10-26T12:48:00', shot: `after-${n}-favourite` })),
     // Two needs fit beside the Favourite controls once the next hours step aside: the controls stay.
     ...SIZES.filter(([, w, h]) => fits(w, h)).map(([n, w, h]) => ({ n, w, h, printer: 'printing', favourite: true, few: true, at: '2026-10-26T12:48:00', shot: n === 'ipad-land' ? 'after-ipad-land-favourite-few' : null }))]
  : SIZES.map(([n, w, h]) => ({ n, w, h, printer: null, shot: `live-${n}` }));

for (const run of runs) {
  const { n, w, h } = run;
  const where = `${run.desk ? 'desk ' : ''}${n} ${w}x${h}${run.printer ? ` ${run.printer}` : ''}${run.clear ? ' all clear' : ''}${run.shot?.endsWith('night') ? ' night' : ''}${run.noCamera ? ' no camera' : ''}${run.favourite ? ' favourite controls' : ''}${run.few ? ' two needs' : ''}`;
  const list = run.few ? FEW : NEEDS;
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  if (run.at) await page.clock.setFixedTime(new Date(run.at));
  if (STUB) await stub(page, run.printer, run.clear ? { count: 0, items: [], unread: [] } : list, !run.noCamera, run.favourite ? HOME_FAVOURITE : HOME);
  await page.goto(`${BASE}/wall${run.desk ? '?layout=desk' : ''}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.wall-board[data-printing]', { timeout: 15000 }).catch(() => problems.push(`${where}: the wall never loaded`));
  await page.waitForTimeout(400);

  const m = await page.evaluate(() => {
    const doc = document.documentElement;
    const r = (s) => document.querySelector(s)?.getBoundingClientRect();
    const time = document.querySelector('.wall-time');
    const fs = time ? parseFloat(getComputedStyle(time).fontSize) : 0;
    const small = [...document.querySelectorAll('.wall-board a, .wall-board button')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height > 0)
      .map((e) => ({ text: e.textContent.trim().slice(0, 30), h: e.getBoundingClientRect().height, wraps: e.scrollWidth > e.clientWidth + 1 }))
      .filter((x) => x.h < 44 || x.wraps);
    const area = (s) => { const b = r(s); return b ? b.width * b.height : 0; };
    return {
      sw: doc.scrollWidth, sh: doc.scrollHeight, iw: innerWidth, ih: innerHeight,
      // The one-screen board hides its overflow, so a tile pushed off the bottom doesn't scroll: measure the tiles.
      // Tiles that overlap (a long Needs you list running under the card below it).
      overlaps: (() => { const t = [...document.querySelectorAll('.wall-board > *, .wall-house > *')].filter((e) => e.checkVisibility() && !e.classList.contains('wall-house'))
        .map((e) => ({ c: e.className.split(' ')[0], b: e.getBoundingClientRect() }));
        return t.flatMap((x, i) => t.slice(i + 1).filter((y) => x.b.left < y.b.right - 1 && y.b.left < x.b.right - 1 && x.b.top < y.b.bottom - 1 && y.b.top < x.b.bottom - 1)
          .map((y) => `${x.c} ${Math.round(x.b.top)}–${Math.round(x.b.bottom)} / ${y.c} ${Math.round(y.b.top)}–${Math.round(y.b.bottom)}`)); })(),
      // The picture's box (a printer tile that stopped stretching left the camera a sliver on the idle desk).
      cam: (() => { const b = document.querySelector('.kiosk-cam-img')?.closest('.kiosk-cam-container')?.getBoundingClientRect(); return b ? { w: b.width, h: b.height } : null; })(),
      lowest: Math.max(...[...document.querySelectorAll('.wall-board > *')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().bottom)),
      clockH: time ? time.getBoundingClientRect().height : 0, clockFs: fs, clockText: time?.textContent,
      needs: !!document.querySelector('.wall-needs .wall-needs-head h2'),
      // Needs you shows whole rows or none: nothing scrolled out of its tile, the "more" link included.
      needsBox: (() => { const t = document.querySelector('.wall-needs'); if (!t) return null; const b = t.getBoundingClientRect();
        const out = (e) => { const x = e.getBoundingClientRect(); return x.top < b.top - 1 || x.bottom > b.bottom + 1; };
        const more = t.querySelector('.ui-needs__more');
        return { client: t.clientHeight, scroll: t.scrollHeight, cut: [...t.querySelectorAll('.ui-need')].filter(out).length, moreCut: !!more && out(more) }; })(),
      // The picture stays inside the printer tile (a starved tile let it run over the tile below).
      camOut: (() => { const c = document.querySelector('.kiosk-cam-img')?.closest('.kiosk-cam-container'), t = document.querySelector('.wall-print');
        return c && t ? Math.round(c.getBoundingClientRect().bottom - t.getBoundingClientRect().bottom) : 0; })(),
      needItems: document.querySelectorAll('.wall-needs .ui-need').length,
      needMore: document.querySelector('.wall-needs .ui-needs__more a')?.textContent.trim() ?? null,
      aside: document.querySelector('.wall-board')?.dataset.aside ?? '',
      favourites: !!document.querySelector('.home-favourites')?.checkVisibility(),
      needEmpty: !!document.querySelector('.wall-needs .ui-needs__empty'),
      needTool: [...document.querySelectorAll('.wall-needs a.ui-need__link[target=_blank]')].map((a) => a.href),
      needInternal: [...document.querySelectorAll('.wall-needs a.ui-need__link:not([target])')].every((a) => a.hasAttribute('data-link')),
      allClear: document.querySelector('.wall-needs-status')?.textContent === 'All clear',
      needsBottom: r('.wall-needs-head')?.bottom ?? Infinity, headBottom: r('.wall-head')?.bottom ?? Infinity,
      weather: !!document.querySelector('.wall-weather .wall-temp'),
      small,
      areas: { print: area('.wall-print'), needs: area('.wall-needs'), house: area('.wall-house') },
      tops: { needs: r('.wall-needs')?.top, print: r('.wall-print')?.top, house: r('.wall-house')?.top },
      camNone: document.querySelector('.kiosk-cam-none') ? r('.kiosk-cam-container')?.height : null,
      light: document.querySelector('.kiosk-light-name strong')?.textContent ?? null,
      layer: (() => { const s = document.querySelector('.kiosk-sub .nowrap'); return s ? { text: s.textContent, lines: s.getClientRects().length } : null; })(),
      // Would one more Needs you row fit? Tried last, with a copy of the last row, and taken out again.
      oneMoreFits: (() => { const t = document.querySelector('.wall-needs'), rows = t?.querySelectorAll('.ui-need'), print = document.querySelector('.wall-print');
        if (!rows?.length) return null;
        const extra = rows[rows.length - 1].cloneNode(true); rows[rows.length - 1].after(extra);
        const cam = document.querySelector('.kiosk-cam-img')?.closest('.kiosk-cam-container')?.getBoundingClientRect();
        const ok = t.scrollHeight <= t.clientHeight + 1 && (!cam || (cam.height >= 140 && cam.bottom <= print.getBoundingClientRect().bottom + 1));
        extra.remove(); return ok; })(),
    };
  });
  if (m.sw > m.iw) problems.push(`${where}: scrolls sideways (${m.sw} > ${m.iw})`);
  if (fits(w, h) && m.sh > m.ih) problems.push(`${where}: scrolls down (${m.sh} > ${m.ih}) on a one-screen size`);
  for (const o of m.overlaps) problems.push(`${where}: tiles overlap (${o})`);
  if (STUB && !run.noCamera && m.cam && (m.cam.h < 140 || m.cam.w < 0.3 * w)) problems.push(`${where}: the camera is only ${Math.round(m.cam.w)}×${Math.round(m.cam.h)}`);
  if (fits(w, h) && m.lowest > m.ih + 1) problems.push(`${where}: a tile runs off the bottom (${Math.round(m.lowest)} > ${m.ih})`);
  if (!m.clockText || m.clockH > m.clockFs * 1.3) problems.push(`${where}: the clock "${m.clockText}" wraps (${Math.round(m.clockH)} px at ${m.clockFs} px)`);
  if (!m.needs) problems.push(`${where}: no Needs you tile`);
  if (fits(w, h) && m.needsBox) {
    if (m.needsBox.scroll > m.needsBox.client + 1) problems.push(`${where}: Needs you scrolls inside its tile (${m.needsBox.client} px for ${m.needsBox.scroll} px of list)`);
    if (m.needsBox.cut) problems.push(`${where}: ${m.needsBox.cut} of ${m.needItems} Needs you rows are cut off`);
    if (m.needsBox.moreCut) problems.push(`${where}: the "more on Home" link is cut off`);
  }
  if (m.camOut > 1) problems.push(`${where}: the camera runs ${m.camOut} px out of the printer tile`);
  if (run.clear && !m.allClear) problems.push(`${where}: Needs you doesn't say All clear when nothing needs you`);
  if (STUB && run.clear && !m.needEmpty) problems.push(`${where}: no kit empty state when nothing needs you`);
  if (STUB && !run.clear) {
    // Five rows, or on a one-screen size too tight for five: fewer whole rows, but only after the next hours and the
    // Favourite controls have stepped aside, and only as few as it takes (the owner's order, 21 Nov).
    const full = Math.min(5, list.items.length), left = list.items.length - m.needItems;
    const trimmed = fits(w, h) && m.needItems >= 1 && m.needItems < full;
    if (m.needItems !== full && !trimmed) problems.push(`${where}: ${m.needItems} .ui-need items (want exactly ${full} of ${list.items.length})`);
    if (trimmed && m.aside !== 'extra house') problems.push(`${where}: Needs you rows were dropped (${m.needItems} of ${full}) before the next hours and the Favourite controls stepped aside ("${m.aside}")`);
    if (trimmed && m.oneMoreFits) problems.push(`${where}: Needs you shows ${m.needItems} rows where ${m.needItems + 1} fit`);
    if (left > 0 && !m.needMore) problems.push(`${where}: no "more on Home" link`);
    else if (left > 0 && m.needMore !== `${left} more on Home`) problems.push(`${where}: ${m.needItems} of ${list.items.length} rows shown, but the link says "${m.needMore}"`);
    else if (left <= 0 && m.needMore) problems.push(`${where}: a "${m.needMore}" link with nothing more to show`);
    // The owner's house, a full list: all five rows show, the Favourite controls stepping aside where they must.
    // They stay where there is room: beside two needs, and on the tall portrait screen whatever the list.
    if (run.favourite && fits(w, h) && m.needItems !== full) problems.push(`${where}: ${m.needItems} rows beside the Favourite controls tile (want ${full}: the controls step aside first)`);
    if (run.favourite && (run.few || n === 'portrait-screen') && !m.favourites) problems.push(`${where}: the Favourite controls stepped aside though the list fits beside them`);
    if (m.needTool.length !== 1 || new URL(m.needTool[0]).origin === new URL(BASE).origin) problems.push(`${where}: tool: link didn't resolve to the gate address (${m.needTool})`);
    if (!m.needInternal) problems.push(`${where}: an internal need link lacks data-link`);
  }
  if (STUB && !m.weather) problems.push(`${where}: no weather`);
  if (STUB && !run.favourite && m.light !== 'Workshop Light') problems.push(`${where}: the Workshop card shows "${m.light}", not the Workshop Light`);
  if (m.needsBottom > m.ih || m.headBottom > m.ih) problems.push(`${where}: clock, weather or Needs you below the first screen`);
  for (const s of m.small) problems.push(`${where}: control "${s.text}" is ${Math.round(s.h)} px tall${s.wraps ? ' and its label wraps' : ''}`);
  if (run.printer === 'printing') {
    const { print, needs, house } = m.areas;
    const wide = w > h && w >= 1000 && h >= 500;
    // The printer is largest for its picture; with no picture it is only as tall as its words.
    if (wide && !run.noCamera && print < Math.max(needs, house)) problems.push(`${where}: the printer tile isn't the largest while printing`);
    if (w < h && !(m.tops.print > m.tops.needs && m.tops.print < m.tops.house)) problems.push(`${where}: the printer isn't first after Needs you while printing`);
  }
  if (run.printer === 'printing' && STUB && (!m.layer || m.layer.lines !== 1)) problems.push(`${where}: "${m.layer?.text}" breaks across lines`);
  if (run.noCamera && !(m.camNone > 0 && m.camNone <= 140)) problems.push(`${where}: no picture, but the camera box is ${Math.round(m.camNone ?? 0)} px tall`);
  if (run.shot) {
    const axe = await new AxeBuilder({ page }).exclude('.kiosk-cam-img').analyze();
    for (const v of axe.violations.filter((v) => ["serious", "critical"].includes(v.impact))) problems.push(`${where}: axe ${v.id} (${v.nodes.map((x) => x.target.join(" ")).join(", ")})`);
    await page.screenshot({ path: `${SHOTS}/${run.shot}.png` });
  }
  await ctx.close();
}
if (STUB) {  // The wall shows five and links "N more on Home": Home (amendment A8, no cap) must list every one of them.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await stub(page, 'idle');
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.hd-needs .ui-need', { timeout: 15000 }).catch(() => problems.push('home: no Needs you list'));
  const titles = await page.locator('.hd-needs .ui-need__title').allTextContents();
  const missing = NEEDS.items.map((i) => i.title).filter((t) => !titles.includes(t));
  if (missing.length) problems.push(`home: Needs you lists ${titles.length} items and lacks ${missing.length} of the wall's ${NEEDS.items.length} (${missing.join(', ')})`);
  await ctx.close();
}
if (STUB) {  // A46: real feed count (asks only), classification, safe action and viewport before cap.
  const heads = Array.from({ length: 5 }, (_, i) => ({
    id: `a46-note-${i}`, source: 'Pi Hub', kind: 'heads_up', tone: 'attention', title: `Fixture heads up ${i}`, detail: 'Informational status.', link: '/workshop',
  }));
  const makeAsk = (id, title, record) => ({
    id, source: 'Pi Hub', kind: 'ask', tone: 'warn', title, record, detail: 'Review pending item.', link: '/network', action: { key: 'open_network', link: '/network' },
  });
  const first = makeAsk('a46-first', 'Fixture actionable ask', 'internet');
  const second = makeAsk('a46-second', 'Second actionable ask', 'adguard');
  const stale = makeAsk('a46-stale', 'Stale ask', 'pi');
  const unknown = makeAsk('a46-unknown', 'Unknown ask', 'hub');
  const records = [
    { id: 'internet', state: 'down' }, { id: 'adguard', state: 'not_answering' },
    { id: 'pi', state: 'hot', stale: true }, { id: 'hub', state: 'unknown' },
  ];
  const scenarios = [
    // 1180 x 820 is a one-screen size too tight for five rows: the tile is fitted to four (the owner's order, 21 Nov),
    // so the ask must lead before the fit as well as before the cap, and the link counts what the fit left out.
    { name: 'tablet', width: 1180, height: 820, items: [...heads, first], expected: [first, ...heads], overflow: true, shown: 4 },
    { name: 'TV', width: 1920, height: 1080, items: [...heads, first], expected: [first, ...heads], overflow: true, shown: 5 },
    { name: 'stable groups', width: 1920, height: 1080, items: [stale, ...heads, first, unknown, second], expected: [first, second, stale, ...heads, unknown] },
    { name: 'no current asks', width: 1920, height: 1080, items: [...heads, stale, unknown], expected: [...heads, stale, unknown] },
    { name: 'desk', width: 1180, height: 820, items: [...heads, first], expected: [...heads, first], desk: true },
    { name: 'custom opt-out', width: 1180, height: 820, items: [first], custom: true },
  ];
  for (const v of scenarios) {
    const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date('2026-10-26T12:48:00'));
    if (v.custom) await page.addInitScript(() => {
      localStorage.setItem('pi_wall_view', 'custom');
      localStorage.setItem('pi_wall_custom', JSON.stringify({ hero: 'printer', side: ['extra', 'controls'] }));
    });
    await page.route('**/*', (r) => new URL(r.request().url()).origin !== new URL(BASE).origin || r.request().method() !== 'GET' ? r.abort() : r.continue());
    const snapshot = { count: v.items.filter((i) => i.kind === 'ask').length, heads_up_count: heads.length, unread: [], items: v.items };
    await stub(page, 'idle', snapshot, false);
    await page.route('**/api/records', (r) => r.fulfill({ json: { records } }));
    await page.goto(`${BASE}/wall${v.desk ? '?layout=desk' : ''}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.wall-board[data-printing]');
    const tile = page.locator('.wall-needs');
    if (v.custom) {
      if (await tile.isVisible()) problems.push('A46 custom opt-out: Needs you is visible');
    } else {
      const actual = await tile.locator('.ui-need__title').allTextContents();
      const expected = v.expected.slice(0, v.shown ?? 5).map((item) => item.title);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) problems.push(`A46 ${v.name}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
      if (v.overflow) {
        const lead = tile.locator('.ui-need a').first();
        const action = (await lead.locator('.ui-need__action').allTextContents())[0];
        const href = await lead.getAttribute('href');
        const visible = await lead.evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; });
        if (!visible || action !== 'Open Network' || new URL(href || '/', BASE).pathname !== '/network') problems.push(`A46 ${v.name}: the lead link/action is missing, changed or out of view`);
        const label = `${v.items.length - v.shown} more on Home`;
        const more = tile.getByRole('link', { name: label, exact: true });
        if (!(await more.isVisible())) problems.push(`A46 ${v.name}: incorrect overflow (want "${label}")`);
        else {
          await more.focus();
          if (!(await more.evaluate((e) => document.activeElement === e))) problems.push(`A46 ${v.name}: overflow takes no focus`);
          await page.keyboard.press('Enter');
          if (new URL(page.url()).pathname !== '/') problems.push(`A46 ${v.name}: overflow keyboard link does not reach Home`);
        }
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(problems.length ? problems.join('\n') : `All ${runs.length} wall views pass.${STUB ? " A46: 6 additional fixture scenarios pass." : ""}`);
process.exit(problems.length ? 1 : 0);
