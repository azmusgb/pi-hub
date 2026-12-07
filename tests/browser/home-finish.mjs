// A41 D3-D5 browser check: Home is finished to one standard (rhythm, motion, no layout shift, the finish checklist).
// Per state, size (390, 820, 1366) and scheme, in Chromium, against the fixtures of home-fixtures.mjs:
//  - SCALE (D1, D5): every computed margin, padding and gap in Home's own markup is 0 or a --ui-s-N step. The kit's own
//    parts (a class starting "ui-") are listed apart: they are the kit's rhythm, not Home's, and appliance-ui owns them.
//  - MOTION (D2, D5): with motion allowed, every transition and animation duration on Home is --ui-dur-1, --ui-dur-2 or
//    none; every animation runs once, except the skeleton; with reduced motion nothing lasts more than a millisecond.
//  - SHIFT (D3, D5): cumulative layout shift is 0 after the page loads, at 390 and 1366 (the long Today mark among the
//    states); and pointing at Today's marks one after another moves no mark under the pointer, at 320 to 1366 (POINT, below).
//  - FINISH (D4): hairlines are 1 px and never doubled, one lamp size per kind, no focus ring is clipped (by an overflow
//    ancestor or the page edge, including inside the open disclosures), Archivo is loaded before the first paint.
// Usage (from the Mac): python3 preview.py --port 8941 &  then  node home-finish.mjs [base-url] [--shots]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { CASES, longMark, routeHome } from './home-fixtures.mjs';
import { homeRulerEdges } from './home-ruler-edges.mjs';

