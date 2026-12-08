// The kit's nav as a tab bar (ui-rail, drawn by navigation.js): on each phone width, light, dark and forced colours, a
// badge on a tab (a dot for a print, a count on Home, a "?" for a read that failed) can be seen and sits inside its own
// tab, never over the icon or the name. Seen means: a dot has a fill; a count or "?" (since kit 2.34.0 a bare number in
// the warn colour, no pill) has text at 4.5:1 or better against what is painted behind it, its own fill included. The badges are made by navigation.js itself (its setNeeds and updateNavigation,
// with /api/now answered by the check), not by a copy of its markup. And the five labels (A22 9.1 F6): at each width and
// at Standard, Large, Larger and 200% text, every full label follows the text setting, is inside its own tab and
// clear of adjacent labels, and the page does not scroll sideways. The five links stay on one row at the three built-in
// text sizes; a larger browser setting can wrap whole links onto another row.
// Usage (from the Mac): node tests/browser/tabbar.mjs [base-url], e.g. against python3 tests/browser/preview.py
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:8799';
const WIDTHS = [320, 360, 390, 430, 600, 860];
// What each case asks of the real code: Home's needs (null: the read failed), and whether a print is running.
const CASES = [{ needs: { count: 3 }, print: true }, { needs: { count: 12 } }, { needs: { count: 120 } }, { needs: null }];
const TEXT = [1, 1.15, 1.3, 2];  // A14's sizes (the kit's root curve times the scale), and 200%
const LOOKS = [{ colorScheme: 'light' }, { colorScheme: 'dark' }, { colorScheme: 'dark', forcedColors: 'active' }];

