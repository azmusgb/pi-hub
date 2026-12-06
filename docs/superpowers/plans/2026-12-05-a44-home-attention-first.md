# A44 implementation plan: Pi Hub Home attention first

Gate: run only after the companion A44 amendment merges. No application changes in the amendment PR.

## Scope and order

1. From fresh main, inspect the Home entry point and fixtures: `hub/static/js/home-dashboard.js`, `home-needs.js`, `control-room.js`, `home-day.js`, `home-rest.js`, and `hub/static/home-dashboard.css`. Keep the existing `mountDashboard` section structure and real data/actions.
2. Add tests before behavior changes. Mark at most one existing current-condition row without recreating it, reordering it, moving its focus target, or changing the group/decision renderer. Keep the current display order as the source of which row gets emphasis. Reevaluate or clear the marker on each refresh and on a failed source read; preserve the existing focus restoration.
3. Use one column for Home's section wrappers across widths and container-based columns for remaining plain rows only if reading and keyboard order agree. Use existing kit variables, existing action semantics, and verified color pairings. Keep the native ruler and disclosure interaction unchanged; avoid load-stage movement or new motion. Bump the static shell revision in `hub/static/sw.js`.
4. Run the focused Home, Today, Needs you, keyboard and CSS-contract tests; then run the native final gates from the repo root. Check both themes, 320–2560 px, larger text, reduced motion, calm/stale/blocked states, and a sequence where the first ask disappears while its disclosure is focused. Test with fixture data. Do not send a print, acknowledge a real alert, or exercise any live write during QA.
5. Open the implementation PR against main after the required gates. Report what passed on the exact tip and what did not run. Owner handles promotion.

## Out of scope

No schema, routes, permissions, printer commands, additional metrics, restyle of the shared kit, or changes to the wall display.