const args = process.argv.slice(2);
const BASE = (args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8799').replace(/\/$/, '');
const SHOTS = args.includes('--shots');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const FIXTURES = { ...CASES, long_mark: () => longMark() };  // the long Today mark: not one of CASES, which home-say walks
const STATES = (process.env.HOME_FINISH_STATES || 'printing,calm,stale_source,busy_long,decisions,down,long_mark').split(',').filter((s) => s in FIXTURES);  // fewer (HOME_FINISH_STATES=none: the refresh loops alone), to try a change quickly
const SIZES = [[390, 844], [820, 1180], [1366, 900]];
const problems = [], kitOwned = new Set();

// A44 gives Today the entire column. The old names fit in its two reserved lines at 1024px, so
// use longer sample text there to exercise growth, anchoring, release and rotation without changing
// the ruler's width or the assertions. Leave the short marks and the narrower fixtures untouched.
function wrapAtTabletWidth(fixture, width) {
  if (width !== 1024) return fixture;
  const run = fixture.today.lanes.find((lane) => lane.id === 'printer').marks.find((mark) => mark.kind === 'run');
  run.title = 'Rift wall tile calibration: 10-inch offset pair, revised wall and rounded edges, horizontal bridge test, warm terracotta PLA, alternating hex relief, three samples, side-by-side fit check, underside alignment guides, reworked corners and check dimensions before the next batch: Printing, 98%';
  return fixture;
}

// Runs in the page: what the standard measures.
async function measure() {
  const px = (v) => parseFloat(v);
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden';
  document.body.append(probe);
  const scale = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => { probe.style.paddingLeft = `var(--ui-s-${n})`; return px(getComputedStyle(probe).paddingLeft); });
  probe.style.paddingLeft = 'var(--ui-dur-1)'; probe.remove();
  const dur = (name) => { const d = document.createElement('div'); d.style.transitionDuration = `var(${name})`; document.body.append(d); const v = getComputedStyle(d).transitionDuration; d.remove(); return v; };
  const durations = [dur('--ui-dur-1'), dur('--ui-dur-2')];
  const onScale = (v) => { const a = Math.abs(px(v)); return Number.isNaN(a) || a < 0.01 || scale.some((s) => Math.abs(s - a) < 0.51); };
  const scope = [...document.querySelectorAll('#view, #view *, #page-title, #page-title *')].filter((el) => el.getClientRects().length);
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
  const isKit = (el) => /(^|\s)ui-/.test(typeof el.className === 'string' ? el.className : '');
  const off = [], motion = [], loops = [], borders = [];
  for (const el of scope) {
    const cs = getComputedStyle(el);
    for (const p of ['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'row-gap', 'column-gap']) {
      if (cs[p] !== 'normal' && cs[p] !== 'auto' && !onScale(cs[p])) off.push({ el: name(el), kit: isKit(el), prop: p, value: cs[p] });
    }
    for (const pseudo of el.tagName === 'DETAILS' ? ['', '::before', '::after', '::details-content'] : ['', '::before', '::after']) {
      const s = pseudo ? getComputedStyle(el, pseudo) : cs;
      if (pseudo && s.content === 'none') continue;
      const td = s.transitionDuration.split(',').map((x) => x.trim()), tp = s.transitionProperty.split(',').map((x) => x.trim());
      td.forEach((d, i) => { if (px(d) > 0 && !durations.includes(d) && tp[i % tp.length] !== 'none') motion.push({ el: name(el) + pseudo, what: `transition ${tp[i % tp.length]} ${d}` }); });
      const ad = s.animationDuration.split(',').map((x) => x.trim()), an = s.animationName.split(',').map((x) => x.trim()), ic = s.animationIterationCount.split(',').map((x) => x.trim());
      an.forEach((n, i) => {
        if (n === 'none') return;
        const d = ad[i % ad.length], c = ic[i % ic.length], skeleton = /(^|\s)ui-skeleton(\s|$)/.test(el.className);
        if (!skeleton && !durations.includes(d)) motion.push({ el: name(el) + pseudo, what: `animation ${n} ${d}` });
        if (!skeleton && c !== '1') loops.push({ el: name(el) + pseudo, what: `animation ${n} repeats ${c}` });
      });
    }
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const w = px(cs[`border-${side}-width`]);
      if (cs[`border-${side}-style`] !== 'none' && w > 0 && ![1, 2].includes(Math.round(w))) borders.push({ el: name(el), what: `border-${side} ${w}px` });
    }
  }
  // Hairlines never doubled: a row's bottom hairline and the next row's top hairline, or a container's and its last child's.
  const doubled = [];
  for (const el of scope) {
    const cs = getComputedStyle(el);
    const one = (side) => cs[`border-${side}-style`] !== 'none' && px(cs[`border-${side}-width`]) > 0;
    const next = el.nextElementSibling;
    if (one('bottom') && next && getComputedStyle(next).borderTopStyle !== 'none' && px(getComputedStyle(next).borderTopWidth) > 0
      && Math.abs(next.getBoundingClientRect().top - el.getBoundingClientRect().bottom) < 1.5) doubled.push(`${name(el)} + ${name(next)}`);  // stacked and touching, not side by side
    const last = el.lastElementChild;
    if (one('bottom') && last && last.getClientRects().length && getComputedStyle(last).borderBottomStyle !== 'none' && px(getComputedStyle(last).borderBottomWidth) > 0
      && Math.abs(last.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) < 2) doubled.push(`${name(el)} > ${name(last)}`);
  }
  // Lamps: the dot of a Needs you row and of a chip, per kind, in px.
  const lamps = {};
  const sizeOf = (el, pseudo) => { const s = getComputedStyle(el, pseudo); return s.width === 'auto' ? null : `${Math.round(px(s.width))}x${Math.round(px(s.height))}`; };
  for (const el of document.querySelectorAll('.hd-needs .ui-need')) (lamps.need ||= new Set()).add(sizeOf(el, '::before'));
  for (const el of document.querySelectorAll('.hd .ui-chip')) (lamps.chip ||= new Set()).add(sizeOf(el, '::before'));
  const lampSizes = Object.fromEntries(Object.entries(lamps).map(([k, v]) => [k, [...v]]));
  // Focus rings: for each focusable in Home (opening the disclosures first), the ring must sit inside every overflow
  // ancestor's box and inside the page's width.
  const clipped = [];
  for (const d of document.querySelectorAll('.hd details')) d.open = true;
  // The browser doesn't list a ::details-content transition in getAnimations, so the opening is waited out by its opacity.
  for (let i = 0; i < 40 && [...document.querySelectorAll('.hd details')].some((d) => getComputedStyle(d, '::details-content').opacity !== '1'); i++) await new Promise((r) => setTimeout(r, 25));
  await Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished));
  for (const el of document.querySelectorAll('.hd a[href], .hd button, .hd summary, .hd textarea, .hd [tabindex="0"]')) {
    if (!el.getClientRects().length) continue;
    el.focus({ preventScroll: true });
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    const w = px(cs.outlineWidth) || 0, off = px(cs.outlineOffset) || 0;
    const ring = cs.outlineStyle === 'none' ? null : { l: r.left - off - w, r: r.right + off + w, t: r.top - off - w, b: r.bottom + off + w };
    if (!ring) { clipped.push(`${name(el)}: no focus ring`); continue; }
    if (ring.l < -0.5 || ring.r > document.documentElement.clientWidth + 0.5) clipped.push(`${name(el)}: ring past the page edge`);
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const o = getComputedStyle(a);
      if (/(hidden|clip|auto|scroll)/.test(o.overflowX + o.overflowY)) {
        const b = a.getBoundingClientRect();
        if (ring.l < b.left - 0.5 || ring.r > b.right + 0.5 || ring.t < b.top - 0.5 || ring.b > b.bottom + 0.5) clipped.push(`${name(el)}: ring clipped by ${name(a)}`);
      }
    }
    el.blur();
  }
  for (const d of document.querySelectorAll('.hd details')) d.open = false;
  for (let i = 0; i < 40 && [...document.querySelectorAll('.hd details')].some((d) => getComputedStyle(d, '::details-content').opacity !== '0'); i++) await new Promise((r) => setTimeout(r, 25));
  await Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished));
  const archivo = [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Archivo' && f.status === 'loaded');
  const preload = !!document.querySelector('link[rel="preload"][as="font"][href*="archivo"]');
  return { off, motion, loops, borders, doubled, lampSizes, clipped, archivo, preload,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
for (const [width, height] of SIZES) {
  for (const colorScheme of ['light', 'dark']) {
    for (const name of STATES) {
      const c = FIXTURES[name]();
      const where = `${name} ${width}x${height} ${colorScheme}`;
      const bad = (m) => problems.push(`${where}: ${m}`);
      for (const reduced of [false, true]) {
        if (reduced && (width !== 390 || colorScheme !== 'dark')) continue;  // reduced motion: one size is enough, the rule is global
        const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference' });
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          window.__played = [];  // every script-played animation: what, how long, how often
          const play = Element.prototype.animate;
          Element.prototype.animate = function (frames, timing) {
            window.__played.push({ el: `${this.tagName.toLowerCase()}${this.id ? '#' + this.id : ''}${typeof this.className === 'string' && this.className ? '.' + this.className.split(' ')[0] : ''}`, duration: timing?.duration, iterations: timing?.iterations ?? 1 });
            return play.call(this, frames, timing);
          };
          window.__shifts = [];
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ value: e.value, nodes: e.sources.map((s) => `${(s.node?.className || s.node?.nodeName || '').toString().slice(0, 40)} y ${Math.round(s.previousRect.y)}>${Math.round(s.currentRect.y)} x ${Math.round(s.previousRect.x)}>${Math.round(s.currentRect.x)}`) });
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await routeHome(page, c);
        await page.goto(`${BASE}/`, { waitUntil: 'load' });
        try { await page.waitForSelector('#page-title.ui-say .ui-say__s, #page-title.ui-say:not([aria-busy])', { timeout: 20000 }); } catch { bad('the head never said a sentence'); await ctx.close(); continue; }
        await page.waitForTimeout(2500);  // past the Now sweep and the first refresh
        const shifts = await page.evaluate(() => window.__shifts);  // before measure(), which opens disclosures and moves focus
        const played = await page.evaluate(() => window.__played);
        const m = await page.evaluate(measure);
        const cls = shifts.reduce((a, s) => a + s.value, 0);
        if (reduced) {
          for (const x of [...m.motion, ...m.loops]) bad(`reduced motion: ${x.el} ${x.what}`);
          const disc = await page.$('.hd-rest__all > summary');
          if (disc && await page.evaluate(() => CSS.supports('selector(::details-content)'))) {
            await disc.click();
            await page.waitForTimeout(40);
            const open = await page.evaluate(() => getComputedStyle(document.querySelector('.hd-rest__all'), '::details-content').opacity);
            if (open !== '1') bad(`reduced motion: the disclosure is still opening 40 ms after the tap (opacity ${open})`);
          }
          const slow = await page.evaluate(() => [...document.querySelectorAll('#view *')].filter((e) => {
            const s = getComputedStyle(e); return Math.max(...s.transitionDuration.split(',').map(parseFloat)) > 0.001 || (s.animationName !== 'none' && Math.max(...s.animationDuration.split(',').map(parseFloat)) > 0.001 && !/ui-skeleton/.test(e.className));
          }).map((e) => e.className));
          for (const x of slow) bad(`reduced motion: ${x} still lasts over a millisecond`);
        } else {
          for (const x of m.off) (x.kit ? kitOwned : { add: (v) => bad(`off the scale: ${v}`) }).add(`${x.el} ${x.prop} ${x.value}`);
          for (const x of m.motion) bad(`motion outside D2: ${x.el} ${x.what}`);
          // Script-played motion: the kit's dur-1 (fade, tint), dur-2, or the Now line's own sweep; each once.
          const kit = await page.evaluate((n) => n.map((t) => { const d = document.createElement('div'); d.style.transitionDuration = `var(${t})`; document.body.append(d); const v = parseFloat(getComputedStyle(d).transitionDuration) * 1000; d.remove(); return v; }), ['--ui-dur-1', '--ui-dur-2']);
          for (const p of played) {
            const sweep = /hd-ruler__now/.test(p.el);
            if (!sweep && !kit.includes(p.duration)) bad(`played animation outside D2: ${p.el} ${p.duration} ms`);
            if (p.iterations !== 1) bad(`played animation repeats: ${p.el} ${p.iterations}`);
          }
          // A disclosure opens over dur-2 on its content's height and opacity (where the browser can animate it), and closes the same way.
          const disc = await page.$('.hd-rest__all > summary');
          if (disc && await page.evaluate(() => CSS.supports('selector(::details-content)'))) {
            // Sampled on animation frames inside the page, not on timers: a loaded machine delays a timer past the 220 ms, but a
            // frame that lands part-way through is still part-way through. A cycle that painted no frame inside the transition
            // (the machine stalled) is tried again; a disclosure that never animates shows no intermediate frame in any try.
            const cycle = () => page.evaluate(() => new Promise((resolve) => {
              const el = document.querySelector('.hd-rest__all'), sum = el.querySelector('summary');
              const read = () => { const cs = getComputedStyle(el, '::details-content'); return { opacity: parseFloat(cs.opacity), size: parseFloat(cs.blockSize) }; };
              const run = () => new Promise((done) => {
                const t0 = performance.now(), frames = [];
                sum.click();
                const tick = () => { frames.push(read()); if (performance.now() - t0 < 700) requestAnimationFrame(tick); else done(frames); };
                requestAnimationFrame(tick);
              });
              (async () => { const closed = read(); const opening = await run(); const open = read(); const closing = await run(); resolve({ closed, opening, open, closing, shut: read() }); })();
            }));
            let verdict = null;
            for (let attempt = 0; attempt < 3; attempt++) {
              const r = await cycle();
              const mid = r.opening.find((f) => f.opacity > 0 && f.opacity < 1 && f.size > 0 && f.size < r.open.size);
              const closing = r.closing.find((f) => f.opacity < 1 && f.size > 0);
              verdict = { r, ok: r.closed.opacity === 0 && r.closed.size === 0 && !!mid && r.open.opacity === 1 && !!closing && r.shut.opacity === 0 };
              if (verdict.ok) break;
              if (r.closed.opacity !== 0 || r.shut.opacity !== 0) break;  // not a timing miss: the end states are wrong
            }
            if (!verdict.ok) bad(`the disclosure does not open and close over dur-2 on height and opacity: ${JSON.stringify({ closed: verdict.r.closed, open: verdict.r.open, shut: verdict.r.shut, openingFrames: verdict.r.opening.length, closingFrames: verdict.r.closing.length })}`);
          }
          for (const x of m.loops) bad(`repeats: ${x.el} ${x.what}`);
          for (const x of m.borders) bad(`hairline: ${x.el} ${x.what}`);
          for (const x of m.doubled) bad(`doubled hairline: ${x}`);
          for (const [kind, sizes] of Object.entries(m.lampSizes)) if (sizes.length > 1) bad(`${kind} lamps come in ${sizes.join(' and ')}`);
          for (const x of m.clipped) bad(`focus: ${x}`);
          if (!m.archivo) bad('Archivo is not loaded at first paint');
          if (!m.preload) bad('Archivo is not preloaded in the head');
          if (m.overflow > 0) bad(`overflows sideways by ${m.overflow}px`);
          if ([390, 1366].includes(width) && cls > 0) bad(`layout shift ${cls.toFixed(4)} (${shifts.map((s) => `${s.value.toFixed(3)} ${s.nodes.join('+')}`).join('; ')})`);
          if (SHOTS) await page.screenshot({ path: `${OUT}home-finish-${name}-${width}-${colorScheme}.png`, fullPage: true });
        }
        await ctx.close();
      }
    }
  }
}
// POINT (D3, UI review findings 1 and 2): a mouse pointed at Today's marks one after another, with the page at its top and
// with the mark in the middle of the window. Each mark's words go above the ruler and can take more or fewer lines than the
// last; the mark under the pointer must not move (0 px), whether the page can scroll or not (1024x900: the long name's third
// line on a page that fits the window), and the pointing adds no layout shift. Each mark is put in place a frame before the
// pointer moves: a script's scroll and a hover in one frame is not a reader's, and Chrome counted the pair as a shift
// (0.014-0.031 at 320 and 390 in the review's probe).
let pointed = 0;
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
for (const [name, build] of [['long_mark', FIXTURES.long_mark], ['busy_long', CASES.busy_long]]) {
  for (const [width, height] of [[320, 844], [390, 844], [820, 1180], [1024, 900], [1366, 900]]) {
    for (const where of ['top', 'mid']) {
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const bad = (m) => problems.push(`pointing at Today (${name} ${width}x${height}, ${where}): ${m}`);
      await page.addInitScript(() => {
        window.__shifts = [];
        new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ value: e.value, nodes: e.sources.map((s) => `${(s.node?.className || s.node?.nodeName || '').toString().slice(0, 30)} ${Math.round(s.previousRect.y)}>${Math.round(s.currentRect.y)}`) }); }).observe({ type: 'layout-shift', buffered: true });
      });
      await routeHome(page, wrapAtTabletWidth(build(), width));
      await page.goto(`${BASE}/`, { waitUntil: 'load' });
      try { await page.waitForSelector('.hd[data-loaded] .hd-ruler__hit', { timeout: 20000 }); } catch { bad('no mark to point at'); await ctx.close(); continue; }
      await page.waitForTimeout(1500);  // past the Now sweep
      const count = await page.locator('.hd-ruler__hit').count();
      let grownOnce = false;
      for (let i = 0; i < count; i++) {
        const at = await page.evaluate(([i, where]) => {
          const hit = document.querySelectorAll('.hd-ruler__hit')[i];
          if (where === 'top') scrollTo(0, 0); else scrollTo(0, scrollY + hit.getBoundingClientRect().top - innerHeight / 2);
          const r = hit.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          // Another mark's wider target may be over this one's middle: the mark measured is the one the pointer lands on.
          return { x, y, shown: y > 0 && y < innerHeight, under: [...document.querySelectorAll('.hd-ruler__hit')].indexOf(document.elementFromPoint(x, y)) };
        }, [i, where]);
        if (!at.shown) continue;  // below the fold with the page at its top (a phone with two asks): no pointer reaches it there
        if (at.under < 0) { bad(`mark ${i}'s middle is under something that is not a mark`); continue; }
        await frames(page);
        const before = await page.evaluate(([i]) => { window.__shifts = []; return { top: document.querySelectorAll('.hd-ruler__hit')[i].getBoundingClientRect().top, y: scrollY, words: document.querySelector('.hd-day__detail').offsetHeight }; }, [at.under]);
        await page.mouse.move(at.x, at.y);
        await frames(page);
        const after = await page.evaluate(([i]) => ({ top: document.querySelectorAll('.hd-ruler__hit')[i].getBoundingClientRect().top, y: scrollY, words: document.querySelector('.hd-day__detail').offsetHeight,
          said: document.querySelector('.hd-day__detail').textContent, shifts: window.__shifts }), [at.under]);
        const moved = after.top - before.top, grew = after.words - before.words;
        if (Math.abs(moved) > 0.5) bad(`mark ${i} moved ${moved.toFixed(1)} px under the pointer (words ${before.words}>${after.words} px, scrollY ${before.y}>${after.y}): ${JSON.stringify(after.said)}`);
        if (grew < -0.5) bad(`mark ${i}'s words took ${-grew} px less room while the pointer was in the ruler`);
        if (grew > 0.5) grownOnce = true;
        pointed++;
        if (after.shifts.length) bad(`mark ${i}: layout shift ${after.shifts.reduce((a, s) => a + s.value, 0).toFixed(4)} (${after.shifts.map((s) => s.nodes.join('+')).join('; ')})`);
      }
      if (name === 'long_mark' && !grownOnce && [320, 390, 1024].includes(width)) bad('the long name never took more room than the prompt, so this check did not test a third line');
      await ctx.close();
    }
  }
}