const problems = [];
const browser = await chromium.launch();
for (const look of LOOKS) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ...look });
  const page = await ctx.newPage();
  await page.route('**/api/now', async (route) => {
    try {
      const r = await route.fetch();
      const body = await r.json().catch(() => ({}));
      await route.fulfill({ response: r, json: { ...body, printer: { ...(body.printer || {}), state: page.printing ? 'printing' : 'idle', progress: 42 } } });
    } catch { /* the page closed with a read in flight */ }
  });
  // The page asks /api/needs on its own timer too, and a late answer from the real hub would replace the case's count: the
  // check answers it as well (null: the read fails), so every answer the page gets is the case's.
  await page.route('**/api/needs', (route) => (page.needs === null ? route.abort() : route.fulfill({ json: page.needs ?? { count: 0, items: [] } })));
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForSelector('.ui-rail a[data-area="workshop"]');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    for (const scale of TEXT) {
      await page.evaluate((scale) => { document.documentElement.style.fontSize = `calc(clamp(100%, 0.9423rem + 0.2564vw, 125%) * ${scale})`; }, scale);
      // The measured layout follows label size on the next frame.
      const found = await page.evaluate(async (scale) => {
        await document.fonts.ready;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
        const tabs = [...document.querySelectorAll('.ui-rail a[data-area]')];
        const out = [];
        if (tabs.length !== 5) out.push(`${tabs.length} tabs, not five`);
        const spans = tabs.map((a) => a.querySelector('.ui-rail-label'));
        const rows = new Set(tabs.map((a) => Math.round(a.getBoundingClientRect().top)));
        if (scale <= 1.3 && rows.size !== 1) out.push(`${rows.size} rows at a built-in text size`);
        const expected = parseFloat(getComputedStyle(document.documentElement).fontSize) * .75;
        spans.forEach((s, i) => {
          const l = s.getBoundingClientRect(), t = tabs[i].getBoundingClientRect(), next = spans[i + 1]?.getBoundingClientRect();
          const cs = getComputedStyle(s), size = parseFloat(cs.fontSize);
          if (l.left < t.left - 0.5 || l.right > t.right + 0.5) out.push(`"${s.textContent}" leaves its tab (${Math.round(l.width)} of ${Math.round(t.width)} px)`);
          if (next && Math.abs(l.top - next.top) < 1 && l.right > next.left - 1) out.push(`"${s.textContent}" meets the next label`);
          if (size < expected - .05) out.push(`"${s.textContent}" is ${size.toFixed(1)} px, below the ${expected.toFixed(1)} px text setting`);
          if (t.width < 44 || t.height < 44) out.push(`"${s.textContent}" has a target below 44 px`);
          const { x, y, width, height } = tabs[i].querySelector('svg').getBoundingClientRect();
          const top = document.elementFromPoint(x + width / 2, y + height / 2);
          if (!tabs[i].contains(top)) out.push(`"${s.textContent}" is covered by another surface`);
          // One line, or a word broken in two: a label wider than its tab wraps "anywhere" in the kit.
          const lines = Math.round(l.height / (parseFloat(cs.lineHeight) || size * 1.15));
          if (lines > 1) out.push(`"${s.textContent}" is broken over ${lines} lines`);
          if (s.scrollWidth > s.clientWidth + 1) out.push(`"${s.textContent}" is cut off`);
        });
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth + 1) out.push(`the page scrolls sideways (${root.scrollWidth} in ${root.clientWidth} px)`);
        const bar = document.querySelector('.ui-rail').getBoundingClientRect();
        if (bar.bottom > innerHeight + 1 || bar.height > innerHeight / 2) out.push(`the bar is ${Math.round(bar.height)} px tall, bottom at ${Math.round(bar.bottom)} of ${innerHeight}`);
        return out;
      }, scale);
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      problems.push(...found.map((p) => `${width} ${look.forcedColors ? 'forced colours' : look.colorScheme} text ×${scale}: ${p}`));
    }
    // The badges at each text size too: the tabs wrap to their labels' widths at the larger ones, where a badge once met its icon.
    for (const scale of TEXT) for (const c of CASES) {
      await page.evaluate((scale) => { document.documentElement.style.fontSize = `calc(clamp(100%, 0.9423rem + 0.2564vw, 125%) * ${scale})`; }, scale);
      page.printing = !!c.print;
      page.needs = c.needs;
      // The real code: the print and the alerts through navigation.js's updateNavigation (the check answers /api/now),
      // then Home's own read through its setNeeds, as Home does after it loads.
      await page.evaluate(async ({ needs }) => {
        const nav = await import('/static/js/navigation.js');
        await nav.updateNavigation();
        nav.setNeeds(needs);
      }, c);
      // The case's badge is waited for (the page's own refresh and the case's answer settle), then measured; none drawn is reported below.
      await page.locator('.ui-rail-badge').first().waitFor({ timeout: 3000 }).catch(() => {});
      const found = await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
        const out = [];
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // A CSS colour as [r, g, b, a] (0 to 1), whatever notation the browser computed it in.
        const rgba = (colour) => {
          const c = document.createElement('canvas'); c.width = c.height = 1;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.fillStyle = colour; x.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = x.getImageData(0, 0, 1, 1).data;
          return [r, g, b, a / 255];
        };
        const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
        // What is painted under an element's text: every background from the page down to the element itself.
        const behind = (el) => {
          const chain = [];
          for (let e = el; e; e = e.parentElement) chain.unshift(rgba(getComputedStyle(e).backgroundColor));
          return chain.reduce((under, top) => over(top, under), [255, 255, 255]);
        };
        const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        for (const badge of document.querySelectorAll('.ui-rail-badge')) {
          const tab = badge.closest('a[data-area]'), key = tab.dataset.area;
          const r = badge.getBoundingClientRect(), t = tab.getBoundingClientRect();
          const cs = getComputedStyle(badge), dot = badge.dataset.dot !== undefined;
          const name = `${key} "${badge.textContent || (dot ? 'dot' : '')}"`;
          if (r.width < 6 || r.height < 6 || cs.visibility !== 'visible' || +cs.opacity < 1) out.push(`${name} can't be seen`);
          else if (dot) {
            // A dot is only its fill: it has to be there, and stand out from the tab under it.
            const under = behind(tab), fill = rgba(cs.backgroundColor), ratio = contrast(over(fill, under), under);
            if (ratio < 3) out.push(`${name} can't be seen (its fill is ${ratio.toFixed(2)}:1 on its tab, under 3)`);
          } else {
            // A count or "?" is read: its text against whatever is under it (the badge's own fill, or the tab's).
            const under = behind(badge), ratio = contrast(over(rgba(cs.color), under), under);
            // A long count on a narrow bar is drawn short by ::after (the badge's own text is then 0 px).
            const size = parseFloat(cs.fontSize) || parseFloat(getComputedStyle(badge, '::after').fontSize);
            if (!badge.textContent.trim()) out.push(`${name} can't be seen (no text)`);
            else if (size < 11.95) out.push(`${name} can't be seen (text is ${size.toFixed(1)} px, under 12)`);
            else if (ratio < 4.5) out.push(`${name} can't be seen (text is ${ratio.toFixed(2)}:1 on what is behind it, under 4.5)`);
          }
          if (badge.scrollWidth > badge.clientWidth + 1 && badge.dataset.dot === undefined) out.push(`${name} is cut off`);
          if (hit(r, tab.querySelector('svg').getBoundingClientRect())) out.push(`${name} covers the icon`);
          if (hit(r, tab.querySelector('.ui-rail-label').getBoundingClientRect())) out.push(`${name} covers the name`);
          if (r.left < t.left || r.right > t.right) out.push(`${name} leaves its tab`);
          if (!badge.getAttribute('aria-label')) out.push(`${name} has no name for assistive tech`);
        }
        return out;
      });
      const where = `${width} ${look.forcedColors ? 'forced colours' : look.colorScheme} text ×${scale}`;
      problems.push(...found.map((p) => `${where}: ${p}`));
      // A badge for each case is on the page (the check above is not run on nothing).
      const n = await page.locator('.ui-rail-badge').count();
      if (!n) problems.push(`${where}: no badge was drawn for ${JSON.stringify(c)}`);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}
