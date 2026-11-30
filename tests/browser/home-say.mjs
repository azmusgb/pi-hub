// A37 step 4 browser check (amendments A37 criteria 2 and 3, A40): Home says its reading, then Needs you, Today and what is fine.
// At 390 x 844, 1024 x 1366 and 1440 x 900, light and dark, across Home's states (printing with an ask, idle with an
// ask and collapsed heads-up, calm, Local AI unread, open decisions, unreadable Needs you, nothing dated yet today, a
// source down, the weather said in the sentence and listed in All systems):
//  - the h1 is .ui-say and holds "Home:" in .ui-vh for assistive tech; no purpose line is drawn;
//  - no printer plate, faceplate or button for a running print is drawn on Home (A40 D1, A39 D1);
//  - First screen (A40 acceptance): at 390 x 844 the sentence (with the printer line) and the first ask, with no other block
//    above them; at 1024 x 1366 and 1440 x 900 the same, and Today beside Needs you;
//  - All systems is one disclosure of rows (name, lamp chip) with no figure, and the fine line is one sentence;
//  - rail/tab-bar badges count asks per area and System never badges unread alerts;
//  - nothing overflows sideways and axe finds nothing serious or critical in header.top or .home-dash.
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const BASE = (args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8799').replace(/\/$/, '');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const nowSec = () => Math.floor(Date.now() / 1000);
const tel = (status = 'live', ago = 20) => ({ status, source: 'Bambuddy', observed_at: new Date(Date.now() - ago * 1000).toISOString() });
// The finish stays on today's date whatever the hour (the sentence says another day's finish by dropping its time).
const minutesLeft = () => Math.max(1, Math.min(376, Math.floor((new Date().setHours(23, 59, 0, 0) - Date.now()) / 60000) - 10));
const printingPrinter = () => ({
  state: 'printing', progress: 45, percent: 45, left: '6 h 16 min', minutes_left: minutesLeft(),
  job_name: 'Rift10_pair70.gcode.3mf', layer_num: 506, total_layers: 1306,
  nozzle_temp: 219, nozzle_target: 220, bed_temp: 60, bed_target: 60, ams_humidity: 21, filament_type: 'PLA',
  as_of: nowSec() - 20, actions: ['pause', 'stop'], telemetry: tel('live'),
});
const idlePrinter = () => ({
  state: 'idle', progress: 0, percent: null, detail: 'Ready for the next print.',
  nozzle_temp: 28, nozzle_target: 0, bed_temp: 25, bed_target: 0, ams_humidity: 21, filament_type: 'PLA',
  as_of: nowSec() - 20, actions: [], telemetry: tel('live'),
});

const ASK = {
  id: 'pi:lab:hex:E-028', source: 'Print lab', tone: 'warn', kind: 'ask',
  title: 'E-028: Fix the plan', detail: 'Missing wall thickness.',
  more: 'outer_wall_mm: required (95.5 / 45 min per test)',
  link: '/lab?p=hex&e=E-028', action: { key: 'fix_plan', link: '/lab?p=hex&e=E-028' },
};
const HEADS_UP = [
  { id: 'pi:Weather', source: 'Pi Hub', tone: 'warn', kind: 'heads_up', title: 'Weather',
    detail: 'Wind advisory', until: new Date(Date.now() + 7200000).toISOString(), link: '/weather', record: 'weather' },
  { id: 'pi:Raspberry Pi', source: 'Pi Hub', tone: 'warn', kind: 'heads_up', title: 'Raspberry Pi',
    detail: 'Pi 71 °C. Slowed by heat earlier.', link: '/system', record: 'pi' },
];

const BASE_RECORDS = (printerState = 'idle') => [
  { id: 'printer', state: printerState, severity: 'ok', detail: printerState === 'printing' ? { progress: 45, layer: 506, total_layers: 1306, job: 'Rift10_pair70' } : {},
    actions: printerState === 'printing' ? [{ name: 'pause' }, { name: 'stop' }] : [] },
  { id: 'pi', state: 'hot', severity: 'attention', headline: 'Running hot' },
  { id: 'internet', state: 'ok', severity: 'ok' },
  { id: 'adguard', state: 'blocking', severity: 'ok' },
  { id: 'pc', state: 'on', severity: 'ok' },
  { id: 'local_ai', state: 'ready', severity: 'ok' },
  { id: 'backups', state: 'ok', severity: 'ok' },
];

const pausedPrinter = () => ({ ...printingPrinter(), state: 'paused', actions: ['resume', 'stop'] });
const stalePrinter = () => ({ ...printingPrinter(), stale: true, as_of: nowSec() - 720, telemetry: tel('stale', 720) });

// The day /api/today answers with: the print from 6 PM on, solid to Now and dashed past it, and two releases. `lanes` swaps in
// others (an empty day, a lane that couldn't be read).
const TODAY = (lanes = null) => {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const start = Math.floor(d.getTime() / 1000), now = nowSec();
  return { day: d.toISOString().slice(0, 10), start, end: start + 86400, now, counts: { finished: 0, failed: 0, power: 0, updates: 2 },
    lanes: lanes || [
      { id: 'printer', label: 'X2D', source: 'Bambuddy', available: true, marks: [{ start: now - 3 * 3600, end: now, until: now + 5 * 3600, kind: 'run', title: 'Rift10_pair70: Printing, 45%' }] },
      { id: 'workshop_display', label: 'Workshop display', source: "The hub's history", available: true, marks: [] },
      { id: 'pi', label: 'Raspberry Pi', source: "The hub's history", available: true, marks: [{ at: now - 7200, kind: 'warn', title: 'Low voltage seen' }] },
      { id: 'backups', label: 'Backups', source: 'Backrest', available: true, marks: [] },
      { id: 'updates', label: 'Updates', source: 'Pi Hub', available: true, marks: [{ at: now - 5 * 3600, kind: 'deployed', title: 'Pi Hub updated' }, { at: now - 2 * 3600, kind: 'deployed', title: 'Local AI updated' }] },
    ] };
};
const lane = (id, label, source, available, marks = []) => ({ id, label, source, available, marks });
const WEATHER = (over = {}) => ({ place: 'Home', now: { temp: 40, sky: 'Clear', raining: false }, soon: '', freeze_tonight: false, tonight_low: 38, alerts: [], ...over });

const CASES = {
  printing: () => ({
    printer: printingPrinter(),
    records: BASE_RECORDS('printing'),
    needs: { count: 1, heads_up_count: 2, unread: [], items: [ASK, ...HEADS_UP] },
    want: [/^One thing needs you\.$/, /^The X2D is 45% through its print, done about /],
    askShown: true,
    badges: { home: '1', workshop: '1', system: null },
  }),
  idle_ask: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle'),
    needs: { count: 1, heads_up_count: 2, unread: [], items: [ASK, ...HEADS_UP] },
    want: [/^One thing needs you\.$/],  // the Heads up line names the advisory, so the second line does not
    summary: /^2 heads up: Wind advisory, The Pi is running hot$/,
    askShown: true,
    badges: { home: '1', workshop: '1', system: null },
  }),
  calm: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r)),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    want: [/^Nothing needs you\.$/],
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  unread_ai: () => ({
    printer: printingPrinter(),
    records: BASE_RECORDS('printing'),
    needs: { count: 0, heads_up_count: 0, unread: ['Local AI'], items: [] },
    want: [/^Nothing needs you here\.$/, /^Local AI wasn't read\.$/],
    askShown: false,
    badges: { home: null, workshop: '', system: null },
  }),
  decisions: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle'),
    needs: {
      count: 0, heads_up_count: 0, unread: [], items: [],
      decisions: { open: [
        { id: 'd1', kind: 'choice', question: 'Keep the nightly backup window?', options: ['Yes', 'No'] },
        { id: 'd2', kind: 'choice', question: 'Archive experiment E-026?', options: ['Yes', 'No'] },
      ] },
    },
    want: [/^Two decisions are waiting\.$/],
    summary: /^1 heads up: The Pi is running hot$/,
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  paused: () => ({
    printer: pausedPrinter(),
    records: BASE_RECORDS('paused'),
    needs: { count: 1, heads_up_count: 2, unread: [], items: [ASK, ...HEADS_UP] },
    want: [/^One thing needs you\.$/, /^The X2D is paused at 45%\.$/],
    askShown: true,
    badges: { home: '1', workshop: '1', system: null },
  }),
  stale: () => ({
    printer: stalePrinter(),
    records: BASE_RECORDS('printing').map((r) => (r.id === 'printer' ? { ...r, stale: true, as_of: nowSec() - 720 } : r)),
    needs: { count: 1, heads_up_count: 0, unread: [], items: [ASK] },
    want: [/^One thing needs you\.$/, /^The X2D was 45% through .* 12 min ago\.$/],
    note: /^X2D: Bambuddy isn't answering\. Last reading 12 min ago\.$/,
    askShown: true,
    badges: { home: '1', workshop: '1', system: null },
  }),
  records_down_printing: () => ({
    printer: printingPrinter(),
    records: null,
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    want: [/^Nothing needs you here\.$/, /^Pi Hub's record list wasn't read\.$/],
    askShown: false,
    badges: { home: null, workshop: '', system: null },
  }),
  down: () => ({
    printer: idlePrinter(),
    records: null,
    needs: null,
    want: [/^Couldn't read what needs you\.$/],
    askShown: false,
    badges: { home: '?', workshop: null, system: null },
  }),
  unknown_all: () => ({
    printer: idlePrinter(),
    records: ['internet', 'adguard', 'backups', 'pc', 'local_ai'].map((id) => ({ id, state: 'unknown' })),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    want: [/^Nothing needs you here\.$/, /^No system has reported lately\.$/],
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  stale_source: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r.id === 'internet' ? { ...r, stale: true, as_of: nowSec() - 3 * 3600 } : r)),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    want: [/^Nothing needs you here\.$/, /^One system hasn't reported lately\.$/],
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  nothing_dated: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r)),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    today: TODAY([lane('printer', 'X2D', 'Bambuddy', true), lane('updates', 'Updates', 'Pi Hub', true)]),
    want: [/^Nothing needs you\.$/],
    day: /^Nothing dated yet today\.$/,
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  today_down: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r)),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    today: null,
    want: [/^Nothing needs you\.$/],
    day: /^Pi Hub isn't answering$/,
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  lane_down: () => ({
    printer: printingPrinter(),
    records: BASE_RECORDS('printing'),
    needs: { count: 1, heads_up_count: 2, unread: [], items: [ASK, ...HEADS_UP] },
    today: TODAY([lane('printer', 'X2D', 'Bambuddy', false), lane('updates', 'Updates', 'Pi Hub', true, [{ at: nowSec() - 3600, kind: 'deployed', title: 'Pi Hub updated' }])]),
    want: [/^One thing needs you\.$/, /^The X2D is 45% through its print, done about /],
    day: /^X2D: Bambuddy isn't answering\.$/,
    askShown: true,
    badges: { home: '1', workshop: '1', system: null },
  }),
  weather_said: () => ({
    printer: idlePrinter(),
    records: BASE_RECORDS('idle').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r)).concat([{ id: 'weather', state: 'ok', severity: 'ok', headline: '40° Clear, high 52°' }]),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    outside: { weather: WEATHER({ freeze_tonight: true, tonight_low: 28 }) },
    want: [/^Nothing needs you\.$/, /^Freezing tonight, low 28°\.$/],
    weatherRow: false,
    askShown: false,
    badges: { home: null, workshop: null, system: null },
  }),
  weather_listed: () => ({
    printer: printingPrinter(),
    records: BASE_RECORDS('printing').map((r) => (r.id === 'pi' ? { ...r, state: 'ok', severity: 'ok' } : r)).concat([{ id: 'weather', state: 'ok', severity: 'ok', headline: '40° Clear, high 52°' }]),
    needs: { count: 0, heads_up_count: 0, unread: [], items: [] },
    outside: { weather: WEATHER({ freeze_tonight: true, tonight_low: 28 }) },
    want: [/^Nothing needs you\.$/, /^The X2D is 45% through its print, done about /],
    weatherRow: true,
    askShown: false,
    badges: { home: null, workshop: '', system: null },
  }),
};

