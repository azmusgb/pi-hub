# Proposal A46 (tentative): Keep current asks visible on the browser wall

**Draft.** Approval and merge of this proposal are required before any product change. The amendment number is provisional.

## Evidence

On Pi Hub main at `b4be3740`, a read-only loopback preview with synthetic API fixtures showed the same result at 1180 × 820 and 1920 × 1080: five higher-tone Heads up items fill the default wall’s Needs you tile and the sole actionable ask appears only after following “1 more on Home”. When the ask is the only item it appears on the default wall. A Custom layout that explicitly omits Needs you hides the tile even with that sole ask; that opt-out is not this defect. No live data, requests off the preview origin, device actions or hardware were involved.

A36’s asks-only rule refers to the paired Workshop display, not the browser wall. A44 intentionally left wall/desk unchanged. This proposal changes the browser wall’s display order only.

## Proposed behavior

When the TV / wall layout includes the existing Needs you tile, put current actionable asks before other items **before applying the cap or fitting the tile**. Use the existing Home eligibility rule, not tone or a new policy; stale or unknown items cannot become the lead. Keep feed order within each group. Keep the five-row maximum, existing fit order, one-screen sizing, correct “more on Home” count/link, and existing wording, actions and access rules. Leave desk mode, Custom’s explicit pane opt-out, Home and the paired Workshop display unchanged.

## Acceptance

- With five higher-tone Heads up rows and one lower-tone current ask, the ask is visible first with its existing action in the browser wall at 1180 × 820 and 1920 × 1080. No duplicates; the overflow count is accurate and the link reaches Home.
- Multiple current asks preserve feed order. A stale or unknown item does not displace a current ask; with no current asks, keep present fallbacks. Custom can still hide the tile and desk still behaves as before.
- The existing fixture-only wall browser suite still passes, including fit order, keyboard-accessible links and no cut rows or horizontal scrolling. No change to the API, permissions, or any device actions.
