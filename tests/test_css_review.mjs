// CSS review, 4 Nov 2026: what the shell's stylesheets must keep. Focus you can see, error text you can read in both
// themes, the Print lab's buttons styled, 44 px targets on a phone, one owner for .timeline and .meter, and a camera
// view that fits the visible screen on an iPhone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = (f) => readFileSync(new URL(`../hub/static/${f}`, import.meta.url), 'utf8');
const ALL = ['app.css', 'pages.css', 'enhance.css', 'components.css', 'home.css', 'wall.css', 'lab.css'];

test('the focus ring is solid accent, not the 10% wash', () => {
  // Step 13, H17: the shell draws the kit's ring (DESIGN.md: 2px accent, offset 2px) as an outline, not a private --ring.
  const app = css('app.css');
  assert.doesNotMatch(app, /--ring\b/);
  const rules = [...app.matchAll(/([^{}]*:focus-visible[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length >= 6, 'the shell styles its own focus');
  for (const [, sel, body] of rules) {
    assert.match(body, /outline: 2px solid var\(--ui-accent\)/, sel.trim());
    assert.doesNotMatch(body, /accent-soft|outline: none/, sel.trim());
  }
});

test('error text uses the error colour, never the ink meant for text on a red fill', () => {
  for (const f of ALL) {
    for (const line of css(f).split('\n')) {
      assert.doesNotMatch(line, /(?<![-\w])color:\s*var\(--bad-ink/, `${f}: ${line.trim()}`);
    }
  }
});

test("the Print lab's button classes are styled, at least 44 px tall", () => {
  const lab = css('lab.css');
  for (const c of ['btn-primary', 'btn-outline', 'btn-subtle']) assert.match(lab, new RegExp(`\\.${c}\\b[^{]*\\{`), c);
  assert.match(lab, /\.btn-primary,[\s\S]{0,120}\{[^}]*min-height:\s*var\(--ui-target\)/);
});

test('on a phone the page strips, Search, Restart, the theme link and the Site map links are 44 px targets', () => {
  const touch = [...css('enhance.css').matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  // A10 D2 (plan decision 4): a target's size follows the pointer, not the window's width, so a touch screen of any
  // width gets 44 px, and the rail's own links are in the list.
  assert.doesNotMatch(css('enhance.css'), /@media \(max-width: 860px\), \(pointer: coarse\)/);
  // The tabs are the kit's ui-tabs (2.16), 48 px everywhere, so they need no touch rule here (A23 P4).
  for (const sel of ['.top-cmd-btn', '.service-list .status-side .btn', '.link-btn', '.more-group > h2 a', '#theme-btn']) {
    assert.ok(touch.includes(sel), `${sel} is in a touch block`);
  }
  // The rail's links are the kit's (ui-rail): 44 px at every width, so no rule of ours.
  // Since kit 2.36 that 44 px is the kit's one touch-target token.
  assert.match(readFileSync(new URL('../hub/static/ui/shell.css', import.meta.url), 'utf8'), /\.ui-rail a\{[^}]*min-height:var\(--ui-target\)/);
  assert.match(readFileSync(new URL('../hub/static/ui/tokens.css', import.meta.url), 'utf8'), /--ui-target:44px;/);
});

test("Home's disclosures, All systems rows and ruler marks are at least 44 px targets everywhere", () => {
  const home = css('home-dashboard.css');
  // Both disclosures (Heads up, All systems) are one rule, .hd-summary.
  assert.match(home, /\.hd-summary \{[^}]*min-height: var\(--ui-target\)/);
  assert.match(home, /\.hd-sys__row \{[^}]*min-height: var\(--ui-target\)/);
  // A41 D1: the ruler's rows are whole --ui-s-4 steps. Three steps are 48 px at the smallest root (1rem = 16 px), so a mark,
  // which is as tall as its track, is still a full 44 px target at every size; the root only grows from there.
  assert.match(home, /\.hd-ruler__track \{[^}]*height: calc\(var\(--ui-s-4\) \* 3\)/, 'a mark is as tall as its track, and as wide as max(its length, the target)');
  assert.ok(3 * 16 >= 44, 'three steps at the smallest root are at least the 44 px target');
});

test('.timeline and the pill .meter each have one owner', () => {
  assert.doesNotMatch(css('enhance.css'), /^\.timeline\b/m, 'the movies drive timeline is styled by pages.css only');
  assert.match(css('pages.css'), /\.meter:not\(:has\(> \.meter-bar\)\)/, 'the pill meter does not catch the bar meter');
});

test('the camera view fits the visible screen, not 100vh', () => {
  const block = css('home.css').match(/\.cam-modal \{[\s\S]*?\.cam-modal-img \{[\s\S]*?\}/)[0];
  assert.doesNotMatch(block, /100vh|100vw/);
});

test('a breadcrumb inside the page grid adds no margin to the row gap; one above the page keeps its own', () => {
  // Kit audit of 26 Nov, row 4. Measured in a browser by tests/browser/missions.mjs (1b).
  const enhance = css('enhance.css');
  assert.match(enhance, /^\.page > \.page-trail \{ margin: 0; \}$/m);
  assert.match(enhance, /^\.page-trail \{[^}]*margin: 0 0 var\(--ui-s-4\);/m, 'main.js draws its trail above .page, outside the grid');
  assert.match(css('pages.css'), /^\.page \{ display: grid; gap: /m);
  assert.match(css('pages.css'), /^\.page-mission > div:empty \{ display: none; \}$/m, 'the empty notice slot holds no row between the trail and the plate');
});

// DESIGN.md, Type (1 Dec 2026): three weights and no others, and sentence case with no all-caps labels. The kit's own
// files (hub/static/ui) and vendored libraries are not Pi Hub's to change; every other stylesheet and script is held.
test("Pi Hub's own styles use only the contract's three weights and never draw capitals", () => {
  const dir = new URL('../hub/static/', import.meta.url);
  const own = [
    ...readdirSync(dir).filter((f) => f.endsWith('.css') || f === 'index.html'),
    ...readdirSync(new URL('js/', dir)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
  ];
  assert.ok(own.length > 60 && own.includes('wall.css') && own.includes('js/lab-v2.js'), "the hub's own files were found");
  let weights = 0;
  for (const f of own) {
    const src = css(f);
    assert.doesNotMatch(src, /text-transform\s*:\s*(uppercase|capitalize)|textTransform/, `${f}: no capitals by style`);
    for (const m of src.matchAll(/font-weight\s*:\s*([\w-]+)|fontWeight\s*[:=]\s*["']?([\w-]+)|\bfont\s*:\s*(\d{3}|bold|bolder|lighter)\b/g)) {
      const w = m[1] || m[2] || m[3];
      weights += 1;
      assert.ok(['400', '600', '700', 'inherit'].includes(w), `${f}: font weight ${w}`);
    }
  }
  assert.ok(weights >= 100, 'the weights were found');
});

// The wall is read from across a room. Its tile headings and badge were capitals at .78em and .7em; in sentence case
// (DESIGN.md, Writing) they are 1em and .9em, so the lower-case letters are as tall as the capitals were (measured at
// 1920 x 1080: x-height 11.4 and 10.2 px against cap heights of 11.6 and 10.4).
test("the wall's tile headings and badge keep the letter height their capitals had", () => {
  const home = css('home.css');
  assert.match(home, /\.wall-tile h2, \.kiosk-light-head h2, \.wall-favourites-head h2 \{[^}]*font-size: 1em;\s*line-height: 1\.05;/);
  // The tight line keeps each heading's box the height it was, so the next hours and Coming up are not pushed down.
  // The Favourite controls heading is one of these headings: no rule of its own may give it another size.
  for (const f of ALL) assert.doesNotMatch(css(f), /\.home-favourites[^{}]*\.section-title[^{}]*\{[^}]*font-size/, `${f}: the favourites heading has its own size`);
  assert.match(home, /\.kiosk-badge \{ font-size: \.9em;/);
});
