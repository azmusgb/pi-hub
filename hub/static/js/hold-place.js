// What the reader is on stays where it is on screen through a change above it (A41 D3): a refresh's notice, a note that
// wraps, a Today mark's words. `change` runs with the browser's own scroll anchoring held off (it would pick its own anchor
// and add its own move), then the page scrolls by what `moved()` measures: how far the reader's mark went. `atTop: false`
// leaves a page at its very top where it is. At the page's end there may be no room to scroll, and the mark moves by what
// is left. No `behavior`: nothing under hub/static makes scrolling smooth (tests/test_hold_place.mjs keeps it so).
export function holdPlace(change, moved, { atTop = true } = {}) {
  const root = document.documentElement;
  root.style.overflowAnchor = "none";
  try {
    change();
    const by = moved();
    if (by && (atTop || window.scrollY > 0)) window.scrollBy(0, by);
  } finally { root.style.overflowAnchor = ""; }
}

// A refresh's hold (main.js holdScroll): the mark is the control the reader had focused (`before.control`, taken before
// the change), or the new copy focus went to when the page redrew it; with no focus left inside, the page's own top. A page
// at its very top stays there: the notice shows above it and the reader sees the page's start, as they did.
export function holdMark(pageRoot, before, change) {
  const top = (el) => el.getBoundingClientRect().top;
  const control = before.control;
  holdPlace(change, () => {
    const now = document.activeElement;
    const kept = control && (control.isConnected ? control : pageRoot.contains(now) && now !== pageRoot ? now : null);
    return kept ? top(kept) - before.controlTop : top(pageRoot) - before.page;
  }, { atTop: false });
}
