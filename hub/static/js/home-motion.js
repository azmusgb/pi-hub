// Home's motion (amendment A41 D2): the whole list, on the kit's durations and easing, and none of it under reduced motion.
// A press or hover tint, a disclosure and a collapsing row are CSS transitions (home-dashboard.css); the sentence's fade and
// a changed value's tint are played here, once; the Now line's sweep is home-day.js. Nothing else on Home moves.

export const moves = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: no-preference)")?.matches;

// A kit token's value from the root ("--ui-dur-1" is "120ms").
const token = (name) => globalThis.getComputedStyle?.(globalThis.document?.documentElement)?.getPropertyValue(name)?.trim() || "";

// One animation of `el`, once, over the kit's duration `dur` (a token name). Null (and nothing moves) under reduced motion,
// with no animation support, or when the token can't be read.
export function playOnce(el, keyframes, dur = "--ui-dur-1") {
  const duration = parseFloat(token(dur));
  if (!moves() || typeof el?.animate !== "function" || !(duration > 0)) return null;
  return el.animate(keyframes, { duration, easing: token("--ui-ease") || "ease", iterations: 1 });
}

// New words replace the old: a fade in (the head's aria-live announces them once).
export const fade = (el) => playOnce(el, [{ opacity: 0 }, { opacity: 1 }]);

// A value that changed on a refresh: a tint that clears.
export const tint = (el) => playOnce(el, [{ backgroundColor: "color-mix(in srgb, var(--ui-text) 14%, transparent)" }, { backgroundColor: "transparent" }]);

// An ask dealt with collapses in place (CSS: .is-clearing, --ui-dur-2) and resolves when it has; at once when nothing moves.
// The caller then lets the kit take the row out, which moves focus to the next row, never to the top of the page.
export async function collapseRow(row) {
  if (!row?.isConnected || !moves() || typeof row.getAnimations !== "function") return;
  row.style.blockSize = `${row.getBoundingClientRect().height}px`;
  row.classList.add("is-clearing");
  void row.offsetHeight;  // the start of the transition is the height it has now
  row.style.blockSize = "0";
  await Promise.allSettled(row.getAnimations().map((a) => a.finished));
}
