// Render the same signed-out household on each revision; assert the corrected behavior on the head.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const revision = process.argv[2];
const origin = new URL(process.argv[3] ?? 'http://127.0.0.1:8799').origin;
const captures = process.argv[4] ?? 'captures';
assert.ok(['base', 'head'].includes(revision));
const browser = await chromium.launch();
mkdirSync(captures, { recursive: true });
try {
  for (const [width, height, colorScheme] of [[390, 844, 'dark'], [1366, 900, 'light']]) {
    for (const path of ['/assistant', '/assistant/models', '/lab']) {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
          if (!url.pathname.startsWith('/api/')) return route.continue();
          const fixture = { '/api/me': { role: 'none' }, '/api/assistant': { state: 'Ready', pc: 'on' } }[url.pathname];
          return route.fulfill({ status: fixture ? 200 : 401, json: fixture ?? { detail: 'Sign in required' } });
        });
        await page.goto(origin + path);
        if (revision === 'head') {
          const target = path === '/lab' ? page.locator('#labBody').getByRole('button', { name: 'Sign in', exact: true })
            : page.getByRole('link', { name: 'Open Settings to sign in', exact: true });
          await target.first().waitFor({ state: 'visible' });
          assert.equal(await page.locator('iframe:visible, dialog[open], [role="dialog"]:visible').count(), 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        } else {
          // The old Assistant shows its fallback after its ten-second iframe handshake expires.
          await page.locator('main').waitFor({ state: 'visible' });
          if (path === '/assistant') await page.locator('.assistant-down').waitFor({ timeout: 20000 });
          else await page.locator('dialog[open], [role="dialog"]:visible, .page-notice:visible, #labBody button:visible').first().waitFor();
        }
        await page.screenshot({ path: captures + '/' + path.slice(1).replaceAll('/', '-') + '-' + width + '-' + colorScheme + '.png' });
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
