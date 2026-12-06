# Pi Hub

A household dashboard and self-service app for the Raspberry Pi: movies, smart-home controls, lists, document printing, workshop status, weather, alerts and guided recovery.

The app uses FastAPI, SQLite and browser JavaScript modules, with no frontend build step. On the Pi it runs at `https://hub.rahe-home.duckdns.org`; privileged actions go through a separate helper with a fixed action list.

## Documentation

- [Current decisions and amendment register](docs/platform-amendments.md)
- [Platform baseline: design and sequence](docs/superpowers/specs/2026-11-01-platform-product-architecture-design.md)
- [Deployment, verification and rollback](docs/operations.md)
- [Household interface changes](docs/ux-update.md)
- [Movie nights, Workshop spools and projects, and automation previews](docs/household-features.md)
- [Workshop camera setup](docs/camera.md)
- [Home platform: goal and evolution](docs/platform-roadmap.md)
- [Original plan](docs/archive/plan.md), [roadmap history](docs/archive/roadmap.md) and [status checklist (last updated 2 Nov 2026)](docs/archive/status.md)

The baseline is the source for design and sequence. What is live is recorded in the release records (System > Versions), and how things run is in [operations](docs/operations.md). The archived plan, roadmap and status files and the historical delivery notes describe checks made at the time, rather than proving the equipment's present state.

## Local development

From the repository root, using the existing Python environment:

```sh
HUB_NO_SAMPLER=1 HUB_DB=/tmp/pi-hub-dev/hub.db \
  .venv/bin/python -m uvicorn hub.app:app --host 127.0.0.1 --port 8765 --no-access-log
```

Open `http://127.0.0.1:8765`. `HUB_NO_SAMPLER=1` disables background polling, recording, rules, digests and reminders. The separate database avoids using production household data. Page requests still call their configured integrations; use mocked responses when testing successful hardware flows on a Mac. Pi diagnostics and privileged fixes require the Pi environment.

This repository does not yet provide a Python dependency manifest; the command above assumes an already provisioned `.venv`. The tests need `pytest` and `httpx`; `pytest-xdist` is optional and runs them in parallel (`.venv/bin/python -m pip install pytest-xdist`), as the Pi's release does with `python3-pytest-xdist`.

## Checks

```sh
HUB_NO_SAMPLER=1 .venv/bin/python -m pytest -q -p no:cacheprovider tests
HUB_NO_SAMPLER=1 .venv/bin/python -m pytest -q -p no:cacheprovider -n 4 --dist loadfile tests  # with pytest-xdist
node --test tests/*.mjs
bash -n deploy/install.sh deploy/pi-hub-release
git diff --check
```

JavaScript tests use Node's built-in test runner. The browser modules declare `type: module` in `hub/static/js/package.json`. Release tests simulate the Pi filesystem and commands in temporary directories; they do not deploy to a real Pi.

The wall display has its own browser check across phone, tablet, laptop, TV and portrait-monitor sizes: start the app locally as above, then `cd tests/browser && node wall.mjs http://127.0.0.1:8765 --stub` (stubbed data; without `--stub` it reads the given hub's live data).

Every page is also swept from 320 to 2560 px in 20 px steps, dark and light (amendment A10 D6): `python3 tests/browser/preview.py &` serves this checkout's pages with the live hub's data, read-only (anything but GET is refused), then `cd tests/browser && npm install && node sweep.mjs`. It fails on horizontal overflow, clipped text, a control under 44 px, or overlapping labels on any page whose A10 PR has merged, and writes `out/sweep.json` with screenshots at the named sizes. `tests/test_css_responsive.mjs` keeps window-width switches out of the stylesheets, apart from the shell's rail and tab bar.

For interface changes, also check phone, tablet and desktop layouts, keyboard navigation, unavailable-service feedback and refresh behaviour. The release gate checks HTTP responses; it does not replace browser or hardware acceptance checks.


## Freshness and recovery

Home and the integration pages show **Source responses**, including the age of the last successful response and an explicitly labelled earlier summary when a check fails or ages beyond its cache window. Times describe the hub's response from a source, whose own device readings may be cached. Display history is held in memory and resets when the app restarts; automation still receives missing data on failed reads.

After restarting Plex/Homebridge or remounting movie storage, Help checks the affected integration directly. It retries the read-only check up to three times, reports what it verified, and offers **Check recovery again** without repeating the command. Movie playback and physical device operation still require the household to try the original task.


## More to do together

- **Movies:** make a shared Movie night shortlist, filter unwatched suggestions by time and rating, nominate a film from library search, vote, and choose tonight's pick.
- **Workshop:** see spools and projects from Bambuddy, with filament warnings, alongside live printer status.
- **Automations:** preview a rule without running it, then inspect durable outcomes from real household events.

See the [household feature guide](docs/household-features.md) for permissions, limits and backup behaviour.

## Folded-in projects

- `netmon/` — the Pi's network-monitoring stack (Prometheus, Grafana, Kuma, Orbi exporter), formerly `azmusgb/netmon`.
  It deploys on its own with `netmon/deploy.sh` and reports `release:netmon`; Pi Hub's release does not touch it.
- `tools/home-mcp/` — the Mac's read-only MCP server for Claude Code, formerly `azmusgb/home-mcp`. Its own `uv` project:
  `cd tools/home-mcp && uv sync && uv run pytest`. Pi Hub's test suites don't collect it.
