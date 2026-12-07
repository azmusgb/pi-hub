# A46 | Browser wall asks first

Status: proposed; depends on the approved A46 amendment. Do not change production code before the docs merge.

1. Reproduce the default wall with five fixture Heads up rows and one current ask at tablet and TV widths. Assert the ask and existing action show first, the maximum visible rows and overflow count/link are unchanged, and stale/unknown items do not take priority. Cover same-group order, no asks, desk, and Custom with Needs you omitted.
2. Apply a stable grouping to the browser wall's Needs you items before cap and fit, using Home's existing current-ask eligibility. Keep all output labels, routes, actions and data unchanged. Do not change the paired display or desk. Bump the newest shell cache.
3. Run the fixture-only wall suite and full Pi Hub gates on current main. Record visible and keyboard checks, including a measured tablet and TV viewport. Distinguish synthetic browser evidence from an owner's physical display check.
4. Roll back only the wall ordering and bump shell cache if the change causes a rendering or access regression.
