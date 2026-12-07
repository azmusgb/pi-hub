// Home's fixtures for the browser checks (home-say.mjs, home-finish.mjs): the hub's answers for each state Home draws, and
// the routes that serve them. Nothing here reaches the live hub, and every write is refused by the preview anyway.
export const nowSec = () => Math.floor(Date.now() / 1000);
const tel = (status = 'live', ago = 20) => ({ status, source: 'Bambuddy', observed_at: new Date(Date.now() - ago * 1000).toISOString() });
// The finish stays on today's date whatever the hour (the sentence says another day's finish by dropping its time).
const minutesLeft = () => Math.max(1, Math.min(376, Math.floor((new Date().setHours(23, 59, 0, 0) - Date.now()) / 60000) - 10));
export const printingPrinter = () => ({
  state: 'printing', progress: 45, percent: 45, left: '6 h 16 min', minutes_left: minutesLeft(),
  job_name: 'Rift10_pair70.gcode.3mf', layer_num: 506, total_layers: 1306,
  nozzle_temp: 219, nozzle_target: 220, bed_temp: 60, bed_target: 60, ams_humidity: 21, filament_type: 'PLA',
  as_of: nowSec() - 20, actions: ['pause', 'stop'], telemetry: tel('live'),
});
export const idlePrinter = () => ({
  state: 'idle', progress: 0, percent: null, detail: 'Ready for the next print.',
  nozzle_temp: 28, nozzle_target: 0, bed_temp: 25, bed_target: 0, ams_humidity: 21, filament_type: 'PLA',
  as_of: nowSec() - 20, actions: [], telemetry: tel('live'),
});

export const ASK = {
  id: 'pi:lab:hex:E-028', source: 'Print lab', tone: 'warn', kind: 'ask',
  title: 'E-028: Fix the plan', detail: 'Missing wall thickness.', as_of: new Date().toISOString(),
  more: 'outer_wall_mm: required (95.5 / 45 min per test)',
  link: '/lab?p=hex&e=E-028', action: { key: 'fix_plan', link: '/lab?p=hex&e=E-028' },
};
export const HEADS_UP = [
  { id: 'pi:Weather', source: 'Pi Hub', tone: 'warn', kind: 'heads_up', title: 'Weather',
    detail: 'Wind advisory', until: new Date(Date.now() + 7200000).toISOString(), link: '/weather', record: 'weather' },
  { id: 'pi:Raspberry Pi', source: 'Pi Hub', tone: 'warn', kind: 'heads_up', title: 'Raspberry Pi',
    detail: 'Pi 71 °C. Slowed by heat earlier.', link: '/system', record: 'pi' },
];

export const BASE_RECORDS = (printerState = 'idle') => [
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

// The ruler needs a synthetic day, not the hour the runner happens to be in. Just after midnight, the previous
// prints and releases otherwise all clamp to the first pixel, so a short mark can hide under a long one.
const TODAY_START = Date.UTC(2026, 11, 6) / 1000;
const TODAY_NOW = TODAY_START + 21 * 3600;
// The print starts at 18:00 UTC, is solid to Now and dashed past it; `lanes` can replace the default marks.
export const TODAY = (lanes = null) => {
  const start = TODAY_START, now = TODAY_NOW;
  return { day: '2026-12-06', start, end: start + 86400, now, counts: { finished: 0, failed: 0, power: 0, updates: 2 },
    lanes: lanes || [
      { id: 'printer', label: 'X2D', source: 'Bambuddy', available: true, marks: [{ start: now - 3 * 3600, end: now, until: now + 5 * 3600, kind: 'run', title: 'Rift10_pair70: Printing, 45%' }] },
      { id: 'workshop_display', label: 'Workshop display', source: "The hub's history", available: true, marks: [] },
      { id: 'pi', label: 'Raspberry Pi', source: "The hub's history", available: true, marks: [{ at: now - 7200, kind: 'warn', title: 'Low voltage seen' }] },
      { id: 'backups', label: 'Backups', source: 'Backrest', available: true, marks: [] },
      { id: 'updates', label: 'Updates', source: 'Pi Hub', available: true, marks: [{ at: now - 5 * 3600, kind: 'deployed', title: 'Pi Hub updated' }, { at: now - 2 * 3600, kind: 'deployed', title: 'Local AI updated' }] },
    ] };
};
export const lane = (id, label, source, available, marks = []) => ({ id, label, source, available, marks });
export const WEATHER = (over = {}) => ({ place: 'Home', now: { temp: 40, sky: 'Clear', raining: false }, soon: '', freeze_tonight: false, tonight_low: 38, alerts: [], ...over });

export const CASES = {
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
  // A busy day and long content (A41 D4): many prints and releases on the ruler, a long ask, a long lane name, a record with no line.
  busy_long: () => {
    const now = TODAY_NOW, marks = [], dep = [];
    for (let i = 0; i < 6; i++) marks.push({ start: now - (20 - i * 3) * 3600, end: now - (18 - i * 3) * 3600, kind: i % 3 === 2 ? 'bad' : 'ok', title: `Print number ${i + 1}: Finished` });
    marks.push({ start: now - 1800, end: now, until: now + 5 * 3600, kind: 'run', title: 'Rift10_pair70_with_a_very_long_file_name_that_keeps_going.gcode.3mf: Printing, 45%' });
    for (let i = 0; i < 14; i++) dep.push({ at: now - (i + 1) * 1500, kind: 'deployed', title: `Release ${i + 1}` });
    const long = { ...ASK, title: 'E-028: Fix the plan for the hexagonal tile test because the wall thickness is missing and the guard refuses', detail: 'Missing wall thickness in the plan, and the guard text is long enough to wrap onto a third line on a phone.' };
    return {
      printer: printingPrinter(),
      records: BASE_RECORDS('printing').concat([{ id: 'plex', state: 'idle', severity: 'ok' }]),
      needs: { count: 2, heads_up_count: 2, unread: [], items: [long, { ...ASK, id: 'pi:lab:hex:E-029', title: 'E-029: Judge it' }, ...HEADS_UP] },
      today: TODAY([lane('printer', 'X2D with a long name', 'Bambuddy', true, marks), lane('updates', 'Updates', 'Pi Hub', true, dep)]),
      want: [/^Two things need you\.$/, /^The X2D is 45% through its print/],
      askShown: true,
      badges: { home: '2', workshop: '2', system: null },
    };
  },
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
    today: TODAY([lane('printer', 'X2D', 'Bambuddy', false), lane('updates', 'Updates', 'Pi Hub', true, [{ at: TODAY_NOW - 3600, kind: 'deployed', title: 'Pi Hub updated' }])]),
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

// A print whose name wraps the mark's words to three or four lines (the live hub's, 1 Dec), as the one mark on Today.
// Not a case of its own: on `base` (printing, unless given), whose sentence and badges it keeps.
export const LONG_MARK = 'RIFT10_PAIR70_CLEAN_X2D_WITH_HBS_plate_3.gcode.3mf: Printing, 98%';
export const longMark = (base = CASES.printing()) => {
  const now = TODAY_NOW;
  return { ...base, today: TODAY([lane('printer', 'X2D', 'Bambuddy', true, [{ start: now - 3 * 3600, end: now, until: now + 3600, kind: 'run', title: LONG_MARK }])]) };
};

// Serves one case's answers to a page (a case's `today` null or `needs` null or `records` null is that route down).
export async function routeHome(page, c) {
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
}
