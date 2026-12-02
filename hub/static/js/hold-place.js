// What the reader is on stays where it is on screen through a change above it (A41 D3): a refresh's notice, a note that
// wraps, a Today mark's words. `change` runs with the browser's own scroll anchoring held off (it would pick its own anchor
// and add its own move), then the page scrolls by what `moved()` measures: how far the reader's mark went. `atTop: false`
// leaves a page at its very top where it is. At the page's end there may be no room to scroll, and the mark moves by what
// is left. No `behavior`: nothing under hub/static makes scrolling smooth (tests/test_home_day.mjs keeps it so).
export function holdPlace(change, moved, { atTop = true } = {}) {
  const root = document.documentElement;
  root.style.overflowAnchor = "none";
  try {
    change();
    const by = moved();
    if (by && (atTop || window.scrollY > 0)) window.scrollBy(0, by);
  } finally { root.style.overflowAnchor = ""; }
}
