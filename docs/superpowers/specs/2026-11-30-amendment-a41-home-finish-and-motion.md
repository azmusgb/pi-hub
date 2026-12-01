# Amendment A41: Home is finished to one standard (rhythm, type, states) and moves only to explain a change

Date: 2026-11-30 · Status: **proposed** (approved when the owner merges this PR; D1-D5 as recommended) · Amends:
- **A40** (`2026-11-29-amendment-a40-home-sentence-first.md`): adds the finish standard to its build; A40's layout and
  decisions D1-D7 are unchanged.
- **A8** D1: the Now sweep stays; this adds the full list of what else may move on Home.
- appliance-ui `DESIGN.md` "Motion" and "Home": no kit change. Home uses the kit's two durations and its easing; the list
  of allowed movements below is Home's own.

Read on 30 Nov 2026: pi-hub at `6375136`, appliance-ui 2.39.0. Evidence: the owner, after the A40 build was done, asked
for Home to be "more deliberate, polished, smooth and premium", and in the same message group had rejected a plugin's
scroll-animation pitch by not adopting it. Under the frozen baseline this is a proposal until this PR merges; nothing here
is built by being said.

## Why

A40 fixes what Home says and in what order. It does not say how finished the page is: how steady its spacing is, how the
numbers are set, how a refresh or an action looks, and what is allowed to move. "Smooth" and "premium" can be read as
effects (scroll reveals, hover lifts, staggered entrances). The design contract reads them the other way: calm, motion only
to explain a change. This amendment writes the second reading down so the work has a measurable target and effects are
refused by a test, not by taste.

## Goals, non-goals, anti-goals

Goals: Home's spacing, type and alignment follow one rhythm everywhere on the page; every state of every part is designed
(nothing falls back to a default look or jumps); movement happens only when it answers a person's action or shows what
changed, and is instant under reduced motion; each of these is something a test can fail.

Non-goals: a new token, component, typeface or colour; scroll-triggered motion; any other page (each gets its own
amendment if the owner wants it); the wall, desk and Local AI's Home; the Today ruler's lanes (A40 D3).

Anti-goals: movement that carries meaning (a state is never told by motion, colour or hover alone); motion that delays
reading or acting; a layout shift while the owner is reading or aiming at a control.

## Decisions (recommended answers first)

**D1. One vertical rhythm and one type scale.** *Recommended:* on Home the gap between sections is `--ui-s-6`, between rows
`--ui-s-4` inside hairlines (`--ui-line`), and nothing else sets a vertical distance. The sentence is `--ui-fs-7`, its
second line `--ui-fs-5`, section headings `--ui-fs-5` at `--ui-stretch-heading`, body `--ui-fs-4`, notes `--ui-fs-3`.
Every figure that is the point of a row (percent, degrees, times, counts) uses the readout face
(`--ui-stretch-readout`) with tabular figures. One left edge for text; the page keeps its max width; the ruler's rows are
multiples of `--ui-s-4`. A lamp is optically aligned to its row's first line of text. *Alternative:* leave spacing as the
build left it and fix only what the UI review finds.

**D2. What may move on Home (the whole list).** *Recommended:*
- a press or hover tint on a control, `--ui-dur-1`;
- a disclosure ("All systems", an ask's `more`) opening and closing, `--ui-dur-2` on height and opacity;
- an ask clearing after the owner acts on it: the action reads sent, accepted, done in place, then the row collapses over
  `--ui-dur-2`, and focus moves to the next row, never to the page top;
- a changed value tinting once for `--ui-dur-1` after a refresh, so what changed is visible without moving anything;
- the sentence changing: the new text replaces the old with a `--ui-dur-1` fade, and `aria-live` announces it once;
- the Now sweep on first load (A8 D1), once.

Everything else is still: no scroll-triggered reveal, no parallax, no staggered entrance, no hover lift, no looping
decoration. All of the above use `--ui-ease` and become instant under `prefers-reduced-motion`. *Alternative:* the owner
names more effects; each is then listed here with its reason before it is built.

**D3. No layout shift.** *Recommended:* a part that loads or refreshes reserves its final size (the skeleton has the
final layout's rows and heights; text swaps do not change a row's height unless the content does). A refresh never moves
focus or scroll. Measured cumulative layout shift on Home is 0 after first paint at 390 and 1366 px. *Alternative:* none
that I would recommend.

**D4. Finish checklist.** *Recommended:* hairlines are 1 px in `--ui-line` and never doubled; lamps share one size and
shape per state; focus rings are never clipped (including at the page edge and inside the disclosure); the vendored
Archivo is loaded before first paint so there is no swap flash; dark and light carry the same hierarchy (contrast from
the kit's `docs/contrast.md`, never eyeballed); a long name, a missing value, a target of 0 and a busy day each have a
designed look. *Alternative:* the UI review's list is the only standard.

**D5. The standard is tested.** *Recommended:* a test fails when Home's computed `transition-duration` or
`animation-duration` is anything other than `--ui-dur-1`, `--ui-dur-2` or the Now sweep's own, when `animation-iteration-count`
is not 1 outside the skeleton, when any rule on Home sets a transform on `:hover`, or when a scroll listener or
`IntersectionObserver` is added to the Home modules; the existing width sweep and axe run on every PR touching Home;
layout shift (D3) is measured in the browser check. *Alternative:* review by eye, which is how effects creep back.

## Decided differences

- **D3, the page below the head is unpainted until the first read is drawn.** D3 asks for a skeleton with the final layout's
  heights, but Home's final height depends on the answer (how many asks, whether Needs you is drawn at all, the Heads up
  line), so a skeleton of the page would shift when it landed. Until the first read is drawn (and Archivo is ready, at most
  1.5 s) only the head shows: its two skeleton lines and "Loading Home...". Nothing visible moves, and cumulative layout
  shift stays 0. The wait is bounded by the read: at most about 36 s (the hub's own 30 s limit, then the 6 s the other
  sources get), and 45 s at the shell's deadline, which draws what Home has as a failed read.

## Acceptance

- At 390, 820 and 1366 px, in both themes, Home's vertical distances are the D1 steps and nothing else (a script lists
  every computed margin, padding and gap on Home and none is off the scale).
- Every movement in D2 is present and nothing outside D2 moves; under reduced motion none animates.
- Cumulative layout shift on Home after first paint is 0 at 390 and 1366 px; a refresh while a control is focused leaves
  focus where it was.
- An ask acted on reads sent, accepted, done, and the row collapses without moving focus to the top.
- The D5 tests exist, fail on a deliberate violation, and pass.
- Both the width sweep (320 to 2560 px, both themes) and axe pass; the literals check does not rise; no new token.

## Not measured

- How it feels on the iPad on its side and on the TV (the TV browser's frame rate is unknown).
- Whether the owner wants any effect outside D2: the owner said "smooth and premium" and did not name one.
- The Today ruler on a day with many releases and several prints (A40's states cover it, not this amendment).
