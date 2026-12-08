// A37 R1/R2/R4 on Network > Internet: the head is the kit's sentence for the internet. For a fine, an ad-blocking-off, a slow,
// a down, a monitor-silent and a hub-silent reading, at 390 x 844, 1024 x 1366 and 1440 x 900, light and dark: the h1 is the
// sentence and holds the page's name for a screen reader; no purpose line; the sentence and the plate's lamp are inside the
// first screen; the plate has no readout or caption; nothing overflows sideways; axe finds nothing serious or critical in
// the head and the plate. The three reads the page makes (/api/now, /api/network/adguard, /api/wifi) are answered here, so the
// states don't depend on the weather on the network today; every other read goes to the preview (the live hub, read-only).
// Usage (from the Mac): cd tests/browser && npm install
//   python3 preview.py &
//   node network-say.mjs [base-url]
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';

const BASE = (process.argv.slice(2).find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8799').replace(/\/$/, '');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const net = { status: 'ok', orbi_ms: 3.2, att_ms: 2.2, wan_ms: 13.8, dns_ms: 32.1, win_ms: 3.4, printer_ms: 3.5, orbi_down_mbps: 11.5, orbi_up_mbps: 5.6 };
const on = { available: true, protection: true, blocked: 120, queries: 900 };
const STATES = {
  fine:    { now: { network: net }, ad: on, say: [/^The internet is fine and ad blocking is on\.$/], lamp: 'Internet OK' },
  adoff:   { now: { network: net }, ad: { ...on, protection: false }, say: [/^The internet is fine, but ad blocking is off\.$/], lamp: 'Internet OK' },
  slow:    { now: { network: { ...net, wan_ms: 140 } }, ad: on, say: [/^The internet is slow and ad blocking is on\.$/], lamp: 'Internet slow' },
  down:    { now: { network: { ...net, status: 'bad', wan_ms: null } }, ad: on, say: [/^The internet is down\.$/], lamp: 'Internet down' },
  silent:  { now: { network: { status: 'unknown' } }, ad: on, say: [/^Network checks aren't answering\.$/], lamp: 'Not answering' },
  hubdown: { now: null, ad: null, say: [/^Pi Hub isn't answering\.$/, /^The internet wasn't read\.$/], lamp: 'Not answering' },  // /api/now answers 503
};
const SIZES = [[390, 844], [1024, 1366], [1440, 900]];

const problems = [];
const browser = await chromium.launch();
for (const [name, st] of Object.entries(STATES)) {
  for (const [width, height] of SIZES) {
    for (const colorScheme of ['light', 'dark']) {
      const where = `${name} ${width}x${height} ${colorScheme}`;
      const bad = (m) => problems.push(`${where}: ${m}`);
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.route('**/api/now', (r) => (st.now ? r.fulfill({ json: st.now }) : r.fulfill({ status: 503, json: { detail: 'down' } })));
      await page.route('**/api/network/adguard', (r) => (st.ad ? r.fulfill({ json: st.ad }) : r.fulfill({ status: 503, json: { detail: 'down' } })));
      await page.route('**/api/wifi', (r) => r.fulfill({ json: { set: false } }));
      await page.goto(`${BASE}/network`, { waitUntil: 'load' });
      try { await page.waitForSelector('#page-title.ui-say .ui-say__s', { timeout: 15000 }); } catch { bad('the head never said anything'); await ctx.close(); continue; }
      await page.waitForTimeout(400);
      const seen = await page.evaluate(() => {
        const h1 = document.getElementById('page-title');
        const r = (el) => { const b = el?.getBoundingClientRect(); return b ? { bottom: b.bottom, w: b.width, h: b.height } : null; };
        const plate = document.querySelector('.ui-faceplate');
        return {
          h1s: document.querySelectorAll('h1').length, busy: h1.getAttribute('aria-busy') === 'true', name: h1.textContent.trim(),
          label: r(h1.querySelector('.ui-vh')), box: r(h1), title: document.title,
          sentences: [...h1.querySelectorAll('.ui-say__s')].map((e) => e.textContent.trim()),
          purpose: (document.getElementById('page-subtitle')?.textContent || '').trim(),
          plates: document.querySelectorAll('.ui-faceplate').length, plateClass: plate?.className || '',
          readout: !!plate?.querySelector('.ui-readout, .ui-faceplate__caption'), lamp: plate?.querySelector('.ui-chip')?.textContent.trim() || '',
          chip: r(plate?.querySelector('.ui-chip')),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      if (seen.h1s !== 1) bad(`${seen.h1s} h1 elements`);
      if (seen.busy) bad('the head is still busy');
      if (!seen.name.startsWith('Internet:')) bad(`the h1's name is "${seen.name.slice(0, 40)}", want it to start with the page's name`);
      if (!seen.label || seen.label.w > 1.5 || seen.label.h > 1.5) bad('the page name in the h1 is not visually hidden');
      if (seen.purpose) bad(`a purpose line is drawn: "${seen.purpose}"`);
      if (seen.sentences.length !== st.say.length || st.say.some((re, i) => !re.test(seen.sentences[i] || ''))) bad(`said ${JSON.stringify(seen.sentences)}`);
      if (seen.plates !== 1 || !seen.plateClass.includes('ui-faceplate--plate')) bad(`${seen.plates} faceplates, class "${seen.plateClass}": want one plate`);
      if (seen.readout) bad('the plate still has a readout or caption');
      if (seen.lamp !== st.lamp) bad(`the plate's lamp says "${seen.lamp}", want "${st.lamp}"`);
      if (seen.overflow > 0) bad(`the page overflows sideways by ${seen.overflow}px`);
      // First screen: the sentence and the plate's lamp (the phone's tab bar covers the bottom 70 px or so).
      if (seen.box.bottom > height) bad(`the sentence ends at ${Math.round(seen.box.bottom)}px, below the first screen`);
      if (!seen.chip || seen.chip.bottom > height - (width < 500 ? 70 : 0)) bad(`the plate's lamp is at ${Math.round(seen.chip?.bottom ?? -1)}px, not in the first screen`);
      const axe = await new AxeBuilder({ page }).include('header.top').include('.ui-faceplate').analyze();
      for (const v of axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact))) bad(`axe ${v.id} (${v.nodes.length}): ${v.nodes[0]?.target}`);
      await page.screenshot({ path: `${OUT}network-say-${name}-${width}-${colorScheme}.png` });
      await ctx.close();
    }
  }
}
await browser.close();
if (problems.length) { console.error([...new Set(problems)].join('\n')); console.error(`\n${problems.length} problem(s)`); process.exit(1); }
console.log(`network-say: ${Object.keys(STATES).length} states x ${SIZES.length} sizes x 2 schemes, no problems`);
