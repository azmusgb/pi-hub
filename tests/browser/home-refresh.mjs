// Home asks for Needs you with its other reads, and a refresh a slow load swallowed is made up when that load ends (PT-07).
// Every read Home makes is answered here (home-fixtures.mjs, plus /api/home and /api/camera); only when each request
// leaves the page is measured.
//  1. FIRST: with /api/home and /api/today hung for 6 s, /api/needs is requested within 1 s of the load starting, on Home
//     and on the wall. (It used to wait for the slowest of the first reads.)
//  2. SLOW: with every read taking 9 s, successive /api/needs requests stay 20 s apart or less. (Two phases of reads made
//     a 15 s load, the 15 s timer's next tick found it still running, and Needs you was read every 30 s.)
//  3. DROPPED: with a load that outlasts the 15 s timer (/api/now takes 16 s), the tick it swallowed runs when it ends,
//     one load at a time: /api/needs requests stay 20 s apart or less and no two /api/now requests are open at once.
// Usage (from the Mac): python3 preview.py --port 8941 &  then  node home-refresh.mjs [base-url]
import { chromium } from 'playwright';
import { CASES, routeHome } from './home-fixtures.mjs';

const BASE = (process.argv.slice(2).find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8799').replace(/\/$/, '');
const READS = ['now', 'outside', 'home', 'camera', 'today', 'records', 'needs'];
const browser = await chromium.launch();
const problems = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A page with Home's fixtures. `slow(name)` is how long that read is held, in ms, asked on each request. Returns when each /api/<name>
// request of Home's own load left the page (ms since the page opened) and the most of its /api/now requests open at
// once. The shell reads /api/now and /api/needs too, for the badges (navigation.js): a request is Home's when the
// script that made it is now.js, which the browser reports as the request's initiator.
async function open(path, slow) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const t0 = Date.now();
  const sent = Object.fromEntries(READS.map((n) => [n, []]));
  const nowOpen = { ids: new Set(), most: 0 };
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Debugger.enable');
  await cdp.send('Debugger.setAsyncCallStackDepth', { maxDepth: 8 });
  cdp.on('Network.requestWillBeSent', (e) => {
    const name = new URL(e.request.url).pathname.replace(/^\/api\//, '');
    if (!(name in sent) || !JSON.stringify(e.initiator).includes('/static/js/now.js')) return;
    sent[name].push(Date.now() - t0);
    if (name === 'now') { nowOpen.ids.add(e.requestId); nowOpen.most = Math.max(nowOpen.most, nowOpen.ids.size); }
  });
  for (const done of ['Network.loadingFinished', 'Network.loadingFailed']) cdp.on(done, (e) => nowOpen.ids.delete(e.requestId));
  await routeHome(page, CASES.calm());
  await page.route('**/api/home', (route) => route.fulfill({ contentType: 'application/json', body: '{"connected":false,"accessories":[],"favourites":[]}' }));
  await page.route('**/api/camera', (route) => route.fulfill({ contentType: 'application/json', body: '{"ok":false}' }));
  for (const name of READS) {
    await page.route(`**/api/${name}`, async (route) => {
      const ms = slow(name);
      if (ms) await sleep(ms);
      await route.fallback().catch(() => {});  // the page may have closed while this one was held
    });
  }
  await page.goto(BASE + path, { waitUntil: 'load' });
  return { ctx, page, sent, nowOpen };
}
const until = async (test, ms) => { const end = Date.now() + ms; while (!test() && Date.now() < end) await sleep(100); return test(); };
const gaps = (times) => times.slice(1).map((t, i) => Math.round((t - times[i]) / 100) / 10);

// 1. FIRST
async function first(path, label) {
  const { ctx, sent } = await open(path, (name) => (name === 'home' || name === 'today' ? 6000 : 0));
  await until(() => sent.needs.length > 0, 12000);
  if (!sent.now.length) problems.push(`first (${label}): the page never asked for /api/now`);
  else if (!sent.needs.length) problems.push(`first (${label}): /api/needs was not requested within 12 s of the load starting`);
  else if (sent.needs[0] - sent.now[0] > 1000) problems.push(`first (${label}): /api/needs was requested ${((sent.needs[0] - sent.now[0]) / 1000).toFixed(1)} s after the load started (limit 1 s)`);
  await ctx.close();
}

// 2. SLOW and 3. DROPPED: the first load answers at once; once it has drawn, `held` reads take `ms`.
async function spaced(label, held, ms) {
  let on = false;
  const { ctx, page, sent, nowOpen } = await open('/', (name) => (on && held.includes(name) ? ms : 0));
  await page.waitForFunction(() => document.querySelector('#view .page')?.getAttribute('aria-busy') === 'false', null, { timeout: 20000 })
    .catch(() => problems.push(`${label}: Home's first load never finished`));
  on = true;
  await until(() => sent.needs.length >= 3, 80000);
  const g = gaps(sent.needs);
  if (sent.needs.length < 3) problems.push(`${label}: only ${sent.needs.length} /api/needs request(s) from Home in 80 s (gaps ${g.join(', ') || 'none'} s)`);
  else if (g.some((s) => s > 20)) problems.push(`${label}: Home's successive /api/needs requests were ${g.join(' s, ')} s apart (limit 20 s)`);
  if (nowOpen.most > 1) problems.push(`${label}: ${nowOpen.most} of Home's loads were running at once`);
  await ctx.close();
}

await Promise.all([
  first('/', 'Home'),
  first('/wall', 'wall'),
  spaced('slow (every read 9 s)', READS, 9000),
  spaced('dropped (/api/now 16 s)', ['now'], 16000),
]);

await browser.close();
if (problems.length) { console.error(`${problems.length} problem(s):\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log('home-refresh: Needs you is asked for with the first reads, and stays 20 s apart or less through slow loads');
