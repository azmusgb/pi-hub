// Short landscape phones (iPhone 16 Pro Max, 956 x 440): the shell switch (app.css) takes the nav to the bottom and the
// page to one full-width column, so nothing sits left of the page and the Dynamic Island / notch lies over its left edge.
// The kit pads the head and main for the right inset only (its rail covers the left on a wide screen). The same switch
// that removes the rail must give the page the left inset. Seen live 8 Dec 2026 in the iOS Simulator: the Movies search
// box read "earch movies and shows".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../hub/static/app.css', import.meta.url), 'utf8');

// The body of the first @media block whose prelude is the shell switch and whose body switches the shell to one column.
function shellSwitchBodies(css) {
  const bodies = [];
  // The exact conditions of the tab-bar switch: 860 px wide, or a short, coarse-touch landscape phone.
  const re = /@media\s*\(max-width:\s*860px\)\s*,\s*\(orientation:\s*landscape\)\s*and\s*\(max-height:\s*500px\)\s*and\s*\(max-width:\s*960px\)\s*and\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*\{/g;
  for (let m; (m = re.exec(css)); ) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < css.length && depth > 0) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0, i++;
    assert.equal(depth, 0, 'the shell-switch media block is balanced');
    bodies.push(css.slice(re.lastIndex, i - 1));
  }
  return bodies;
}

function leftPadded(body, selector) {
  const bare = body.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.split(',').some((s) => s.trim() === selector));
  // Exactly the padding-left longhand, and the kit's gutter as the floor, so a smaller gutter or the wrong side cannot pass.
  return rules.some(([, , decl]) => /(^|[;\s])padding-left\s*:\s*max\(\s*var\(--ui-s-4\)\s*,\s*env\(safe-area-inset-left\s*,\s*0px\)\s*\)/.test(decl));
}

test('the shell switch finds its media block', () => {
  assert.ok(shellSwitchBodies(app).some((b) => /\.ui-shell\s*\{[^}]*grid-template-columns/.test(b)), 'the block that makes the shell one column');
});

test('where the shell is one column, the head and the page keep clear of the left notch', () => {
  const body = shellSwitchBodies(app).find((b) => /\.ui-shell\s*\{[^}]*grid-template-columns/.test(b));
  assert.ok(body, 'the shell-switch block exists');
  assert.ok(leftPadded(body, '.ui-shell-main'), '.ui-shell-main pads the left safe-area inset');
  assert.ok(leftPadded(body, '.ui-shell-head'), '.ui-shell-head pads the left safe-area inset');
  // The footer is a sibling of main, not inside it, and starts at the same left edge.
  assert.ok(leftPadded(body, '.foot'), '.foot pads the left safe-area inset');
});
