# Amendment A39: Each reading and each ask has one page that draws it in full; the others show a line and a link

Date: 2026-11-29 · Status: **proposed** (approved when the owner merges this PR; D1-D3 as recommended) · Amends:
- **A7** (`2026-11-04-amendment-a7-one-page.md`): the page anatomy (one faceplate per page) is kept, but a faceplate for a
  reading is drawn on its own area's page only.
- **A8** and baseline section 5.5 (Home is Today, Needs you, Systems): Home does not repeat the Workshop's faceplate.
- **A36** (Needs you vs Heads up): the same ask reads the same wherever it is drawn.

Read on 29 Nov 2026: pi-hub at `24b5736`. Evidence: four phone screenshots of Home and Workshop (iPhone, dark, 8:20),
sent by the owner with "Home and workshop have duplicated content". Under the frozen baseline this is a proposal until
this PR merges; nothing here is built by being said.

## Why

The owner opened Home and Workshop while the X2D printed and saw the same things twice:

| Content | Home | Workshop |
|---|---|---|
| Headline | "The X2D is 53% through its print, done about 5:40 PM." | "The X2D is 53% through Rift10 pair70 clean x2d with hbs. About 9 h 20 min left, done around 5:40 PM." |
| Printer faceplate | Bambu X2D, Printing, progress bar, layer 614/1306, nozzle, bed, AMS 39% RH, PLA, **Pause the print** | The same card, with the same readings and the same button |
| Printer, again | **Systems** list: X2D, Printing, the same layer, nozzle, bed, PLA and AMS | (n/a) |
| The E-028 ask | "E-028: Fix the plan" with the guard's reason ("geometry mesh differs … declare it as a dependent adjustment or fix the plan") | "E-028: Fix the plan" with a different detail ("Look at: the display face's top 20 mm …"), the experiment's judging note |

Home shows the printer three times (headline, card, Systems row) and Workshop once more, and Pause is on two pages. The
ask on the two pages disagrees with itself, which is a defect, not a layout choice (`hub/static/js/workshop.js:1795`
builds the detail from `judge_on` for every lab need; fixed separately, see D3).

## Goals, non-goals, anti-goals

Goals: a reading's full drawing (faceplate, camera, controls) is on one page; elsewhere it is a line with a link; an ask
reads the same wherever it appears.

Non-goals: removing the Home tab's or Workshop tab's badge (both count the same ask by design, A36); changing the wall or
desk layouts (the wall keeps its own board); changing Local AI's Home or the display.

Anti-goals: hiding a printer fault from Home because the card moved (a stop, a pause, a failed print or an HMS alert
stays an ask in Needs you on Home); a control (Pause) moving away from the only place it can be reached on a phone without
a replacement path.

## Decisions (recommended answers first)

**D1. Where the printer is drawn in full.** *Recommended:* Workshop owns the faceplate, camera and Pause. Home keeps the
headline, the Systems row (one line per system, with a link to Workshop) and Needs you. Home draws no printer faceplate
and no Pause. *Alternative:* keep the card on Home and drop the Systems X2D row, and Workshop keeps its card too (this
leaves Home and Workshop duplicated, so it only removes the repeat inside Home).

**D2. One headline for the printer.** *Recommended:* Home's headline says what needs the owner first and the printer in
one short clause ("The X2D is 53% through its print, done about 5:40 PM"); Workshop's headline names the job and the time
left. No other line on Home repeats those figures except the Systems row's own reading.

**D3. One reading of an ask.** *Recommended:* an ask shows the same detail on every page: the source's own reason
(`why`). A lab ask uses the experiment's judging note only when its action is "Judge the print". This is a bug fix and
does not wait for D1.

## Acceptance

- On a phone and at 1366 px, Home draws the printer's readings once (the Systems row), and no Pause button.
- Workshop draws the faceplate, camera and Pause once.
- A printer stop, pause, failed print or HMS alert still appears in Home's Needs you with its action.
- E-028's detail is the same text on Home and Workshop; a test fails if a non-judge lab ask shows `judge_on`.
- Both pages pass the repo's width sweep (320 to 2560 px, both themes) and axe, on the branch that builds this.

## Not measured

- The wall, desk and iPad layouts, Local AI's Home and the Workshop display: each draws its own board from the same data,
  and I have not looked at them for repeats.
- Light theme and widths above a phone: the screenshots are one phone, dark.
- Whether the owner reaches Pause from anywhere else (the Workshop page is one tap from Home).
