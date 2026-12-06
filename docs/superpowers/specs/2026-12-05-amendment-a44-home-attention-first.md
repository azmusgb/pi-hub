# Amendment A44: Home puts attention before the day

Date: 2026-12-05 (ET) · Status: **proposed**. Amends A40 D2 and D5 and the Home layout they supersede. A39, A40 D1/D3/D4/D6/D7, A41, and A36 remain in force except as explicitly stated below.

## Why

A40 already puts the spoken sentence and Needs you before Today on a narrow screen. On desktop it puts Needs you and Today side by side. In the chosen comparison, the operator reads one path: the most important ask, any other asks, the day in context, and system detail only if needed. Use that order at every width. This is a Home display change, not a different triage policy or a new product shell.

## Decisions

1. **Keep the spoken readout.** The kit's existing Home sentence remains the only large title, followed by its current context line. Counts and words continue to come from the same model. Do not add a second count, introduction, weather tile, printer card, or control.
2. **One first ask, then the remaining asks.** Give the first currently valid actionable condition in the existing Needs you display order one full-width emphasis row. This is the same kit row, with a restrained surface treatment and its existing verb as the one primary action, not a clone. Use existing kit tokens; no new panel component or palette. Keep other asks as plain rows, allowed to tile by container width without changing reading order. Keep Heads up and owner decisions in their existing groups; do not turn a heads-up, an unknown source, or a stale condition into a current lead. Keep the current source wording and put technical detail behind the existing disclosure. No new device actions or changes to acknowledgments, permissions, or routing.
3. **Today follows the whole Needs you section.** It is full width on desktop and remains after the asks on phones. Retain the existing dated ruler, placement logic, reduced-motion behavior, and focusable marks. Do not add invented times, undated lanes, duplicate metrics, or signed-in telemetry to a new endpoint. On a genuinely calm Home, skip the empty Needs you section and put Today directly after the sentence as today. On a failed read, keep the existing uncertainty wording before the ruler when it matters.
4. **System detail stays last.** Keep the existing healthy-systems line and All systems disclosure. Do not expose a permanent duplicate rack or recast failed sources as healthy. Leave the alternate study layout in the design study only; no production experiment switch.
5. **Unchanged:** shared navigation and typography, both color themes, existing text-size behavior, the wall/desk and other routes, Today data, API and collection logic, and release/authorization boundaries.

## Acceptance

- Verify heading and keyboard order at 320, 390, 820, 1366 and 2560 CSS px, including the larger text setting and both themes. The top of Home conveys the first ask without requiring the operator to parse the ruler; no mobile horizontal scroll.
- With multiple current asks, each appears once, the first selected ask is the first under existing ordering, and the action resolves to its real destination. No new action endpoint or automatic device command.
- With no current asks, no placeholder or false all-clear. Cover genuinely calm, only Heads up, only owner decisions, stale/unavailable source, stopped printer, and no dated activity. An existing stale item may stay historically visible as the current app allows but cannot become the emphasized current ask.
- Check keyboard focus on ask details, acknowledgments and Today across refresh, including when the lead item clears. Preserve readout announcements, reduced-motion behavior, and no new layout movement caused by the refresh.
- Run the repo's native gates, including width sweep, axe and kit literals. Record exact branch/commit and what was verified. Do not push main, merge, or deploy as part of building the feature.

## Order

Merge this amendment and its implementation plan into main before changing production Home code. Implement on a fresh branch from that merged main. The existing owner-controlled release process remains unchanged.
