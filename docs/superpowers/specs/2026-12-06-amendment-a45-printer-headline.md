# Proposed amendment A45: The Printer headline says how the print is going

Date: 2026-12-06 ET · Status: **proposed; implement only after merge**. Proposed number A45; recheck against current main before opening review. Narrows A39 D2 for the live Printing state on Workshop › Printer (`/workshop`) and the corresponding active-Printer sentence in the kit’s A37 S2 design. It does not reopen A37’s anatomy, Home or A44.

## Why

The operator wants to find progress, remaining time, and the correct control without rereading the job name. On the Printer page the same job is named in the large opening sentence and again on the faceplate. Putting its name in the headline costs more space on a phone, where the next thing worth seeing is the control. The faceplate is already where A39 puts the job, camera and controls.

Read-only fixture on Pi Hub main `ba810ef8327c2b0289d13b714bf54835b0984b41`, with the same card and controls before and after (a two-sentence DOM mock, no app code changed): at 390 × 844 the headline ended at 212 → 141 CSS px at default text and 297 → 209 at 125% text. The visible Pause button moved up by the same 71 and 88 px. Four widths, two themes and two text scales showed no horizontal overflow; the job text and button label were unchanged. At 320 × 720 with 125% text the button still required vertical scrolling; this proposal does not claim otherwise. This is geometry evidence from a synthetic live-print fixture, not production acceptance or evidence about stale/other states.

## Decisions

1. In the dedicated Printer headline, for a **live print in progress**, say the state and the current progress, then the best reported remaining-time fact. Example: “Printing, 45% complete.” / “About 6 h 16 min left.” If the percentage is unavailable, say “Printing.” If the duration is unusable but a reported future finish time is valid, say “Done around 3:30 PM.” If neither estimate is usable, omit sentence two. If both are available, lead with the duration only; do not restate an inferred clock time or invent one. Preserve the kit’s existing numeric validation and honest-estimate rules. Continue to use one or two sentences of at most 60 characters.
2. Keep the complete, human-readable job title in the faceplate where it is today. Do not shorten its words, restore a raw path or extension, add a second title, change its wrapping or make it less accessible. Preserve the native readings, age, progress meter, guarded controls and their focus, and all camera and fallback behavior. The H1 keeps its visually hidden Printer label.
3. The shared kit writes the new sentence behind an explicit opt-in for the dedicated Printer screen. Existing calls and other pages keep their exact wording, including Home, Print lab, Quick Print, wall, Workshop display and LocalAI. Keep stale, paused, finished, failed, offline, unknown and loading output and behavior unchanged; stale data never becomes live progress. No CSS workaround, app-specific phrase table, endpoint, device action or permissions change.

## Acceptance and order

- Merge this docs proposal and plan before changing production code. Then add the opt-in to Appliance UI and run its complete native checks. Consumer sync and Pi Hub opt-in are separate changes from current main, in that order.
- Test a short name and a long Rift name, reported and missing/invalid progress, duration only, clock only, both and neither, expired timestamps, and freshness regression. Prove the old default call and Home output are unchanged.
- In Pi Hub, verify the real rendered H1 and full job title, no clipping, the same controls and camera fallback, and stable keyboard focus across refresh. Run the existing Printer browser gate with the required state matrix, `--focus`, axe and the responsive sweep. Compare 320/390px at normal and larger text and tablet/laptop widths in both themes. At 390 × 844 default text, keep the action in the first viewport; at 320 with larger text it must be reachable by normal scrolling with no overlapping sticky chrome.
- Record what was verified in a fixture, on the real iPhone, and on the live release separately. No owner-controlled merge, sync, or deploy is authorized by this proposal.