// Leaving the ruler by keyboard (D3, review of 4948792): focus on the longest-worded mark, then the first mark, their words
// written above the ruler (the page given room where it couldn't scroll back), then Shift+Tab. The control focus goes to must not move: letting the
// words' room or the page's room go at that moment moved it 25-45 px. The control must be in view before, so the browser
// has no reason of its own to scroll it.
for (const [name, build, width, height] of [['long_mark', FIXTURES.long_mark, 1024, 900], ['busy_long', CASES.busy_long, 390, 844], ['busy_long', CASES.busy_long, 1024, 900]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const bad = (m) => problems.push(`Shift+Tab out of Today (${name} ${width}x${height}): ${m}`);
  await routeHome(page, wrapAtTabletWidth(build(), width));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  try { await page.waitForSelector('.hd[data-loaded] .hd-ruler__hit', { timeout: 20000 }); } catch { bad('no mark to focus'); await ctx.close(); continue; }
  await page.waitForTimeout(1500);
  // The longest words first (busy_long's print name), so the first mark's words are held to their room.
  await page.evaluate(() => [...document.querySelectorAll('.hd-ruler__hit')].sort((a, b) => b.getAttribute('aria-label').length - a.getAttribute('aria-label').length)[0].focus());
  await page.waitForTimeout(100);
  await page.locator('.hd-ruler__hit').first().focus();
  await frames(page);
  const before = await page.evaluate(() => [...document.querySelectorAll('a[href], button, summary, textarea, [tabindex="0"]')].map((e) => e.getBoundingClientRect().top));
  await page.keyboard.press('Shift+Tab');
  await frames(page);
  const after = await page.evaluate(() => {
    const all = [...document.querySelectorAll('a[href], button, summary, textarea, [tabindex="0"]')], el = document.activeElement;
    return { i: all.indexOf(el), top: el.getBoundingClientRect().top, mark: el.classList.contains('hd-ruler__hit'), what: `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 30)}`, y: scrollY };
  });
  if (after.i < 0 || after.mark) { bad(`focus went to ${after.what}, not a control outside the ruler`); await ctx.close(); continue; }
  const was = before[after.i];
  if (was < 0 || was > height) bad(`${after.what} was out of view (top ${Math.round(was)}), so this did not test it`);
  else if (Math.abs(after.top - was) > 0.5) bad(`${after.what} moved ${(after.top - was).toFixed(1)} px as focus reached it (scrollY ${after.y})`);
  await ctx.close();
}

// Leaving after a long name (reviews of 1ad7a80 and 222a229, A41 D1 and D3): the longest-worded mark, then the shortest,
// then out of the ruler: by keyboard (to the first mark, then Shift+Tab; on a phone also with the page at its end, where
// a shorter page used to clamp the scroll), and by mouse, up to the Today heading and down to All systems, in one jump and
// in 5 and 20 steps (a stepped move crosses the gap between sections, where the pointer is over Home's own box). The words go
// back to their own lines (no gap of empty lines above the ruler) and what the reader went to (the control focus reached,
// or what the pointer went to) moves 0 px. Only where the page can't scroll up by what they give back may the words keep
// their room. What the reader goes to must be in view first, so the browser has no reason of its own to scroll.
const LEAVE_TO = { 'mouse-up': '#hd-day-h', 'mouse-down': '.hd-rest__all > summary' };
for (const width of [320, 390, 1024]) {
  for (const how of ['keyboard', 'keyboard-end', ...['mouse-up', 'mouse-down'].flatMap((d) => [1, 5, 20].map((n) => `${d}:${n}`))]) {
    if (how === 'keyboard-end' && width > 700) continue;  // the clamp is a phone's: a page that ends under the ruler
    const height = width < 700 ? 844 : 900, mouse = how.startsWith('mouse'), [dir, steps] = how.split(':');
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const bad = (m) => problems.push(`leaving Today after a long name (busy_long ${width}x${height}, ${how}): ${m}`);
    await routeHome(page, wrapAtTabletWidth(CASES.busy_long(), width));
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    try { await page.waitForSelector('.hd[data-loaded] .hd-ruler__hit', { timeout: 20000 }); } catch { bad('no mark'); await ctx.close(); continue; }
    await page.waitForTimeout(1500);
    const ends = await page.evaluate(() => {
      const hits = [...document.querySelectorAll('.hd-ruler__hit')], len = (e) => e.getAttribute('aria-label').length;
      const order = [...hits.keys()].sort((a, b) => len(hits[b]) - len(hits[a]));
      return [order[0], order[order.length - 1]];
    });
    for (const i of ends) {
      if (!mouse) await page.evaluate((i) => document.querySelectorAll('.hd-ruler__hit')[i].focus(), i);
      else {
        // The mark a third of the way down for leaving downward, two thirds for upward: what the pointer goes to is in view.
        const at = await page.evaluate(([i, f]) => { const h = document.querySelectorAll('.hd-ruler__hit')[i]; scrollTo(0, scrollY + h.getBoundingClientRect().top - innerHeight * f); const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, [i, dir === 'mouse-up' ? 2 / 3 : 1 / 3]);
        await frames(page);
        await page.mouse.move(at.x, at.y);
      }
      await frames(page);
    }
    const lines = () => { const d = document.querySelector('.hd-day__detail'); return Math.round(d.getBoundingClientRect().height / parseFloat(getComputedStyle(d).lineHeight)); };
    const heldLines = await page.evaluate(([src]) => eval(src)(), [lines.toString()]);
    if (!mouse) { await page.locator('.hd-ruler__hit').first().focus(); await frames(page); }
    if (how === 'keyboard-end') {
      // The page's end; then up just enough that the control Shift+Tab reaches clears the head's scroll padding (else the
      // browser scrolls it out from under the head itself), and still less than the words give back.
      const room = await page.evaluate((q) => {
        scrollTo(0, document.documentElement.scrollHeight);
        const all = [...document.querySelectorAll(q)].filter((e) => e.checkVisibility() && e.tabIndex >= 0);  // not a link in a closed disclosure
        const prev = all[all.indexOf(document.querySelector('.hd-ruler__hit')) - 1];
        const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0, under = pad + 1 - prev.getBoundingClientRect().top;
        if (under > 0) scrollBy(0, -under);
        return Math.max(0, under);
      }, 'a[href], button, summary, textarea, [tabindex="0"]');
      await frames(page);
      const giveBack = await page.evaluate(() => { const d = document.querySelector('.hd-day__detail'), h = d.getBoundingClientRect().height, m = d.style.minHeight; d.style.minHeight = ''; const own = d.getBoundingClientRect().height; d.style.minHeight = m; return h - own; });
      if (room >= giveBack) bad(`the page had to come ${Math.round(room)} px up from its end, more than the words give back (${Math.round(giveBack)}): the end is not tested`);
    }
    const focusables = 'a[href], button, summary, textarea, [tabindex="0"]';
    const tops = await page.evaluate((q) => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect().top), focusables);
    let target = null;
    if (mouse) {
      target = await page.evaluate((sel) => { const e = document.querySelector(sel); const r = e?.getBoundingClientRect(); return r && { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2, top: r.top }; }, LEAVE_TO[dir]);
      if (!target || target.y < 0 || target.y > height) { bad(`${LEAVE_TO[dir]} is not in view (${JSON.stringify(target)}), so leaving to it is not tested`); await ctx.close(); continue; }
      await page.mouse.move(target.x, target.y, { steps: Number(steps) });
    } else await page.keyboard.press('Shift+Tab');
    await frames(page);
    const after = await page.evaluate(([src, q, sel]) => {
      const d = document.querySelector('.hd-day__detail'), held = d.style.minHeight;
      d.style.minHeight = ''; const own = eval(src)(); d.style.minHeight = held;
      const all = [...document.querySelectorAll(q)], el = sel ? document.querySelector(sel) : document.activeElement;
      return { lines: eval(src)(), own, y: scrollY, i: all.indexOf(el), top: el.getBoundingClientRect().top, what: `${el.tagName.toLowerCase()} ${el.textContent.trim().slice(0, 24)}`, inRuler: !!el.closest('.hd-day__plot') };
    }, [lines.toString(), focusables, LEAVE_TO[dir] || null]);
    if (!mouse && (after.i < 0 || after.inRuler)) { bad(`Shift+Tab from the first mark left focus on ${after.what}${after.inRuler ? ' in the ruler' : ''}`); await ctx.close(); continue; }
    const was = mouse ? target.top : tops[after.i];
    const padTop = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
    if (!mouse && (was < padTop || was > height)) bad(`${after.what} was out of view (top ${Math.round(was)}), so this did not test it`);
    const moved = after.top - was;
    if (heldLines <= after.own) bad(`the short mark's words took ${heldLines} lines while held, no more than their own ${after.own}: nothing was tested`);
    if (Math.abs(moved) > 0.5) bad(`${after.what} moved ${moved.toFixed(1)} px (${Math.round(was)} to ${Math.round(after.top)}, scrollY ${after.y})`);
    if (after.lines !== after.own && after.y >= (heldLines - after.own) * 30) bad(`the words kept ${after.lines} lines, not their own ${after.own}, on a page scrolled ${after.y} px`);
    if (process.env.HOME_FINISH_SHOW_LEAVE) console.log(`leave ${width} ${how}: ${after.what} ${moved.toFixed(1)} px, words ${heldLines} -> ${after.lines} (own ${after.own}), scrollY ${after.y}`);
    pointed++;
    await ctx.close();
  }
}

// A turned tablet (review of 4948792): a tap that doesn't focus (iOS) gives the page room for the long name's third line,
// and turning the tablet must not leave that room, measured in px for the old width, under the foot (it left 367 px).
{
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 1366 }, hasTouch: true, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const bad = (m) => problems.push(`turned tablet (long_mark 1024x1366 to 1366x1024): ${m}`);
  await routeHome(page, wrapAtTabletWidth(longMark(), 1024));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  try {
    await page.waitForSelector('.hd[data-loaded] .hd-ruler__hit', { timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.querySelector('.hd-ruler__hit').dispatchEvent(new MouseEvent('mouseenter')));
    const held = await page.evaluate(() => document.documentElement.style.minHeight);
    if (!held) bad('the tap gave the page no room, so the turn is not tested');
    await page.setViewportSize({ width: 1366, height: 1024 });
    await page.waitForTimeout(300);
    const left = await page.evaluate(() => ({ min: document.documentElement.style.minHeight, room: document.documentElement.scrollHeight - document.documentElement.clientHeight, natural: (() => { const d = document.documentElement; const m = d.style.minHeight; d.style.minHeight = ''; const r = d.scrollHeight - d.clientHeight; d.style.minHeight = m; return r; })() }));
    if (left.min || left.room > left.natural) bad(`the room stayed after the turn (min-height ${left.min}, ${left.room - left.natural} px more scroll than the page has)`);
  } catch (e) { bad(`no mark to tap (${e.message})`); }
  await ctx.close();
}

// A refresh never moves focus or scroll (D3), a failed one included: the page keeps the sentence's rows, and the banner that
// says the refresh failed goes in above the page without moving what is on screen. The reader is looking at the control
// they focused, so that is the mark (not a heading above it: text between the two, such as the day note or "Fine when last
// read", grows when the read fails and used to slide the control away).
for (const [name, width] of [['printing', 390], ['printing', 1366], ['calm', 390], ['calm', 1366], ['stale_source', 390], ['stale_source', 1366]]) {
  for (const [label, pick] of [['the All systems summary', '.hd-rest__all > summary'], ['a link in Needs you', '.hd-needs a[href]'], ['the Heads up summary', '.hd-heads-up > summary']]) {
    const ctx = await browser.newContext({ viewport: { width, height: 500 }, colorScheme: 'light', serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const bad = (m) => problems.push(`failed refresh (${name} ${width}, ${label}): ${m}`);
    const down = { on: false };
    await routeHome(page, CASES[name]());
    await page.route('**/api/now', (route) => (down.on ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: down"}' }) : route.fallback()));
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.waitForSelector('.hd-rest__all > summary, .hd-needs', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1500);
    const spot = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el || !el.getClientRects().length) return null;
      el.focus({ preventScroll: true });
      window.scrollTo(0, 200);
      return { y: window.scrollY, top: el.getBoundingClientRect().top, max: document.documentElement.scrollHeight - innerHeight, tag: el.tagName, text: el.textContent.trim().slice(0, 30) };
    }, pick);
    if (!spot) { if (!(label !== 'the All systems summary' && name !== 'printing')) bad(`no ${pick} to focus`); await ctx.close(); continue; }
    if (spot.y !== 200) { bad(`the page can't be scrolled to 200 (scrollY ${spot.y}, room ${spot.max})`); await ctx.close(); continue; }
    down.on = true;
    await page.waitForFunction(() => document.querySelector('.hd')?.dataset.read === 'failed', null, { timeout: 25000 }).catch(() => bad('Home never marked the failed refresh'));
    await page.waitForFunction(() => !document.querySelector('.page-notice')?.hidden, null, { timeout: 5000 }).catch(() => bad('the notice never showed'));
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ y: window.scrollY, top: document.activeElement?.getBoundingClientRect().top, tag: document.activeElement?.tagName, text: document.activeElement?.textContent.trim().slice(0, 30) }));
    if (after.tag !== spot.tag || after.text !== spot.text) bad(`focus moved from ${spot.tag} "${spot.text}" to ${after.tag} "${after.text}"`);
    const kept = await page.evaluate(() => ({ asks: document.querySelectorAll('.hd-needs__list > .ui-needs > .ui-need').length, mark: document.querySelector('.hd-needs__earlier')?.textContent }));
    if (kept.asks && kept.mark !== 'As last read.') bad(`kept ask rows are not marked as last read (${JSON.stringify(kept)})`);
    if (!kept.asks && kept.mark) bad('the "As last read." line is there with no ask row kept');
    if (!(Math.abs(after.top - spot.top) <= 1)) bad(`the focused control moved: its top went from ${spot.top} to ${after.top} (scrollY 200 to ${after.y})`);
    // And the good read that follows the failed one: lines above the control go ("Fine when last read", "As last read"), and
    // the control must still sit where it was, with the same focus.
    down.on = false;
    await page.waitForFunction(() => !document.querySelector('.hd')?.dataset.read && document.querySelector('.page-notice')?.hidden, null, { timeout: 25000 }).catch(() => bad('Home never recovered'));
    await page.waitForTimeout(400);
    const back = await page.evaluate(() => ({ y: window.scrollY, top: document.activeElement?.getBoundingClientRect().top, tag: document.activeElement?.tagName, text: document.activeElement?.textContent.trim().slice(0, 30) }));
    if (back.tag !== spot.tag || back.text !== spot.text) bad(`after recovery, focus moved from ${spot.tag} "${spot.text}" to ${back.tag} "${back.text}"`);
    if (!(Math.abs(back.top - spot.top) <= 1)) bad(`after recovery, the focused control moved: its top went from ${spot.top} to ${back.top} (scrollY 200 to ${back.y})`);
    await ctx.close();
  }
}
// The same on a page that is not Home (/devices, which redraws its tiles on every good read): fail the read, let it recover,
// and the page stays where it was.
for (const width of [390, 1366]) {
  const ctx = await browser.newContext({ viewport: { width, height: 500 }, colorScheme: 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const bad = (m) => problems.push(`failed refresh (/devices ${width}): ${m}`);
  const down = { on: false };
  const accessories = Array.from({ length: 24 }, (_, i) => ({ id: `a${i}`, name: `Lamp ${i}`, kind: 'light', on: i % 2 === 0, control: 'On', reachable: true, room: 'Hall' }));
  await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"role":"owner","name":"Owner"}' }));
  await page.route('**/api/needs', (route) => route.fulfill({ contentType: 'application/json', body: '{"needs":[]}' }));
  await page.route('**/api/laundry', (route) => route.fulfill({ contentType: 'application/json', body: '{"configured":false}' }));
  await page.route('**/api/home', (route) => (down.on ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"fixture: down"}' })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify({ connected: true, accessories, favourites: [] }) })));
  await page.goto(`${BASE}/devices`, { waitUntil: 'load' });
  await page.waitForSelector('.page-devices .tile', { timeout: 20000 }).catch(() => bad('no tiles'));
  await page.waitForTimeout(1500);
  const mark = () => page.evaluate(() => ({ y: window.scrollY, page: document.querySelector('.page-devices').getBoundingClientRect().top, tile: document.querySelectorAll('.page-devices .tile')[12]?.getBoundingClientRect().top, notice: !document.querySelector('.page-notice').hidden }));
  await page.evaluate(() => window.scrollTo(0, 200));
  const spot = await mark();
  if (spot.y !== 200) { bad(`the page can't be scrolled to 200 (scrollY ${spot.y})`); await ctx.close(); continue; }
  down.on = true;
  await page.waitForFunction(() => !document.querySelector('.page-notice')?.hidden, null, { timeout: 25000 }).catch(() => bad('the notice never showed'));
  await page.waitForTimeout(400);
  const failed = await mark();
  if (!(Math.abs(failed.page - spot.page) <= 1 && Math.abs(failed.tile - spot.tile) <= 1)) bad(`the failed read moved the page: tile top ${spot.tile} to ${failed.tile}, page top ${spot.page} to ${failed.page}`);
  down.on = false;
  await page.waitForFunction(() => document.querySelector('.page-notice')?.hidden, null, { timeout: 25000 }).catch(() => bad('the page never recovered'));
  await page.waitForTimeout(400);
  const back = await mark();
  if (!(Math.abs(back.page - spot.page) <= 1 && Math.abs(back.tile - spot.tile) <= 1)) bad(`after recovery the page moved: tile top ${spot.tile} to ${back.tile}, page top ${spot.page} to ${back.page} (scrollY 200 to ${back.y})`);
  await ctx.close();
}
// A first read that takes long (D3): the head says "Loading Home…" under its skeleton from the start, the page below stays
// unpainted, nothing moves when the answer lands, and with reduced motion the line is plain text.
for (const reduced of [false, true]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const bad = (m) => problems.push(`slow first read${reduced ? ' (reduced motion)' : ''}: ${m}`);
  await page.addInitScript(() => {
    window.__shifts = [];
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push(e.value); }).observe({ type: 'layout-shift', buffered: true });
  });
  await routeHome(page, CASES.printing());
  await page.route('**/api/now', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.fallback(); });
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const wait = await page.evaluate(() => {
    const line = document.querySelector('.hd-loading');
    const main = document.querySelector('.ui-shell-main');
    const cs = line && getComputedStyle(line);
    return { text: line?.textContent, role: line?.getAttribute('role'), inHead: !!line?.closest('#page-title'), shown: !!line?.getClientRects().length, motion: cs && (parseFloat(cs.animationDuration) > 0.001 && cs.animationName !== 'none' ? cs.animationName : ''),
      skeletons: document.querySelectorAll('#page-title .ui-skeleton').length, mainHidden: getComputedStyle(main).visibility === 'hidden' };
  });
  if (wait.text !== 'Loading Home…' || !wait.shown) bad(`the head does not say it is loading (${JSON.stringify(wait)})`);
  if (wait.role !== 'status' || wait.inHead) bad(`the loading line is not its own status outside the h1 (${JSON.stringify(wait)})`);
  if (wait.skeletons < 1) bad('the head skeleton is not there while the line is');
  if (!wait.mainHidden) bad('the page below the head is painted before the first read');
  if (wait.motion) bad(`the loading line animates (${wait.motion})`);
  try { await page.waitForSelector('#page-title .ui-say__s', { timeout: 20000 }); } catch { bad('the head never said a sentence'); }
  await page.waitForTimeout(1500);
  const done = await page.evaluate(() => ({ line: !!document.querySelector('.hd-loading'), cls: window.__shifts.reduce((a, v) => a + v, 0) }));
  if (done.line) bad('"Loading Home…" is still there after the first read');
  if (done.cls > 0) bad(`layout shift ${done.cls.toFixed(4)} when the answer landed`);
  await ctx.close();
}
await homeRulerEdges(browser, BASE, problems);
await browser.close();
if (kitOwned.size) console.log(`the kit's own parts off Home's scale (appliance-ui's, listed not failed): ${[...kitOwned].sort().join('; ')}`);
if (problems.length) { console.error(problems.join('\n')); console.error(`\n${problems.length} problem(s)`); process.exit(1); }
console.log(`home-finish: ${STATES.length} states x ${SIZES.length} sizes x 2 schemes, no problems; pointing at Today: ${pointed} marks held`);
