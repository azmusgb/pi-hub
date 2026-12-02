// Refreshes keep what the reader is doing (A41 D3, extended): three cases the home-finish check does not reach.
//  1. HOLD: a scroll with no wheel, touch or key event (a scrollbar drag, find-in-page, an anchor jump, a screen reader) while a
//     refresh is in flight is the reader's move; the refresh must not scroll the page back to where it started.
//  2. DEVICES FOCUS: focus on a tile's own control survives a failed read and the good read that follows it.
//  3. OPEN DETAILS: a Needs-you row's opened "Details" stays open through a failed read and recovery.
// Usage (from the Mac): python3 preview.py --port 8941 &  then  node refresh-keep.mjs [base-url]
import { chromium } from 'playwright';
import { CASES, routeHome } from './home-fixtures.mjs';

const BASE = (process.argv.slice(2).find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8799').replace(/\/$/, '');
const browser = await chromium.launch();
const problems = [];
const poke = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));  // the page's own "refresh now" trigger

async function devicesPage(width, handler) {
  const ctx = await browser.newContext({ viewport: { width, height: 500 }, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const accessories = Array.from({ length: 24 }, (_, i) => ({ id: `a${i}`, name: `Lamp ${i}`, kind: 'light', on: i % 2 === 0, control: 'On', reachable: true, room: 'Hall' }));
  const gate = { mode: 'ok', release: null };
  await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"role":"owner","name":"Owner"}' }));
  await page.route('**/api/needs', (route) => route.fulfill({ contentType: 'application/json', body: '{"needs":[]}' }));
  await page.route('**/api/laundry', (route) => route.fulfill({ contentType: 'application/json', body: '{"configured":false}' }));
  await page.route('**/api/home', async (route) => {
    if (gate.mode === 'down') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: down"}' });
    if (gate.mode === 'hold') await new Promise((r) => { gate.release = r; });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ connected: true, accessories, favourites: [] }) });
  });
  await page.goto(`${BASE}/devices`, { waitUntil: 'load' });
  await page.waitForSelector('.page-devices .tile', { timeout: 20000 });
  await page.waitForTimeout(1200);
  try { await handler(page, gate); } finally { await ctx.close(); }
}

// 1. HOLD
for (const width of [390, 1366]) {
  const bad = (m) => problems.push(`hold (/devices ${width}): ${m}`);
  await devicesPage(width, async (page, gate) => {
    await page.evaluate(() => { document.querySelectorAll('.page-devices .tile-main')[12].focus({ preventScroll: true }); window.scrollTo(0, 200); });
    await page.waitForTimeout(200);
    gate.mode = 'hold';
    await poke(page);
    await page.waitForFunction(() => document.querySelector('.page-devices')?.closest('[aria-busy="true"]') || document.querySelector('[aria-busy="true"]'), null, { timeout: 5000 }).catch(() => bad('the refresh never started'));
    await page.evaluate(() => window.scrollTo(0, 400));  // no wheel, touch, key or pointer event: only a scroll
    await page.waitForTimeout(300);
    const y0 = await page.evaluate(() => window.scrollY);
    gate.mode = 'ok';
    gate.release?.();
    await page.waitForFunction(() => document.querySelector('[aria-busy="false"]'), null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    const y1 = await page.evaluate(() => window.scrollY);
    if (y0 !== 400) bad(`the test could not scroll to 400 (scrollY ${y0})`);
    else if (Math.abs(y1 - y0) > 1) bad(`a refresh scrolled the page back: scrollY ${y0} before the answer, ${y1} after`);
  });
}

// 2. DEVICES FOCUS
for (const width of [390, 1366]) {
  const bad = (m) => problems.push(`focus (/devices ${width}): ${m}`);
  await devicesPage(width, async (page, gate) => {
    const id = () => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? `${a.tagName} ${a.getAttribute('aria-label') || a.textContent.trim().slice(0, 30)}` : 'none'; });
    await page.evaluate(() => { document.querySelectorAll('.page-devices .tile-main')[12].focus({ preventScroll: true }); window.scrollTo(0, 200); });
    const spot = await id();
    gate.mode = 'down'; await poke(page);
    await page.waitForFunction(() => !document.querySelector('.page-notice')?.hidden, null, { timeout: 10000 }).catch(() => bad('the notice never showed'));
    await page.waitForTimeout(300);
    const failed = await id();
    if (failed !== spot) bad(`a failed read moved focus from "${spot}" to "${failed}"`);
    gate.mode = 'ok'; await poke(page);
    await page.waitForFunction(() => document.querySelector('.page-notice')?.hidden, null, { timeout: 10000 }).catch(() => bad('the page never recovered'));
    await page.waitForTimeout(400);
    const back = await id();
    if (back !== spot) bad(`after recovery focus went from "${spot}" to "${back}"`);
  });
}

// 3. OPEN DETAILS on a Needs-you ask row (E-028)
for (const width of [390, 1366]) {
  const bad = (m) => problems.push(`open details (Home ${width}): ${m}`);
  const ctx = await browser.newContext({ viewport: { width, height: 700 }, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const down = { on: false };
  await routeHome(page, CASES.printing());
  await page.route('**/api/now', (route) => (down.on ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: down"}' }) : route.fallback()));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForSelector('.hd-needs .ui-need__summary', { state: 'attached', timeout: 20000 }).catch(() => bad('no Details on the ask row'));
  await page.waitForTimeout(1500);
  const open = () => page.evaluate(() => { const d = document.querySelector('.hd-needs details'); return d ? d.open : null; });
  await page.evaluate(() => { document.querySelector('.hd-needs .ui-need__summary')?.click(); });
  await page.waitForTimeout(300);
  if ((await open()) !== true) { bad(`Details did not open (${await open()})`); await ctx.close(); continue; }
  down.on = true; await poke(page);
  await page.waitForFunction(() => document.querySelector('.hd')?.dataset.read === 'failed', null, { timeout: 25000 }).catch(() => bad('Home never marked the failed refresh'));
  await page.waitForTimeout(400);
  if ((await open()) !== true) bad(`a failed refresh closed the open Details (${await open()})`);
  down.on = false; await poke(page);
  await page.waitForFunction(() => !document.querySelector('.hd')?.dataset.read, null, { timeout: 25000 }).catch(() => bad('Home never recovered'));
  await page.waitForTimeout(400);
  if ((await open()) !== true) bad(`after recovery the Details closed (${await open()})`);
  await ctx.close();
}

await browser.close();
if (problems.length) { console.error(`${problems.length} problem(s):\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log('refresh-keep: scroll hold, /devices focus and open Details all stay put');