// Short phone landscape keeps the bottom links, but a pointer-equipped window of the same size keeps its rail.
for (const touch of [true, false]) {
  const ctx = await browser.newContext({ viewport: { width: 932, height: 430 }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.route('**/api/me', (r) => r.fulfill({ json: { role: 'owner' } }));
  await page.route('**/api/documents?*', (r) => r.fulfill({ json: { available: true, results: [] } }));
  await page.goto(BASE + '/documents', { waitUntil: 'load' });
  const field = page.getByRole('searchbox', { name: 'Find a document' });
  await field.waitFor();
  const bar = page.locator('.ui-rail');
  const pos = await bar.evaluate((e) => getComputedStyle(e).position);
  if (pos !== (touch ? 'fixed' : 'sticky')) problems.push(`932×430 with ${touch ? 'touch' : 'pointer'}: nav uses position ${pos}`);
  if (touch) {
    await field.focus();
    // Safari's layout viewport does not shrink when its keyboard opens. Substitute only the visual height and event.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { value: innerHeight - 175 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    try {
      await page.waitForFunction(() => {
        const f = document.activeElement.getBoundingClientRect(), b = document.querySelector('.ui-rail').getBoundingClientRect();
        return f.top >= 0 && f.bottom <= b.top + 1 && Math.abs(b.bottom - (innerHeight - 175)) < 1;
      }, null, { timeout: 2000 });
    } catch { problems.push('932×430 touch: the focused Papers search does not clear the bar above the keyboard'); }
  }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? [...new Set(problems)].join('\n') : `Tab bar: five labels whole at text ×${TEXT.join(', ×')} and badges clear, at ${WIDTHS.join(', ')}, light, dark and forced colours.`);
process.exit(problems.length ? 1 : 0);
