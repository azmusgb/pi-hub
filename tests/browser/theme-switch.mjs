// A theme change is instant (tests/test_theme_switch.mjs has the why): right after the hub's own Theme button flips
// light to dark, no transition is running and every .btn already has the colours it settles on. The button is the
// real one, clicked from the page (it is hidden on a phone, where the t key and the palette reach it).
// Usage (from the Mac): node tests/browser/theme-switch.mjs [base-url], e.g. against python3 tests/browser/preview.py
import { chromium } from 'playwright';
import { settled as pageSettled } from './settled.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:8799';
const problems = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1024, height: 800 }, colorScheme: 'light' });
await ctx.addInitScript(() => { try { localStorage.setItem('hub-theme', 'light'); } catch { /* blocked */ } });
const page = await ctx.newPage();
// /system, not Home: Home is a sentence and a ruler and draws a button only when something asks for one, /system always has its own.
await page.goto(BASE + '/system', { waitUntil: 'load' });
await page.waitForSelector('#theme-btn', { state: 'attached' });
await page.waitForFunction(() => document.documentElement.dataset.theme === 'light' && document.querySelector('.btn'));
await page.waitForTimeout(600);
await pageSettled(page, '/system', problems);  // anything the page's own load started has finished

const look = () => [...document.querySelectorAll('.btn, .ui-btn')].slice(0, 12).map((b) => {
  const cs = getComputedStyle(b);
  return `${cs.backgroundColor} ${cs.color} ${cs.borderTopColor}`;
});
const at = await page.evaluate((lookSrc) => {
  const look = new Function(`return (${lookSrc})()`);
  document.getElementById('theme-btn').click();  // light -> dark
  return { theme: document.documentElement.dataset.theme, flag: 'themeSwitch' in document.documentElement.dataset,
           running: document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.transitionProperty),
           buttons: look() };
}, look.toString());
await page.waitForTimeout(600);
const settled = await page.evaluate(look);

if (at.theme !== 'dark') problems.push(`the Theme button left the theme at ${at.theme}`);
if (at.flag) problems.push('data-theme-switch was still set after the change: transitions stay off');
if (at.running.length) problems.push(`transitions running right after the change: ${[...new Set(at.running)].join(', ')}`);
if (!at.buttons.length) problems.push('no .btn on the page to look at');
at.buttons.forEach((b, i) => { if (b !== settled[i]) problems.push(`button ${i} was ${b} right after the change and settled on ${settled[i]}`); });

await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`theme switch: ${at.buttons.length} buttons, no transition, colours settled at once`);
