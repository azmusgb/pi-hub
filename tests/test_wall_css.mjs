// The wall board's own stylesheet (hub/static/wall.css, moved out of home.css unchanged): it must load right after
// home.css, so the cascade is what it was when the rules lived there, and the service worker must precache it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../hub/static/${f}`, import.meta.url), 'utf8');
const links = (html) => [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);

function wallCssProblems(html, sw) {
  const out = [];
  const l = links(html);
  const home = l.indexOf('/static/home.css');
  if (l.indexOf('/static/wall.css') !== home + 1 || home < 0) out.push('wall.css is not linked straight after home.css');
  const files = sw.match(/const FILES = \[([^\]]*)\]/)?.[1] ?? '';
  if (!files.includes('"/static/wall.css"')) out.push('wall.css is not in the service worker FILES');
  return out;
}

test('wall.css is linked right after home.css and precached by the service worker', () => {
  assert.deepEqual(wallCssProblems(read('index.html'), read('sw.js')), []);
});

test('the check fails when wall.css is unlinked, linked out of order, or not precached', () => {
  const html = read('index.html'), sw = read('sw.js');
  const link = '  <link rel="stylesheet" href="/static/wall.css">\n';
  assert.ok(html.includes(link));
  assert.equal(wallCssProblems(html.replace(link, ''), sw).length, 1);
  assert.equal(wallCssProblems(html.replace(link, '').replace('</head>', `${link}</head>`), sw).length, 1);
  assert.equal(wallCssProblems(html, sw.replace('"/static/wall.css", ', '')).length, 1);
});

test('the wall board rules live in wall.css, not home.css', () => {
  assert.match(read('wall.css'), /^\.wall-board \{/m);
  assert.doesNotMatch(read('home.css'), /^\.wall-board \{/m);
});
