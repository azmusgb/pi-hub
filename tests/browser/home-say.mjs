// A37 step 4 browser check (amendments A37 criteria 2 and 3, A40): Home says its reading, then Needs you, Today and what is fine.
// At 320–2560 CSS px, light and dark, across Home's states (printing with an ask, idle with an
// ask and collapsed heads-up, calm, Local AI unread, open decisions, unreadable Needs you, nothing dated yet today, a
// source down, the weather said in the sentence and listed in All systems):
//  - the h1 is .ui-say and holds "Home:" in .ui-vh for assistive tech; no purpose line is drawn;
//  - no printer plate, faceplate or button for a running print is drawn on Home (A40 D1, A39 D1);
//  - First screen (A40 acceptance): at 390 x 844 the sentence (with the printer line) and the first ask, with no other block
//    above them; at 1024 x 1366 and 1440 x 900 the same, with Today below Needs you at all widths;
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

import { CASES, TODAY, WEATHER, routeHome } from './home-fixtures.mjs';
import { settled } from './settled.mjs';


const problems = [];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
for (const [width, height] of [[320, 844], [390, 844], [820, 1024], [1366, 900], [2560, 1440]]) {
  for (const colorScheme of ['light', 'dark']) {
    for (const [name, build] of Object.entries(CASES)) {
      const c = build();
      const where = `${name} ${width}x${height} ${colorScheme}`;
      const bad = (m) => problems.push(`${where}: ${m}`);
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' });
      const page = await ctx.newPage();

      await routeHome(page, c);

      await page.goto(`${BASE}/`, { waitUntil: 'load' });
      try {
        await page.waitForSelector('#page-title.ui-say .ui-say__s', { timeout: 20000 });
      } catch {
        bad('the head never said a sentence'); await ctx.close(); continue;
      }
      await page.waitForTimeout(600);
      await settled(page, where, problems);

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
          leadKeys: [...document.querySelectorAll('.hd-need--lead')].map((r) => r.dataset.key),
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
      if (!seen.needsHidden && seen.dayBox.top < seen.needsBox.bottom - 1) bad('A44: Today must follow all of Needs you');
      if (!seen.needsHidden && Math.abs(seen.dayBox.w - seen.needsBox.w) > 1) bad('A44: Today and Needs you must both span the section column');

      const lead = c.askShown ? [c.needs.items.find((item) => item.kind === 'ask').id] : [];
      if (String(lead) !== String(seen.leadKeys)) bad(`A44: lead ${seen.leadKeys}, wanted ${lead}`);

      const axe = await new AxeBuilder({ page }).include('header.top').include('.home-dash').analyze();
      for (const v of axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact))) {
        bad(`axe ${v.id} (${v.nodes.length}): ${v.nodes[0]?.target}`);
      }
      await page.screenshot({ path: `${OUT}home-say-${name}-${width}-${colorScheme}.png` });
      await ctx.close();
    }
  }
}
// A44 at the narrow end of the width sweep, with A14's Larger text and the original disclosures open.
for (const colorScheme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, colorScheme, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await routeHome(page, CASES.idle_ask());
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.head.append(
    Object.assign(document.createElement('style'), { textContent: 'html{font-size:calc(clamp(100%, 0.9423rem + 0.2564vw, 125%) * 1.3) !important}' }))));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.locator('.hd-need--lead').waitFor();
  await page.locator('.hd-heads-up > summary').press('Enter');
  await page.locator('.hd-rest__all > summary').press('Enter');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 0) problems.push(`320, larger text, ${colorScheme}: open Home disclosures overflow by ${overflow}px`);
  await ctx.close();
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
  if (!/^Fine when last read/.test(after.line)) bad(`the fine line says ${JSON.stringify(after.line)}`);
  const day = await page.evaluate(() => ({ note: document.querySelector('.hd-day__note')?.textContent || '', hidden: document.querySelector('.hd-day__note')?.hidden }));
  if (day.hidden || !/^This is the day as last read\.$/.test(day.note)) bad(`Today after the failed read says ${JSON.stringify(day)}`);
  await page.screenshot({ path: `${OUT}home-say-failed-refresh-390-dark.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); console.error(`\n${problems.length} problem(s)`); process.exit(1); }
console.log(`home-say: ${Object.keys(CASES).length} states x 3 sizes x 2 schemes, no problems`);