const problems = [];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
for (const [width, height] of [[390, 844], [1024, 1366], [1440, 900]]) {
  for (const colorScheme of ['light', 'dark']) {
    for (const [name, build] of Object.entries(CASES)) {
      const c = build();
      const where = `${name} ${width}x${height} ${colorScheme}`;
      const bad = (m) => problems.push(`${where}: ${m}`);
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' });
      const page = await ctx.newPage();

      await page.route('**/api/now', (route) => route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          summary: "Everything's running", issues: [], printer: c.printer,
          pi: { temp: 71.2, mem_total_gb: 3.7, mem_free_gb: 1.7, uptime_h: 264, updates: 0 },
          network: { orbi_ms: 2.1, wan_ms: 9.4 },
        }),
      }));
      await page.route('**/api/needs', (route) => (c.needs
        ? route.fulfill({ contentType: 'application/json', body: JSON.stringify(c.needs) })
        : route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: needs down"}' })));
      await page.route('**/api/records', (route) => (c.records
        ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: c.records }) })
        : route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: records down"}' })));
      await page.route('**/api/today', (route) => (c.today === null
        ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: today down"}' })
        : route.fulfill({ contentType: 'application/json', body: JSON.stringify(c.today || TODAY()) })));
      await page.route('**/api/outside', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(c.outside || { weather: WEATHER(), calendar: null }) }));
      await page.route('**/api/alerts', (route) => route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ alerts: [{ ts: nowSec() + 100 }, { ts: nowSec() + 200 }] }),
      }));
      await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"role":"owner","name":"Owner"}' }));

      await page.goto(`${BASE}/`, { waitUntil: 'load' });
      try {
        await page.waitForSelector('#page-title.ui-say .ui-say__s', { timeout: 20000 });
      } catch {
        bad('the head never said a sentence'); await ctx.close(); continue;
      }
      await page.waitForTimeout(600);

      const seen = await page.evaluate(() => {
        const h1 = document.getElementById('page-title');
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, w: r.width, h: r.height }; };
        const badgeText = (id) => {
          const b = document.querySelector(`.ui-rail a[data-area="${id}"] .ui-rail-badge`);
          return b ? b.textContent : null;
        };
        return {
          h1s: document.querySelectorAll('h1').length,
          busy: h1.getAttribute('aria-busy'),
          name: h1.textContent.trim(),
          sentences: [...h1.querySelectorAll('.ui-say__s')].map((s) => s.textContent),
          label: box(h1.querySelector('.ui-vh')),
          h1: box(h1),
          purpose: document.getElementById('page-subtitle')?.textContent || '',
          faceplate: !!document.querySelector('.hd-plate, .home-dash .ui-faceplate'),
          order: [...document.querySelectorAll('.hd > *')].map((n) => n.className.split(' ')[0]),
          needsBox: box(document.querySelector('.hd-needs')),
          dayBox: box(document.querySelector('.hd-day')),
          dayHead: document.querySelector('.hd-day h2')?.textContent || null,
          dayText: (document.querySelector('.hd-day__note') && !document.querySelector('.hd-day__note').hidden ? document.querySelector('.hd-day__note').textContent : document.querySelector('.hd-day__down')?.textContent) || null,
          ruler: !!document.querySelector('.hd-ruler'),
          hits: [...document.querySelectorAll('.hd-ruler__hit')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
          nowLine: !!document.querySelector('.hd-ruler__now'),
          restLine: document.querySelector('.hd-rest__line')?.textContent || null,
          restRows: document.querySelectorAll('.hd-rest .hd-sys > li > a.hd-sys__row').length,
          chipsFirst: [...document.querySelectorAll('.hd-sys__row')].every((a) => a.children[0].className === 'hd-sys__name' && a.children[1].classList.contains('ui-chip')),
          weatherRow: !!document.querySelector('.hd-sys [data-row="weather"]'),
          upper: [...document.querySelectorAll('.home-dash *')].filter((n) => getComputedStyle(n).textTransform === 'uppercase').length,
          ask: document.querySelectorAll('.home-dash [data-ask-assistant]').length,
          firstAsk: box(document.querySelector('.hd-needs__list > .ui-needs .ui-need')),
          askLink: box(document.querySelector('.hd-needs__list > .ui-needs .ui-need a.ui-need__link')),
          askAction: box(document.querySelector('.hd-needs__list > .ui-needs .ui-need .ui-need__action')),
          note: document.querySelector('.hd-printer-note.ui-notice--warn')?.textContent || null,
          summary: document.querySelector('.hd-heads-up > summary')?.textContent || null,
          calm: document.querySelector('.hd')?.classList.contains('hd--calm') || false,
          needsHidden: document.querySelector('.hd-needs')?.hidden || false,
          needsText: document.querySelector('.hd-needs__list')?.textContent || '',
          figures: [...document.querySelectorAll('.home-dash .ui-row__figure')].map((f) => f.firstChild?.textContent || ''),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          badges: { home: badgeText('home'), workshop: badgeText('workshop'), system: badgeText('system') },
        };
      });

      if (seen.h1s !== 1) bad(`${seen.h1s} h1 elements`);
      if (seen.busy) bad('the head is still busy');
      if (!seen.name.startsWith('Home:')) bad(`h1 text starts with "${seen.name.slice(0, 30)}", want "Home:"`);
      if (!seen.label || seen.label.w > 1.5 || seen.label.h > 1.5) bad('.ui-vh is not visually hidden');
      if (seen.purpose) bad(`purpose line drawn: "${seen.purpose}"`);
      if (seen.sentences.length !== c.want.length || c.want.some((re, i) => !re.test(seen.sentences[i] || ''))) {
        bad(`said ${JSON.stringify(seen.sentences)}`);
      }
      if (c.summary && !c.summary.test(seen.summary || '')) bad(`Heads up line is ${JSON.stringify(seen.summary)}`);
      // A calm Needs you draws nothing (the sentence says it); anything else keeps its section.
      const calmCase = !c.askShown && c.records && !c.needs?.items?.length && !c.needs?.decisions && c.needs && !c.needs.unread?.length && !c.summary;
      if (calmCase && !(seen.calm && seen.needsHidden)) bad('calm: the Needs you section is still drawn');
      if (!calmCase && seen.needsHidden) bad('the Needs you section is hidden though it has something to say');
      if (/Nothing needs you/.test(seen.needsText)) bad(`the Needs you column repeats the sentence: ${JSON.stringify(seen.needsText)}`);
      if (seen.faceplate) bad('Home draws a printer plate or faceplate');
      if (seen.ask) bad('Home body still has an Ask the Assistant block');
      if (seen.upper) bad(`${seen.upper} element(s) in all caps`);
      if (c.note ? !c.note.test(seen.note || '') : seen.note) bad(`printer notice is ${JSON.stringify(seen.note)}`);
      if (seen.order.join() !== [...(c.note ? ['hd-printer-note'] : []), 'hd-needs', 'hd-day', 'hd-rest'].join()) bad(`Home's blocks are ${seen.order}`);
      if (seen.dayHead !== 'Today') bad(`Today's heading is ${JSON.stringify(seen.dayHead)}`);
      if (c.day ? !c.day.test(seen.dayText || '') : false) bad(`Today says ${JSON.stringify(seen.dayText)}`);
      if (c.day && seen.ruler && !c.today) bad('a ruler is drawn with nothing to put on it');
      if (!c.day && !c.today && !seen.ruler) bad('no ruler for a day with a print and releases');
      if (seen.ruler && !seen.nowLine) bad('the ruler has no Now line');
      for (const [w, ht] of seen.hits) if (w < 44 || ht < 44) bad(`a mark is ${w}x${ht}, under the 44 px target`);
      if (c.records && !seen.restLine) bad('no fine line');
      if (c.records && seen.restLine && /Pi\b/.test(seen.restLine) && c.records.some((r) => r.id === 'pi' && r.severity === 'attention')) bad(`the fine line repeats the Pi, which is a Need: ${seen.restLine}`);
      const listed = c.records ? c.records.filter((r) => !r.id.startsWith('release:') && !(c.weatherRow === false && r.id === 'weather')).length : 0;
      if (c.records && seen.restRows !== listed) bad(`All systems has ${seen.restRows} rows, want ${listed} (the weather is listed once, or in the sentence)`);
      if (!seen.chipsFirst) bad('an All systems row is not name then lamp chip');
      if (c.weatherRow !== undefined && seen.weatherRow !== c.weatherRow) bad(`the weather is ${seen.weatherRow ? 'listed' : 'not listed'} in All systems, want ${c.weatherRow ? 'listed' : 'not listed'}`);
      if (c.weatherRow !== undefined && seen.sentences.join(' ').includes('Freezing') === c.weatherRow) bad(`the weather is ${c.weatherRow ? 'also said' : 'not said'} in the sentence`);
      for (const f of seen.figures) bad(`a figure ${JSON.stringify(f)} in a row`);
      if (seen.overflow > 0) bad(`overflows sideways by ${seen.overflow}px`);

      for (const [area, wantBadge] of Object.entries(c.badges)) {
        if (seen.badges[area] !== wantBadge) bad(`badge(${area}) is ${JSON.stringify(seen.badges[area])}, want ${JSON.stringify(wantBadge)}`);
      }

      // First screen (A40 acceptance): the sentence with its printer line, then the first ask, nothing else above them.
      if (seen.h1.bottom > height) bad(`sentence ends at ${Math.round(seen.h1.bottom)}px, below ${height}px`);
      if (c.askShown && (!seen.firstAsk || seen.firstAsk.bottom > height)) bad(`first ask ends at ${Math.round(seen.firstAsk?.bottom || 0)}px, below ${height}px`);
      if (c.askShown && width === 390 && seen.askLink.h < 44) bad(`phone first ask link height ${Math.round(seen.askLink?.h || 0)}px < 44px`);
      if (c.askShown && seen.needsBox.top < seen.h1.bottom) bad('Needs you starts above the sentence');
      if (width === 390 && !seen.needsHidden && seen.dayBox.top < seen.needsBox.bottom - 1) bad('on a phone Today is beside Needs you, not after it');
      if (width >= 1024 && !seen.needsHidden && Math.abs(seen.dayBox.top - seen.needsBox.top) > 1) bad(`on a wide screen Today (top ${Math.round(seen.dayBox.top)}) is not beside Needs you (top ${Math.round(seen.needsBox.top)})`);

      const axe = await new AxeBuilder({ page }).include('header.top').include('.home-dash').analyze();
      for (const v of axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact))) {
        bad(`axe ${v.id} (${v.nodes.length}): ${v.nodes[0]?.target}`);
      }
      await page.screenshot({ path: `${OUT}home-say-${name}-${width}-${colorScheme}.png` });
      await ctx.close();
    }
  }
}
// A failed refresh after a good load (the hub stops answering): Home keeps what it drew, and no lamp keeps its live look.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const c = CASES.printing();
  const bad = (m) => problems.push(`failed refresh: ${m}`);
  await page.route('**/api/now', (route) => (globalThis.hubDown ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: down"}' })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify({ summary: "Everything's running", issues: [], printer: c.printer, pi: {}, network: {} }) })));
  await page.route('**/api/needs', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(c.needs) }));
  await page.route('**/api/records', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: c.records }) }));
  await page.route('**/api/today', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(TODAY()) }));
  await page.route('**/api/outside', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ weather: WEATHER(), calendar: null }) }));
  await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"role":"owner","name":"Owner"}' }));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForSelector('.hd-sys', { state: 'attached', timeout: 20000 });
  const live = () => page.evaluate(() => ({ live: document.querySelectorAll('.hd-sys .ui-chip--live').length, ok: document.querySelectorAll('.hd-sys .ui-chip--ok').length,
    read: document.querySelector('.hd')?.dataset.read || null, line: document.querySelector('.hd-rest__line')?.textContent || '' }));
  const before = await live();
  if (before.live !== 1) bad(`${before.live} live lamps while the read is good, want 1`);
  globalThis.hubDown = true;
  await page.waitForFunction(() => document.querySelector('.hd')?.dataset.read === 'failed', null, { timeout: 25000 }).catch(() => bad('Home never marked the failed refresh'));
  const after = await live();
  if (after.live || after.ok) bad(`after the failed read ${after.live} lamps are live and ${after.ok} say fine`);
  if (!/^Couldn't refresh/.test(after.line)) bad(`the fine line says ${JSON.stringify(after.line)}`);
  const day = await page.evaluate(() => ({ note: document.querySelector('.hd-day__note')?.textContent || '', hidden: document.querySelector('.hd-day__note')?.hidden }));
  if (day.hidden || !/^Couldn't refresh\. This is the day as last read\.$/.test(day.note)) bad(`Today after the failed read says ${JSON.stringify(day)}`);
  await page.screenshot({ path: `${OUT}home-say-failed-refresh-390-dark.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); console.error(`\n${problems.length} problem(s)`); process.exit(1); }
console.log(`home-say: ${Object.keys(CASES).length} states x 3 sizes x 2 schemes, no problems`);
