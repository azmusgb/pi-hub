// Offline A10/A44 regression: Today’s edge marks retain their time and full focus/touch targets
// without making the page scroll sideways. A local preview serves the assets; all data is fictional.
import { CASES, lane, routeHome } from './home-fixtures.mjs';

const start = Date.parse('2026-12-06T00:00:00-05:00') / 1000;
const end = start + 86400;
const now = end - 180;
const marks = [
  { at: start, kind: 'deployed', title: 'Midnight release' },
  { at: now - 30, kind: 'deployed', title: 'Late release' },
];

export async function homeRulerEdges(browser, base, problems) {
  const fixture = {
    ...CASES.calm(),
    today: { day: '2026-12-06', start, end, now, counts: { updates: 2 }, lanes: [lane('updates', 'Updates', 'Pi Hub', true, marks)] },
  };
  for (const width of [320, 390, 1024]) for (const size of [1, 1.35]) for (const colorScheme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
      timezoneId: 'America/New_York', colorScheme, hasTouch: true,
    });
    const bad = (message) => problems.push(`Today edge marks (${width}px, ${size}× type, ${colorScheme}): ${message}`);
    try {
      const page = await context.newPage();
      await page.route('**/*', (r) => {
        const request = r.request(), url = new URL(request.url());
        return request.method() === 'GET' && url.origin === new URL(base).origin && !url.pathname.startsWith('/api/')
          ? r.continue() : r.abort();
      });
      await page.clock.setFixedTime(new Date(now * 1000));
      await routeHome(page, fixture);
      await page.goto(base);
      if (size !== 1) await page.addStyleTag({ content: `html{font-size:calc(clamp(100%, 0.9423rem + 0.2564vw, 125%) * ${size}) !important}` });
      const buttons = page.locator('.hd-ruler__hit');
      await buttons.last().waitFor();
      const shape = await buttons.evaluateAll((els) => {
        const doc = document.documentElement;
        const hits = els.map((el) => {
          const hit = el.getBoundingClientRect(), dot = el.previousElementSibling.getBoundingClientRect();
          const track = el.closest('.hd-ruler__track').getBoundingClientRect();
          return { left: hit.left, right: hit.right, width: hit.width, height: hit.height,
            trackLeft: track.left, trackRight: track.right, dotX: dot.x + dot.width / 2 };
        });
        return { client: doc.clientWidth, scroll: doc.scrollWidth, hits };
      });
      if (shape.scroll !== shape.client) bad(`page scrollWidth ${shape.scroll}, clientWidth ${shape.client}`);
      if (shape.hits.length !== marks.length) bad(`expected ${marks.length} marks, found ${shape.hits.length}`);
      for (const [i, h] of shape.hits.entries()) {
        const pct = (marks[i].at - start) / (end - start);
        const expectedDot = h.trackLeft + (h.trackRight - h.trackLeft) * pct;
        if (h.width < 44 || h.height < 44 || h.left < h.trackLeft - 0.5 || h.right > h.trackRight + 0.5 ||
            Math.abs(h.dotX - expectedDot) > 1 || h.dotX < h.left - 0.5 || h.dotX > h.right + 0.5) bad(JSON.stringify(h));
      }
      for (const [i, mark] of marks.entries()) {
        const button = buttons.nth(i), detail = page.locator('.hd-day__detail');
        await button.focus();
        if (!(await detail.textContent()).includes(mark.title)) bad(`focus didn't read ${mark.title}`);
        // Clear the detail via the other target, so a no-op tap cannot pass by reusing text from focus.
        await buttons.nth(1 - i).focus();
        await button.tap();
        if (!(await detail.textContent()).includes(mark.title)) bad(`tap didn't read ${mark.title}`);
      }
    } catch (error) {
      bad(error.message);
    } finally {
      await context.close();
    }
  }
}
