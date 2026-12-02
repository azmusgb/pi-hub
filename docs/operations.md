# Operating Pi Hub

## Deploy from the Mac

Prerequisites: a clean, committed checkout; an SSH host named `pi`; access to the configured Pi account and its required sudo commands; and the Pi's existing Python runtime and integrations. The installer is tailored to this household's Pi, including the `bjrmc` account and existing Plex/Homebridge/status setup. It is not a generic fresh-system installer.

From the repository root:

```sh
deploy/install.sh
```

The installer ships **local `main`**, regardless of the checked-out branch. Ensure the intended commit is on `main`. It provisions supporting packages, including Node.js for JavaScript tests, installs the incoming release runner, configures the Git hook and pushes `main` to the Pi repository at `/srv/pi-hub.git`.

The release runner:

1. Takes a lock so another release cannot install concurrently. The active SHA is a no-op.
2. Unpacks the commit into a staging directory and runs Python tests with a temporary database. If the target contains JavaScript tests, it runs those too. Test failure leaves the running installation unchanged.
3. Generates icons and snapshots installed helper scripts, service units, the status script and the camera port drop-in.
4. Installs the supporting files, switches `/opt/pi-hub/current`, and restarts the relevant services.
5. Waits for `/healthz`, then runs the page/API release gate.
6. Records success and retains the five newest release directories plus the running release. On installation or gate failure it attempts to restore the previous app and supporting files, including permissions, and removes newly introduced files.

The Pi's deploy repo refuses a push whose tip of `main` isn't a merged pull request (subject ending `(#N)`, or `Merge pull request #N …`; hook `deploy/pi-hub-pre-receive`, installed by `install.sh`). It is a speed bump against commits made straight on `main`, not a lock. For a deliberate exception the owner pushes with `git push -o allow-direct pi main`.

A failed post-receive hook does not reject the Git push. The installer therefore checks that `/opt/pi-hub/current` names the requested commit before reporting success. Read the release output and Settings → Versions if this check fails.

## Verify after deployment

On the Mac:

```sh
ssh pi 'readlink -f /opt/pi-hub/current'
ssh pi 'curl -fs http://127.0.0.1/healthz'
ssh pi 'sudo systemctl status pi-hub pi-hub-helper x2d-camera-failover --no-pager'
```

`/healthz` reads the hub's database on every call: 200 `{"ok": true}` when it can, 503 `{"ok": false, "error": "database"}`
when it can't. The release gate and the outside heartbeat (platform baseline, section 11 step 2) rely on that.

In the app, check Home, a contextual help link, Devices, Movies and Print. Confirm phone navigation and fresh data. Opening a page is separate from proving that a light switches, a movie plays, or a document prints.

For the full operational check, use Help & system → System checks & advanced fixes → Run a self-check. The equivalent on the Pi is:

```sh
sudo systemctl start pi-hub-selfcheck.service
cat /var/lib/pi-hub-selfcheck/last.json
```

The full self-check checks services, storage, backup age and temperature in addition to pages/APIs. It can send a failure alert. The release gate (`pi-hub-selfcheck.py --gate`) checks pages/APIs only and does not save the nightly result or send an alert.

## Source responses and recovery checks

The **Source responses** section on Home and integration pages shows response ages and selected last-known summaries. A recent HTTP page response does not make every integration current: the page footer and source-response ages measure different things. An earlier reading is explicitly marked as unconfirmed. These response histories are process-local and reset on app restart; they are not a durable monitoring log or proof of the device's own measurement time.

`GET /api/freshness` returns the existing response history without polling hardware. Unconfigured integrations do not expose an old summary. Failed source reads continue to return missing live data to rules and other backend consumers.

After a Plex/Homebridge restart or movie-drive remount, Help makes up to three direct read-only recovery checks. **Check recovery again** runs these checks without repeating the fix. The protected endpoint is `GET /api/actions/{name}/verification` and requires household or owner access. It does not run helper actions.

A passing movie recovery check means Plex responds and a filesystem other than autofs is mounted at `/mnt/usb1`; it does not test TV playback or every movie file. A passing Homebridge check means the accessories API returns controllable devices; it does not operate a light or plug. Follow the displayed next step and try the original task. Pi reboot, updates and scans do not have this generic recovery check.

## Roll back

Use Settings → Versions → Go back to this with owner access. The helper schedules a separate systemd job that runs the selected commit through the release checks before switching. Its initial response confirms scheduling, not successful activation; check Versions and the running SHA afterward.

For an operator on the Pi, the same checked path is:

```sh
sudo /usr/local/lib/pi-hub/pi-hub-release <commit>
```

Use a retained, known commit. Selecting an old release installs its historical helper and release code as well, which may predate the current recovery improvements.

If a release fails, the runner attempts recovery and waits for the previous app's health endpoint. If recovery needs attention, it retains the supporting-file snapshot and records its path in `/var/lib/pi-hub-releases/releases.json`. Inspect the log and service journal before making further changes:

```sh
cat /var/lib/pi-hub-releases/releases.json
sudo journalctl -u pi-hub -u pi-hub-helper -n 100 --no-pager
```

For an owner-scheduled rollback, also inspect `journalctl -u pi-hub-rollback.service`. Retained recovery snapshots contain installed supporting files; they are not database backups.

## Release records (platform step 3, since 2 November 2026)

`release:<target>` is the canonical "what is live where" (baseline spec §4, D1 + D7). Each target's deploy writes it
when it finishes. Probes only check it. Targets: `pi-hub`, `localai`, `firmware`, `netmon`, `mac-watch`,
`x2d-bridge-mac` and `print-lab` (amendment A3: `lab pull` reports it, mechanism `lab-pull`, with the `mac` key). Until a target's deploy reports, its record reads "Not publishing yet" (`unknown`). So far `pi-hub`,
`localai` and `firmware` report. The others follow one PR at a time
([plan](superpowers/plans/2026-11-02-step-3-release-records.md)).

- **Pi Hub's own record:** the release runner writes one report per release to `/var/lib/pi-hub-releases/inbox/`:
  `deployed`, `failed` or `rolled-back` (with the restored release). The newest 10 are kept. The hub reads the folder
  every 30 s and never writes to it, so a report written while the hub restarts is read when it comes back.
- **Why a Pi Hub release failed (since 2 December 2026):** a failed or rolled-back release also writes
  `/var/lib/pi-hub-releases/failures/pi-hub-<sha>-<ns>.json` (`release-failure.v1`; newest 10 kept), and its report
  names that file with its SHA-256. It holds the stage (`fetch`, `tests`, `install`, `switch`, `health`), the exit
  code, the failing test ids (at most 50, with the total; `null` with a reason when the log names none), a 4 KB log tail
  redacted by home-mcp's `redact.py` from the live release (`null` with a reason when that can't be loaded), timings
  and whether the rollback worked. The hub reads it into the record's `last.evidence`, or `unknown` with the reason
  when the file is missing, not a regular file (a link, FIFO or folder is never followed or waited on), too large,
  off its digest or not valid; home-mcp's `releases` shows it. Writing it never
  changes whether a release passes.
- **The display firmware:** the OTA publish hook (`deploy/bambuhelper-post-receive`, the hook of
  `pi:/srv/bambuhelper-smart-display.git`) drops a report in the same inbox after each publish. A live Pi Hub release
  installs the hook, and so does `install.sh`. Its commit is the Stable channel's `sourceCommit` from the published
  `releases/device-update.json`, the commit the display reports as `sourceSha`, not the pushed commit. A publish
  without one still publishes, with no report. The firmware is `live` only when the display runs it: the hub checks
  the display's heartbeat (within its 10-minute staleness rule) every pass. With no recent heartbeat the record stays
  as it was.
- **Reports from off the Pi** (Local AI on the PC, the Mac's agents): `POST /api/releases/<target>` over HTTPS at
  `hub.rahe-home.duckdns.org`, with a deploy key in `X-Hub-Deploy-Key`. There is one key per host (`localai`, `mac`), and
  each is good only for its own targets. Plain http and owner sessions are refused. Make or replace a key from the Mac:

  ```sh
  deploy/deploy-key.sh localai           # or: mac; add --rotate to replace one
  ```

  The script puts the key where it is used (`C:\LocalAI\stack\pi-hub-deploy.key` on the PC, readable by the Safe
  Deploy account only, or the Mac's login Keychain, service `pi-hub-deploy-key`), on stdin. It never shows the key. The
  Pi keeps only its SHA-256 in `/etc/pi-hub/secrets/deploy_keys/`, which the hub reads on each report, so no restart.
- **Drift checks:** Pi Hub's `/opt/pi-hub/current`, and Local AI's `/healthz` `releaseCommit` (read by pi-status). With the
  PC asleep there is no reading, and the record stays as it was.
- **States:**
  - `live`: running the reported commit.
  - `behind`: `main` was ahead of what runs when the deploy reported. For the firmware: published, but the display
    doesn't run it yet ("Published <commit>; the display runs <commit>").
  - A deploy from uncommitted changes (netmon's `deploy.sh` copies the working tree) shows its base commit with
    "+ local changes" until the next clean deploy.
  - `ahead`: the firmware only. The display runs a newer version than the published Stable one (a USB flash, say).
  - `unknown`: not publishing yet.
  - `drifted`: `/opt/pi-hub/current` points at another release than the record says.
- **`main` in a report** (optional): where the running checkout stands against GitHub main, `current`, `behind` or
  `unknown` with a reason. Any target may send it: print-lab's `lab pull` does (through mac-watch), and so does Local
  AI's mac-watch (LocalAI #663). A `main` that isn't valid, or is about another commit, is kept as `unknown`, never
  `current`. A `current` or `behind` `main` with no `fetched_at`, or fetched before the check the record keeps
  (`upstream_checked_at`), changes nothing derived from it: the record keeps its `main`, `head`, state and headline, or,
  for a newly running commit or with none kept, says `unknown` (`no_check_time`, `older_check`). **Trust boundary:** `main` (and the `upstream_sha` taken from it) is the reporter's claim, accepted from
  whoever holds that target's deploy key (or writes the Pi's inbox). The hub only range-checks it; it never asks GitHub.
- **A record's times and shas** (`detail`, beside the older names, which stay):

  | Field | Means | Set by |
  |---|---|---|
  | `deployed_sha` | What runs: the same as `commit` | every build of the record |
  | `deployed_at` | When that started running: a new commit or version, a dirty re-deploy, a roll-back, or a deploy that ends a drift. A report of the commit already running (clean, same version or no version said) leaves it. Versions compare exactly, so `v1.0.0` then `V1.0.0` is a change | a report that changes what runs |
  | `observed_at` | When the target last said it runs `deployed_sha` (the report's own `at`) | a `deployed` report, or one with `running`; never a `failed` one without it |
  | `reported_at` | When the hub received the last report | every report applied |
  | `upstream_sha`, `upstream_checked_at` | GitHub main and when it was fetched (`main.github_main`, `main.fetched_at`), as the reporter says | a `main` of `current` or `behind` with a `fetched_at` no older than the kept one. An `unknown` one, one without `fetched_at`, or an older one leaves the last good values: they never go back, and `upstream_sha` is never set without its time |
  | `upstream_behind` | How many commits GitHub main had after the running one at `upstream_checked_at` (0 when current) | with `upstream_sha`; cleared (null) when another commit starts running, since the count was about the old one |
  | `verified_at` | When a live check last confirmed the release's behaviour | nothing yet: always null (unknown). A probe's commit match is `verified.at`, not this |
  | `drift_state`, `drift_reason` | `current`, `behind`, `unknown` or `drift` against the upstream (`main`, else `head`), and why when unknown or drift: `not_reported`, `no_upstream`, `main`'s reason (`fetch_failed`, `invalid_main`, `other_commit`, ...), `dirty`, `drifted`, `ahead` | every build of the record |

  `last.at`, `head` and `main` keep their meanings. A record written before these fields has none until its next report.
- **What reaches Needs you:** a failed or rolled-back last deploy, and `drifted`. The next good deploy clears them.
  `behind` and `unknown` show on Versions only.
- **Check it:**

  ```sh
  curl -s http://127.0.0.1:8100/api/records | python3 -c "import json,sys; [print(r['id'], r['state'], r['headline']) for r in json.load(sys.stdin)['records'] if r['id'].startswith('release:')]"
  ls -t /var/lib/pi-hub-releases/inbox | head
  ```

## Data and recovery boundaries

| Item | Pi location |
|---|---|
| Running release link | `/opt/pi-hub/current` |
| Retained application releases | `/opt/pi-hub/releases` |
| Release results | `/var/lib/pi-hub-releases/releases.json` |
| Why a release failed | `/var/lib/pi-hub-releases/failures/` |
| Household database | `/var/lib/pi-hub/hub.db` |
| Plex secret directory | `/etc/pi-hub/secrets` |
| Installed helpers | `/usr/local/lib/pi-hub` |
| Project model files | `/var/lib/pi-hub/project-files` |
| Nightly backup archives | `/var/backups/pi-hub` |
| Last full self-check | `/var/lib/pi-hub-selfcheck/last.json` |
| Movies Plex plays | `/mnt/usb1/Movies` (copy of the PC's `//10.0.0.81/Movies`) |
| Films removed on the PC, kept 30 days | `/mnt/usb1/.movies-removed` |
| Last movie copy result | `/var/lib/pi-hub-mirror/state.json` |
| Paperless backups (14 daily snapshots) | `/mnt/usb1/backups/paperless` |
| Last Paperless backup result | `/var/lib/pi-paperless-backup/state.json` |
| Scanner page (scanservjs, behind the hub at `/scan/`) | `/opt/scanservjs` |

The nightly backup script takes a consistent SQLite copy plus its referenced project model files, then archives selected Pi settings and Caddy's local CA (`/var/lib/caddy/.local/share/caddy/pki`). The Workshop display pins that CA, so restoring it is what saves a USB re-flash after rebuilding the Pi. A SQLite writer lock protects the database/file snapshot; mutations may briefly wait during this step. See the [household feature guide](household-features.md) for attachment limits and restore expectations. The Windows pull script is `deploy/windows-pull-backups.ps1`; historical deployment notes record copies in `C:\LocalAI\pi-backups`. Confirm freshness in Settings and the self-check rather than assuming that scheduled copies succeeded.

### Restore Caddy's local CA (the display's trust anchor)

The Workshop display pins this CA's root certificate (`home.home.arpa` for the feed, `updates.home.arpa` for updates). This is a temporary compatibility boundary: every other client uses `*.rahe-home.duckdns.org` with a public certificate. It ends when the firmware can use the production names and trust without a risky field migration. Until then, a rebuilt Pi must get **the same CA back**. If Caddy creates a new one, the display stops trusting the Pi until it is re-flashed over USB.

The root to expect has SHA-256 fingerprint `C1:B4:0C:93:3F:4D:F2:5E:F7:04:DE:D4:11:65:AD:31:7B:3D:5C:B4:C9:D0:B4:03:75:B2:E8:77:9D:09:12:45`.

Copies, newest first:
- `/var/backups/pi-hub/pi-*.tgz` on the Pi (14 days).
- The `pi` restic repository in Backrest (USB drive).
- `C:\LocalAI\pi-backups\pi-*.tgz` on the PC.

Restore before Caddy serves the house names, or with Caddy stopped:

```sh
sudo systemctl stop caddy
sudo tar -xzf /path/to/pi-YYYYMMDD-HHMM.tgz -C / var/lib/caddy/.local/share/caddy/pki
sudo chown -R caddy:caddy /var/lib/caddy/.local/share/caddy/pki
sudo chmod -R go-rwx /var/lib/caddy/.local/share/caddy/pki
# Certificates issued by any other CA in the meantime must go, or Caddy keeps serving them:
sudo rm -rf /var/lib/caddy/.local/share/caddy/certificates/local
sudo systemctl start caddy
curl -s http://10.0.0.80/home-ca.crt | openssl x509 -noout -fingerprint -sha256   # must match the fingerprint above
```

Then check the display still reaches Pi Hub (the Workshop display card on `/system`).

To test a backup without touching the running Pi, extract the `pki` folder into a temporary directory and compare `sha256sum` of `authorities/local/root.crt` and `root.key` with the live files. On 1 Nov 2026 this matched for the Pi archive and the PC copy, and the restored key matched the restored certificate.

Application rollback does not restore SQLite data or undo schema migrations. The release mechanism does not guarantee recovery across power loss. A database restore drill and a schema migration strategy remain outstanding; they are listed in the [archived status checklist](archive/status.md), which is no longer updated.

## Movie copy from the PC

The Windows PC holds the master copy of the films; add and remove them there. `pi-hub-movies-mirror.timer` copies films and subtitles one way to the Pi's drive each night at 02:30, and **Drives → Copy new movies now** starts a run. Plex on the Pi plays only the local copy, so movies work while the PC is off.

A run copies and removes nothing when the share isn't mounted, lists no films, or lists fewer than 90% of the films the last good run saw. After deliberately removing many films on the PC, run once by hand: `sudo /usr/local/lib/pi-hub/pi-hub-movies-mirror.py --accept-drop`. A run also stops before the drive would pass 90% full. Removed and replaced films go to `/mnt/usb1/.movies-removed/<date>` and are deleted after 30 days; to restore one, move it back into `/mnt/usb1/Movies` and also put it back on the PC, or the next run sets it aside again. Results: Drives page, `journalctl -u pi-hub-movies-mirror`, the self-check ("Movies copied from the PC", under 50 hours) and the default two-days-stale phone alert.

If the Pi's drive fails, fit a new one at `/mnt/usb1` (fstab UUID) and run the copy; everything comes back from the PC. The Bambuddy and NETMON Docker data also live on that drive under `/mnt/usb1/bambuddy` and `/mnt/usb1/netmon` and are not part of the copy.

Do not unpack a backup over the running system as a verification step. Validate it in an isolated environment first, and plan any production restore separately.

## Paperless and scanning

Paperless-ngx runs on the Windows PC (`http://10.0.0.81:8010`, files in `C:\Paperless`), not on the Pi. The PC exports it every night at 03:15 to `C:\Paperless\export`, which is shared read-only as `PaperlessExport$` with the account the Pi already uses for the movie share. The Pi automounts that share at `/mnt/paperless-export` (fstab, `x-systemd.automount`). At 04:00, `pi-paperless-backup.timer` copies it into a dated snapshot under `/mnt/usb1/backups/paperless`. Unchanged files are hard-linked, so each snapshot costs only what changed, and the last 14 are kept. A failed run (PC off) leaves earlier snapshots alone. Results: `journalctl -u pi-paperless-backup`, the self-check ("Paperless backed up from the PC", under 50 hours) and the default two-days-stale phone alert. The snapshots hold tax and medical papers, so only root can read them.

Scanning runs on the Pi in Docker (scanservjs, listening on `127.0.0.1:8095` only). The hub serves it at `/scan/` (**App Suite → Scan**, linked from Print and More), and only for the owner (one of your devices, or the owner password). It reaches the HP DeskJet 4200 (glass and feeder) and the Epson ET-2760 (glass) through sane-airscan. The container needs `/var/run/dbus` mounted, or it finds no scanners. `config.local.js` sends every finished PDF to Paperless as the upload-only user `scanner`, tags it "Scanned", then deletes the Pi's copy. Image formats stay in `/mnt/usb1/scans`. The token is in `/opt/scanservjs/paperless.env` (root 600).

## Bambuddy's sign-in (on since 24 October 2026)

Bambuddy (Pi, port 8000) requires sign-in since 24 October 2026. The admin account is `bill`; its password is in `/etc/pi-hub/secrets/bambuddy_admin` (root only). Each caller uses its own scoped API key:

| Caller | Needs | Key | State |
|---|---|---|---|
| Pi Hub: printer status, spools, projects | read | API key with **Read status** only, in `/etc/pi-hub/secrets/bambuddy_api_key` (root:pi-hub 640) | Done |
| Local AI: the display's Materials card | read | another **Read status** key, as `LOCALAI_MATERIALS_KEY` in `C:\LocalAI\stack\stack.env` | Key in `stack.env`; the container must be recreated to read it |
| Pi Hub: Clear the plate, Pause, Resume (Workshop and Home) | printer control | API key with **Control printer** only, printer 1 ("Pi Hub control"), in `/etc/pi-hub/secrets/bambuddy_control_key` (root:pi-hub 640). Made once by `sudo python3 /opt/pi-hub/current/deploy/bambuddy-control-key.py`, which signs in as `bill` and never prints the key | To do (owner runs the script) |
| Pi Hub: Quick Print Prepare (uploads the sliced file into Bambuddy's `quick-print` folder, A19) | staging | API key with **Read status** and **Manage library** only, printer 1 ("Pi Hub staging"), in `/etc/pi-hub/secrets/bambuddy_staging_key` (root:pi-hub 640). Made once by `sudo python3 /opt/pi-hub/current/deploy/bambuddy-staging-key.py`, which signs in as `bill` and never prints the key. Bambuddy has no folder-level scope (print-lab P0 report), so the hub keeps it to the `quick-print` folder and to files it recorded uploading; the key has no Queue or Control right. Without it Prepare says so and sends nothing | To do (owner runs the script before the first Quick Print) |
| Workshop display: Clear plate | printer control | goes through Local AI (`POST /api/display/printer/clear`), which uses `LOCALAI_BAMBUDDY_CONTROL_KEY` ("Control printer", printer 1 only) | Key in `stack.env`; firmware `e2af9bf` installed |
| print-lab (Mac): print log, archives, staging lab builds (A12) | read, library | **Read** and **Library** ("print-lab"), in `~/.config/bambuddy/print-lab-key` on the Mac | Done |

**Permissions are set by one script** (A12 plan, decision 2): Bambuddy's settings screen can only make and delete keys, so `sudo python3 /opt/pi-hub/current/deploy/bambuddy-key-scopes.py` edits them in place, signing in as `bill`. Pi Hub (read) and Local AI Materials: Read. Pi Hub control: Control and Queue, printer 1 (Queue for A12's Start). Local AI Clear plate: Read and Control, printer 1. print-lab: Read and Library. It stops before any change if a key is missing, renamed or named twice, leaves other keys alone, and never prints a key. Run it again after making or remaking a key.

Bambuddy's webhook to the hub goes the other way and isn't affected. The Bambuddy page in the App Suite asks for a sign-in once per browser.

The Local AI keys are also kept in `/etc/pi-hub/secrets/bambuddy_localai_keys.env` (root only), for re-installing them. To turn sign-in off again: Bambuddy › Settings › Authentication.

### The hub's view of Paperless (since 25 October 2026)

The hub's Documents section searches Paperless as the user `hub`. That user can only view documents, correspondents, tags and document types, and has no password. Its API token is in `/etc/pi-hub/secrets/paperless_token` (root:pi-hub 640) and is never shown. Paperless shows a document only to its owner and the users it is shared with. So that `hub` sees new ones, add a workflow in Paperless › Workflows: trigger "Document Added", action "Assignment", "Grant view permissions" to user `hub`. To turn the hub's view off, delete the token in Paperless › Settings › Users › `hub`.

## One tap to print (A12): accepted 7 November 2026

**Accepted 2026-11-07**, with the owner present. The strip test of the RIFT tile's top band was approved, staged, and started from the phone's Start sheet, and it printed to the end (51.1 min, 19.77 g, Bambu X2D). Evidence:

- **The run (print-lab):** `PR-026-02` carries `started_by: "pi-hub one-tap"`, device iPhone, Bambuddy queue item 6, library file 4 and the tap time 12:07:04 UTC.
- **The print log:** Bambuddy print 65, linked to the run automatically, completed.
- **The action log:** `printer:start:hex-tile:E-026`, role owner, device iPhone, "Sent. E-026 starts on the printer in a moment."

What the first attempts taught (6 November): the X2D needs a USB stick for Bambuddy to store a file (no stick: every upload fails `553 Could not create file`), and a Bambuddy restart cancels queued items. The test used the loaded green PLA though the file asks for beige, by the owner's choice; the sheet now warns about a colour difference (pi-hub #159) and names the model, plate size, filament and colour (#160).

## Richer Room view controls (A20): accepted 8 November 2026

**Accepted 2026-11-08**, per amendment A20 and plan `docs/superpowers/plans/2026-11-08-a20-room-camera-richer-controls.md`.

- **Live adjust:** Controls for light, colour and detail (EV, brightness, contrast, saturation, sharpness, white balance, metering, manual exposure, shutter, gain, denoise) change on the running camera via in-process Picamera2 helper without restart gaps (sub-0.5s response). Restart-class controls (preset, zoom, turn) restart the capture cleanly.
- **Quick looks:** Built-in looks (Night, Bright, Bed close-up) and owner looks apply in one tap and survive restarts.
- **Snapshots:** Saved, listed, and deleted under `/var/lib/pi-hub/room-snapshots/` with sidecar `.json` metadata, enforcing the FIFO 200 retention cap.
- **Viewing tools:** Fullscreen (native + iOS Safari fixed overlay fallback), client-side view zoom & pan (touch pinch/drag and keyboard `+`, `-`, `0`, arrows), 3x3 grid overlay, and 160×120 luminance histogram sampled at 2 Hz client-side.
- **Fallback engine:** Graceful degradation to A18 `rpicam` when Picamera2 helper is unavailable or fails.

Evidence: PRs #196 (Phase 1 backend helper), #198 (Phase 2 quick looks & snapshots), #200 (Phase 3 page sliders, looks, save, pinned view), #201 (dark exposure fix), and #203 (Phase 4 viewing tools & snapshot gallery). All 47 Node browser tests and 298 Python unit tests pass clean.

## Owner decisions (A33): accepted 23 November 2026

**Accepted 2026-11-23**, per amendment A33 and plan `docs/superpowers/plans/2026-11-21-a33-owner-decisions.md`, with
the owner answering on the phone. A session on the Mac adds a question with the Mac's deploy key; it shows in Home ›
Needs you as a Decisions group for the signed-in owner only; one tap records the answer; home-mcp's `decisions` tool
reads it back. Built in appliance-ui #48 and #49 (kit 2.27.0 and 2.27.1), pi-hub #304 and #306 (live as `4c3f457`,
shell `pi-hub-shell-v230`) and home-mcp #9.

P4's four questions (A27 Activity shape, A27 Developer-tools depth, A30 listing, A28 print route) had all been settled
before P4 ran (the A27 two by the owner on 23 November, A29 in #285, A30 listed in `599d8e8`), so by the plan's own rule
they were left out. The owner chose A30 D7 (close the Open WebUI trial) as the question instead.

| Criterion | Evidence |
|---|---|
| 1 added by key shows; unreadable has its own item | `POST /api/decisions/claude` with the deploy key answered 200 "added" for `a30-d7-open-webui` (21:27:32); the owner saw the row in Home › Needs you on the iPhone. The unreadable item is covered by #304's and #306's tests. |
| 2 one answer per tap; failed write keeps the row | The owner's tap stored "Close the trial" once (`answered_at` 21:34:25) and the row left the open list. Double-tap and failed-POST cases: #304 and #306 tests. |
| 3 home-mcp returns the answer within one call | `decisions` returned the answer in its first call after the tap (as of 21:34:34). |
| 4 household can't answer; no key can't add | #304 role and key tests; live on 23 November: no or wrong key 401, unkeyed POST 403, an unsigned `/api/needs` carries no decisions (rechecked after `4c3f457`). |
| 5 text marked untrusted | Every `decisions` read wraps question, options and recommendation in `UNTRUSTED_DECISION` markers (seen live); home-mcp #9 tests. |
| 6 390/1366, light/dark, axe, keyboard | #306: width sweep, `structure.mjs` with axe, `decisions.mjs` keyboard run, ui-ux-reviewer PASS WITH NOTES. |

The owner's answer to A30 D7 is "Close the trial" (23 November 2026).

Seen during acceptance, left as follow-ups:

- **Two screens named "Decisions".** Local AI's Assistant › Decisions (A30's approvals) and A33's group in Home › Needs
  you are different lists under one name; the owner looked in the Assistant first and found "Nothing needs you right
  now" while a question waited. One place for what waits on the owner needs an amendment to A30 and A33.
- **The phone kept the old app after the deploy.** The first tap went to the cached pre-`4c3f457` shell, which has no
  Decisions group; only closing and reopening the app picked up v230.
- **The question sits below the other Needs you items**, and Home's badge doesn't say one of them is a question.
- **Questions should be one short line on a phone**; the detail belongs behind the link (this one was 192 characters).
- **Release tests ran 883 s of the release's 900 s limit** on the hot Pi (79 °C) for `4c3f457`.

## Pi Hub draws the Assistant (A34)

**P0 accepted 2026-11-25**, per amendment A34 and plan `docs/superpowers/plans/2026-11-23-a34-p0-headroom.md`. The
release tests now run on 3 workers (`pytest-xdist`, #327); three consecutive releases reported their test time under
600 s, and both apps serve the same kit.

| Criterion | Evidence |
|---|---|
| 1 three releases in a row under 600 s | `4b980d0` "Tests passed in 415 s on 3 workers (JS 91 s)" (25 Nov 05:12); `29d633d` "419 s (JS 89 s)" (17:21); `a3e3e14` "421 s (JS 93 s)" (17:35). The attempt before `4b980d0` failed on the JS suite's 120 s limit, not on pytest time; #338 raised that limit to 240 s. Serial runs before #327 were 589-640 s. |
| 2 Local AI on the current kit | Pi Hub `/static/ui/VERSION` and Local AI `/ui/VERSION` both report 2.31.3 (25 Nov, Pi Hub `29d633d`, Local AI `714cf32`). |

The Pi still runs at 75-79 °C under release load; headroom is about 180 s. If release times climb toward 600 s, the
next step is splitting the largest test file, since one worker carries it.

## Open WebUI trial (A30 D7): closed 23 November 2026

The owner answered A30 D7 "Close the trial" on the phone (23 November 2026, decision `a30-d7-open-webui`). The
trial from the 16 November replacement audit is closed:

- **PC:** the `openwebui` compose project (`C:\OpenWebUI\compose.yml`) is down and its container and image are
  removed; the startup task "OpenWebUI compose up" is deleted; nothing listens on port 8020.
- **Pi:** the gated name `openwebui.rahe-home.duckdns.org` is gone from the Caddyfile and `gate-check.sh`.
- **Kept:** `C:\OpenWebUI\data` (about 930 MB of the trial's chats, documents and settings) stays on the PC until the
  owner says to delete it. The firewall rule `PiLock-OpenWebUI-8020` is removed (owner's confirmation, 23 November);
  Paperless's `PiLock-Paperless-8010` is unchanged.

## Quick Print (A19): merged and live, not yet accepted

Upload an STL or 3MF, slice it on the Mac, review, Prepare, Start and monitor it on `/quick`. How it works, its keys and
their rotation, every failure message with its next action, backup, rollback (`HUB_QUICK=0`) and versions are in
[`docs/quick-print.md`](quick-print.md). It is accepted only when the owner-attended print (plan P10) is recorded here as
"Accepted <date>" with its evidence.

## Spoken readout (A37) step 2, the Printer pilot: accepted 27 Nov 2026

Amendment A37, plan `docs/superpowers/plans/2026-11-25-a37-printer-pilot.md`. Workshop > Printer says its reading in the
head, and the faceplate is the plate.

- **Merged:** PR A #352 (`affbe94`, the card's `percent` and `since`) and PR B #355 (`a75771f`, the page).
- **Deployed:** both are in release `54d0b0b`, live since 26 Nov 2026 21:35.
- **Runtime verified 27 Nov 2026 00:10** (plan B5), read-only and signed out against the live hub while the X2D was
  printing, at 390 x 844, 1024 x 1366 and 1440 x 900: the head said "The X2D is 41% through Rift10 pair70 clean x2d with
  hbs. About 12 h 8 min left, done around 12:15 PM."; the h1's name began "Printer:"; no purpose line; the plate had its
  lamp, job line and meter and no readout; nothing overflowed sideways; no page errors. The live card carried `percent`
  41.0. The read is written in full on #355.
- **Not seen live:** the owner's Pause button (signed out), a paused, finished, stale or offline printer (those are in
  `tests/browser/printer-say.mjs` only), a real iPhone or iPad, the installed app, VoiceOver.
- **Accepted 2026-11-27: go.** The owner answered the go/stop gate with "Go" on 27 Nov 2026, after the live read above. What the
  owner looked at on which device is not recorded. The pilot stays; A37's later steps (kit release two, Home, the
  other pages, Local AI) are open.

## One site (A22)

Amendment A22 (`docs/superpowers/specs/2026-11-11-amendment-a22-one-site.md`) is built as baseline steps 11 to 16.
Each step is recorded here when the owner has looked at it live. Pi Hub has run `793c248` since 12 November 2026
(release verified on the Pi; the shell cache is `pi-hub-shell-v203`).

### Step 11 (quick wins): Pi Hub half accepted 12 November 2026, Assistant half not yet

Plan: `docs/superpowers/plans/2026-11-11-step-11-one-site-quick-wins.md`. The step is accepted when both halves are
recorded.

- **Pi Hub half, Accepted 12 Nov 2026.** After the deploy of `793c248` the owner looked at the live pages and
  answered "Looks right, record it" (plan O4; criteria 1, 5 and 6). What the look covers: each page headed by its own
  name, Assistant and Privacy in ⌘K, "Wall display" on the wall's tab. Evidence: pi-hub #232, #233 and #234, the
  route-title test, and the owner's look.
- **Assistant half: merged, not shipped, not accepted.** The Assistant's labels (LocalAI #529) are on its `main` and
  passed local CI; they are live only after `npm run ship`. Criteria 2, 3 and 4 (the seven labels, a hidden view
  through ⌘K, `/api/lab/projects` answering 404) are recorded here after that ship and the owner's look.

### Step 12 (page list and frame): accepted 12 November 2026

Plan: `docs/superpowers/plans/2026-11-12-step-12-page-list-and-frame.md`.

**Step 12 accepted 12 Nov 2026.** With H4 (#237) and H5 (#238) live in `793c248`, the owner looked at the live pages
on their own phone and answered "Looks right, record it" (plan O3; criteria 5 and 6). The plan's look: five tabs and
no More; Movies in one tap, Papers in two, Health in one; Scan from Household's strip; the same five areas in the
desktop rail; ⌘K and the Site map listing every page under its area; an old address landing where A22 section 10 says.
The owner's answer was given for the look as a whole, not item by item.

Evidence beside the look:

- **Criterion 1 (five tabs, no More):** the live page serves five `data-page` areas; `tests/browser/tabbar.mjs`
  checks the labels fit at 320 px at three text sizes.
- **Criteria 2 to 4 (every page from its strip, ⌘K and the Site map; aliases redirect; one label, four places):**
  `tests/test_pages_list.mjs`, which reads the kit's `pages.json` (appliance-ui #33 and #34, kit 2.18.0).
- **The release:** the Pi's own run before it went live, 1931 passed and 1 skipped, plus the JS suite.

## Phone alerts (ntfy)

Alerts go to the household topic in `/etc/pi-status/ntfy_topic`, on every server listed in `/etc/pi-status/ntfy_servers` (one URL per line; ntfy.sh when the file is missing). Pi Hub, pi-status and Bambuddy all publish there.

A self-hosted ntfy is installed at `/opt/ntfy` (Docker, port 8093, cache on the USB drive) and runs behind Caddy at `https://ntfy.home.arpa` as well as direct LAN `http://10.0.0.80:8093`. It is configured with `upstream-base-url: "https://ntfy.sh"` so iOS lock-screen banners wake properly via APNs while keeping message bodies private. Household alerts in `/etc/pi-status/ntfy_servers` route 100% to the local instance (`http://127.0.0.1:8093`).

**Notices from the other systems (platform step 5, D2; since 2 November 2026).** LocalAI, mac-watch and print-lab post
their phone notices to `POST /api/notify/{source}` instead of sending their own, and Pi Hub sends them through the same
`push()` as its own alerts ([plan](superpowers/plans/2026-11-02-step-5-pushes-onto-pi-hub.md)).
- **Keys:** each source takes only its own host's key. `localai` takes LocalAI's deploy key, `mac-watch` the `mac`
  deploy key (both `X-Hub-Deploy-Key`, from `deploy/deploy-key.sh`), and `print-lab` the lab key (`X-Hub-Mac-Key`).
- **Body:** `{"kind", "title", "body"?, "click"?, "dedupe"?}`. Each source has a fixed list of kinds
  (`hub/notify_routes.py`, `SOURCES`). `click` must be https on the hub, `localai.home.arpa` or `10.0.0.81`.
- **Rules, all in Pi Hub:**
  - Quiet hours hold every kind except the urgent ones: LocalAI `failed`, `service`, `answer` and mac-watch `outage`.
    Urgent kinds are sent at high priority.
  - A repeat of the same `dedupe` from the same source within 10 minutes is dropped.
  - Past 10 notices per source in 10 minutes, Pi Hub sends one "More from …" push, and the rest get 429.
- **Answers:** 200 `{"outcome": "sent" | "held" | "duplicate"}`; 400 invalid; 401 wrong key; 413 too big; 429 over
  the cap; 502 when ntfy didn't take it. The sender keeps a 502 or 429 notice and tries again.
- **History:** every notice except a duplicate shows in System › Alerts with its source, and says when it was held or
  not sent. It is kept 30 days in the `inbound_pushes` table.

## Outside heartbeat (Healthchecks.io)

The one alarm that does not depend on Pi Hub (platform baseline D2). Every 5 minutes `pi-hub-heartbeat.timer` fetches
`https://hub.rahe-home.duckdns.org/healthz` through Caddy on the Pi, with the real certificate. `/healthz` reads the
database. Only a `{"ok":true}` answer sends a ping to the Healthchecks.io check `home-platform-alive` (period 5 min,
grace 5 min). A failed check is tried four times over 15 seconds, so the few seconds a release spends restarting
Caddy and Pi Hub don't skip a ping (one skipped ping was enough to flap the check Down and Up, 2-4 Nov 2026). If every
try fails it sends nothing, so Healthchecks.io alerts after about 10 minutes of silence and again when pings resume.

- **Secret:** `/etc/pi-hub/healthchecks.env`, owned by root, mode `0600`, one line `HC_PING_URL=<the check's ping URL>`.
  It is never in the repo. Like the other `/etc/pi-hub` secrets it is in the nightly backup, so a restored Pi keeps
  its heartbeat. Until the file exists, the service skips itself.
- **Started by:** each live release (`systemctl enable --now pi-hub-heartbeat.timer`) and `deploy/install.sh`.
- **Check it:** `ssh pi 'systemctl list-timers pi-hub-heartbeat.timer; journalctl -u pi-hub-heartbeat -n 5 --no-pager'`.
  A healthy run logs nothing. A failure names its cause and never the URL.
- **Acceptance test (outage path):**
  1. Stop the pings with `ssh pi 'sudo systemctl stop pi-hub-heartbeat.timer'`. Pi Hub itself stays up.
  2. Watch the check go Late (about 5 min), then Down (about 10 min), and confirm the alert arrives.
  3. Restart with `ssh pi 'sudo systemctl start pi-hub-heartbeat.timer'` and confirm the "up" notice.
- **Accepted 2 Nov 2026** (platform baseline step 2, D2):
  - Before: the dashboard showed Up, with the last ping at 02:31:17, the last successful heartbeat run.
  - 02:31:36: only `pi-hub-heartbeat.timer` was stopped. `pi-hub` and Caddy stayed active, and `/healthz` answered 200.
  - 02:41:17: Healthchecks.io changed the check to Down and emailed "home-platform-alive is DOWN". That is 10 min after
    the last ping (period 5 + grace 5). Late was not watched separately; Down after the grace period implies it.
  - 02:49:32: the timer restarted, and one heartbeat ran straight away. At 02:49:33 the check was Up and the "is UP"
    email arrived (downtime 8 min 15 s).

## Homebox (home inventory)

Homebox runs in Docker on the Pi (`/opt/homebox`, port 7745, data on the USB drive at `/mnt/usb1/homebox`), linked from App Suite and More. It is for tools, parts, appliances, manuals and warranties; filament stays in Bambuddy. Sign-up is off; it was open only while the owner made their account. The API-key pepper is in `/opt/homebox/homebox.env` (root only); changing it invalidates Homebox API keys. To let another person sign up: `cd /opt/homebox && sudo HBOX_ALLOW_REGISTRATION=true docker compose up -d`, then run `sudo docker compose up -d` again afterwards.

## AdGuard Home (ad and tracker blocking)

AdGuard Home runs in Docker on the Pi (`/opt/adguard`, host networking, DNS on port 53, web UI on port 3002; Grafana has 3000). Its work data is on the USB drive. Upstream DNS is Quad9 and Cloudflare over HTTPS. The default AdGuard DNS filter is on. The admin is `bill`; the password is in `/etc/pi-hub/secrets/adguard_admin` (root only). Devices use it only when DNS points at `10.0.0.80`: set it per device, or in the Orbi (Advanced › Setup › Internet Setup › Domain Name Server: primary `10.0.0.80`, secondary `9.9.9.9`, which keeps the internet working if the Pi is down). If a site breaks, allow it under Filters › Custom filtering rules or in the Query log.

## Backrest (backups)

- **The Pi:** Backrest (`/opt/backrest`, port 9898, a web UI for restic) backs it up every night at 03:30 into `/mnt/usb1/backups/restic/pi`: hub backups, `/etc`, `/opt`, and Bambuddy, Homebox, Paperless snapshots and NETMON data. Encrypted; it keeps 14 daily, 8 weekly and 12 monthly snapshots, and prunes on Sundays.
- **The Mac:** backs up at 01:30 (launchd `com.billrahe.restic-mac`, script `~/.config/restic/mac-backup.sh`, log `~/Library/Logs/restic-mac.log`) over SFTP into `/mnt/usb1/backups/restic/mac`. That covers `~/dev`, `~/PycharmProjects`, `~/.ssh` and Claude's memory, without build output or dependencies.
- **Passwords and login:** the repository passwords are in `/etc/pi-hub/secrets/restic_pi` and `restic_mac` (root only). The Mac's is also in its login Keychain as `restic-mac`. **Without them the backups can't be read.** Backrest's login is `bill`; the password is in `/etc/pi-hub/secrets/backrest_admin`.
- **HealthData stays in the house** (owner's decision, 4 Nov 2026, amendment A5). `~/HealthData` has its own Mac
  repository, `/mnt/usb1/backups/restic/mac-health`, written by the same script with the same retention. Its password
  is in the Mac's login Keychain as `restic-mac-health`. It is never in an off-site plan. The `mac` repository holds
  no HealthData: old snapshots were rewritten without it.

### Off-site copy (Google Drive, since 4 November 2026)

Platform baseline C1, amendment A5. The USB copies above share one drive with the movies, so a second encrypted copy
lives in the owner's Google Drive.

- **What:** Backrest repository `gdrive-offsite` (`rclone:gdrive:pi-offsite`, the Drive folder `pi-offsite`). Plan
  `pi-offsite` runs every night at 04:30, after the USB backup. It covers the same Pi paths (Bambuddy, `/etc`, Homebox,
  NETMON, `/opt`, Paperless, hub backups) plus the Mac's `mac` repository as files. Retention is 14 daily, 8 weekly and
  12 monthly. The repository prunes on Sundays at 06:00 and checks 5% of its data on the 1st at 07:00.
- **Alarm:** after each successful snapshot, a Backrest hook pings the Healthchecks.io check `offsite-backup` (period
  1 day, grace 6 h). A failed or missing backup sends nothing, so the check goes Late, then Down, and emails the owner.
- **Google access:** the owner's own OAuth client (Google Cloud project `pi-offsite`, Desktop app, scope `drive.file`,
  so it sees only files it created). The app is published "In production". Its branding links to this hub's
  `/privacy` page. The refresh token is only in Backrest's config on the Pi, as `RCLONE_CONFIG_GDRIVE_*`. To
  re-authorise, run `~/.local/bin/backrest-gdrive-repo` on the Mac.
- **Repository password:** in Apple Passwords as `gdrive-offsite` and on paper, **never in the Google account.**
  Without it, the Drive copy can't be read.
- **Check it:** Backrest › Plans › `pi-offsite` shows the last run. The Healthchecks.io dashboard shows `offsite-backup`
  Up.

#### Disaster restore (the Pi and its USB drive are gone)

1. On any computer with restic and rclone, authorise read-only access to Drive. Use the `pi-offsite` client's ID and
   secret from Google Cloud › Clients, or add a new Desktop client to that project:
   `rclone authorize "drive" --drive-scope drive.readonly --drive-client-id <id> --drive-client-secret <secret>`.
   Use `drive.readonly`. Under `drive.file`, a client may not see files that a different client created.
2. Make a remote named `gdrive` with that token (`rclone config`, type `drive`, the same scope).
3. `restic -r rclone:gdrive:pi-offsite snapshots`, with the password from Apple Passwords.
4. `restic -r rclone:gdrive:pi-offsite restore latest --target <empty folder>`. Add `--include <path>` for part of it.
   Inside the restore, the Mac's repository is at `repos/mac`. Open it with `restic -r <that folder>` and the Mac's
   password (`restic-mac` in the login Keychain, or `/etc/pi-hub/secrets/restic_mac` in the restored `/etc`).
5. Afterwards, revoke the temporary grant at myaccount.google.com › Security › Third-party access.

#### Acceptance (C1)

The five criteria from the platform baseline §12:

1. **Repository initialises:** done 4 Nov.
2. **A scheduled backup completes:** done 4 Nov. The first run was 11:48–11:59 (6.94 GiB), and the hook pinged the check.
3. **Visible independently of the USB and PC copies:** done 4 Nov. The owner saw the `pi-offsite` folder in Google
   Drive in a browser.
4. **Restored and verified:** done 4 Nov, from Drive into a scratch folder on the Pi.
   - A Pi archive's SHA-256 matched the original.
   - The restored Caddy root CA has the expected fingerprint (`C1:B4:…:12:45`, above).
   - `hub.db` passed `PRAGMA integrity_check`.
   - The restored Mac repository passed `restic check` and holds 0 HealthData file entries. That was checked with
     `restic ls --json`, counting file entries whose path contains `/HealthData`. A plain `grep` also matches the
     snapshot header line.
   - A restored `AGENTS.md` matched the Mac's copy.
   - The scratch folder was then deleted.
5. **A failure alerts:** done 4 Nov, with the owner (Healthchecks.io emails to the owner's inbox).
   - The check was set to period 1 h and grace 30 min. It was Up at 15:32 (UP email).
   - With only `pi-offsite`'s schedule disabled, the check went Down and the DOWN email arrived at 17:02.
   - With the schedule re-enabled, Backup now ran at 19:34 (snapshot `d0b35c6b`, 7.44 GiB in 23 s). The hook's ping
     brought the check back Up, and the UP email arrived at 19:34. Backrest shows the next scheduled run at 04:30.
   - Then the check went back to period 1 day and grace 6 h, and the Backrest login password was rotated (the record
     in `/etc/pi-hub/secrets/backrest_admin`, root only, 600).

**Accepted 4 Nov 2026:** all five criteria are evidenced above.

## The hub's menu (since 25 October 2026)

One menu by task (design: one home, step 2). The phone shows Home, Workshop, Documents, Media and More; More holds Home & network and System. The Assistant button opens Local AI and never carries a badge. The Home tab's badge is the count of Needs you.

| Section | Path | Inside (each area shows its pages as a strip, A6) |
|---|---|---|
| Home | `/` | Needs you (`/api/needs`: the hub's own live issues, Local AI's warnings, the printer) and one card per section; `/wall` |
| Workshop | `/workshop` | Printer (the X2D, camera, filament and projects from Bambuddy) \| Print lab (`/lab`) |
| Documents | `/documents` | Papers (find a document, owner only, Paperless user `hub`) \| Print (`/print`) \| Lists (`/lists`) |
| Media | `/media` | Movies (`/movies` redirects here) \| Drives (`/drives`) |
| Home & network | `/devices` | Devices (`/control` redirects here) \| Network (`/network`: Internet, Ad blocking via the root helper, Guest Wi-Fi) \| Weather (`/weather`) |
| System | `/system` | Health (Local AI, the workshop display and the PC under Other systems) \| Backups \| Versions \| Alerts \| Automations \| Settings (workshop display pairing) \| Site map (`/map`, every page and tool) |

Old App Suite addresses (`/apps/...`, `/bambuddy`, `/grafana`, `/status`) redirect to the section that now holds the tool. Links to tools use the `*.home.arpa` names when the hub is opened by one, and the old `IP:port` otherwise. Browser check from the Mac: `cd tests/browser && npm install && node structure.mjs http://10.0.0.80`.

## The front gate (since 24 October 2026)

Every house tool has a name under `home.arpa`, behind one sign-in (design: `docs/superpowers/specs/2026-10-24-one-home-design.md`).

| Name | Goes to |
|---|---|
| `home.home.arpa` | Pi Hub (no gate; it is where you sign in) |
| `assistant.home.arpa` | Local AI (PC, https://10.0.0.81) |
| `bambuddy.home.arpa` | Bambuddy (Pi :8000) |
| `paperless.home.arpa` | Paperless (PC :8010) |
| `homebox.home.arpa` | Homebox (Pi :7745) |
| `backups.home.arpa` | Backrest (Pi :9898) |
| `network.home.arpa` | Grafana (Pi :3000), signed in as `bill` automatically |
| `status.home.arpa` | Uptime Kuma (Pi :3001) |
| `adguard.home.arpa` | AdGuard (Pi :3002) |
| `devices.home.arpa` | Homebridge (Pi :8581) |
| `pi.home.arpa` | Cockpit (Pi :9090) |
| `scan.home.arpa` | scanservjs (Pi 127.0.0.1:8095) |

- **Break-glass access if Pi Hub is down:**
  If Pi Hub (`127.0.0.1:8100`) or Caddy fails, or if locked down to loopback under step 6, access Cockpit or Backrest directly via an SSH local port-forward:
  ```sh
  ssh -L 9090:127.0.0.1:9090 -L 9898:127.0.0.1:9898 pi
  ```
  Then open `https://localhost:9090` (Cockpit) or `http://localhost:9898` (Backrest) in your browser.

- **Names:** AdGuard rewrites `*.home.arpa` and `home.arpa` to `10.0.0.80`. A device uses them when its DNS is the Pi (the Orbi setting above), or, away from home, through Tailscale's split DNS for `home.arpa` (admin console › DNS).
- **Real names (from 1 Nov 2026; the home.arpa names are retired):** every tool answers at `<tool>.rahe-home.duckdns.org`, the hub at `hub.rahe-home.duckdns.org` (`docs/superpowers/specs/2026-11-01-real-names-design.md`). Public DNS (DuckDNS) points the name at the Pi's Tailscale address `100.92.174.18`, so it works on any device with Tailscale on; AdGuard rewrites `*.rahe-home.duckdns.org` to `10.0.0.80` for the house. One Let's Encrypt wildcard certificate covers them, renewed by Caddy through DuckDNS with the token in `/etc/pi-hub/secrets/duckdns.env` (root 600): no device needs to trust anything. Old `https://<tool>.home.arpa` addresses redirect to the same page on the real name. `home.home.arpa` stays only for the Workshop display (`/api/display/*`, pinned to Caddy's CA in its firmware), the Mac's Print lab sync (`/api/lab/*`) and `/home-ca.crt`; `updates.home.arpa` stays for the display's updates. Moving those needs a firmware release and a print-lab change.
- **Plex (A6 decision plex, revised 4 Nov 2026):** Plex is not behind the gate and has no name here. Media's "Open in Plex" and each movie's link open Plex's own web app, `https://app.plex.tv/desktop` (a movie: `…/desktop/#!/server/<machine id>/details?key=…`, the id from `/api/movies`), where a household member signs in with their Plex account. Posters come through the hub's own `/api/plex/thumb`. The TVs' and phones' Plex apps keep talking to `:32400` on the LAN, untouched. Plex appears in the tool registry as an outside tool (`external`, kit 2.3.0), so the Site map and ⌘K list it too.
- **The gate:** Caddy on the Pi (`/etc/caddy/Caddyfile`, installed by each release from `deploy/caddy/Caddyfile`) holds ports 80 and 443. Pi Hub now listens on `127.0.0.1:8100`. Each name except `home.` asks the hub's `GET /api/gate` first: the owner goes through, anyone else goes to the hub's sign-in and comes back after it.
- **Sign-in:** signing in as the owner at `https://home.home.arpa` lets each tool get its own `hub_gate` cookie on first visit through a one-time code (30 s, single use, that tool only), because `home.arpa` is a public suffix and browsers refuse a cookie shared across it. The cookie is a gate-only token (it ends with the sign-in that made it; it never works as a hub session, and Caddy empties it before any tool sees it). Signing out removes the sign-in and every gate token it made. If a tool keeps sending you back, the hub renews the gate token once, then says the browser is refusing the cookie. Tools with their own login (Bambuddy, Homebox, Backrest, AdGuard, Homebridge, Cockpit, Paperless, Local AI) still ask once per browser.
- **Grafana:** signs in whoever the gate names, but only from 127.0.0.1 and only under a secret header name shared by Caddy and Grafana (`/etc/pi-hub/secrets/grafana_gate.env`, made by `install.sh`; netmon reads it with `env_file`; Caddy refuses to start without it, and its admin API is a private socket, `/run/caddy/admin.sock`, so the name can't be read from it). Other services on the Pi, such as Uptime Kuma, can send any header from 127.0.0.1, so the name is what proves the gate sent it. The gate also removes any client-sent `X-Remote-User`, `X-Webauth-User` or secret-named header. User `bill` is an org Admin (not a server admin) with an unknown password; the `admin` login still works with `/etc/pi-hub/secrets/grafana_admin`. To change the secret, delete the file, run `deploy/install.sh`, then `cd /opt/netmon && sudo docker compose up -d grafana`.
- **Certificates:** Caddy's own CA. Its root is at `https://home.home.arpa/home-ca.crt`; trust it once on each device (iPhone: download, then Settings › General › VPN & Device Management, then Settings › General › About › Certificate Trust Settings; Mac: open it in Keychain Access, set to Always Trust). The CA lives in `/var/lib/caddy`; **never delete it**, or every device must trust a new one.
- **Check it:** `ssh pi 'sudo bash /opt/pi-hub/current/deploy/gate-check.sh'` prints one line per check. The nightly self-check includes "The front gate answers".
- **Old addresses (locked 31 Oct 2026, step 6):** the Pi's tools listen on 127.0.0.1 only (`deploy/pi-lock.py`). Plain `http://10.0.0.80` answers only the machine paths (`/api/now*`, `/api/needs`, `/api/records` (Local AI's printer reading), `/api/systems` (Local AI's Systems strip), `/api/webhook/bambuddy`, `/api/shortcut/*`, `/healthz`) and `/home-ca.crt`; everything else is redirected to `https://home.home.arpa`. What stays open, and why:
  - Bambuddy `:8000`, for an allow-list only (nftables table `inet pi_lock`, `/etc/pi-lock/firewall.nft`): the Pi and its containers, the PC (`10.0.0.81`, Tailscale `100.78.96.97`: Local AI), the Mac (`10.0.0.82`, Tailscale `100.109.178.34`: print-lab) and the Workshop display (`10.0.0.124`). The Mac and the PC reach the Pi through Tailscale even at home (the Pi advertises `10.0.0.80/32`), so their tailnet addresses are what arrive.
  - Paperless `:8010` on the PC, for the Pi only (Windows firewall rule `PiLock-Paperless-8010`, `deploy/windows-lock-paperless.ps1`). Known gap: the PC advertises its own `10.0.0.81/32` on Tailscale, and tailnet traffic delivered that way is not filtered by the rule, so tailnet devices (all the owner's) still reach it.
  - Uptime Kuma's Pi Hub, Grafana and Bambuddy monitors use `127.0.0.1` addresses.
  - **Undo:** `ssh -t pi sudo python3 /opt/pi-hub/current/deploy/pi-lock.py undo`; on the PC, as admin, `powershell -NoProfile -File windows-lock-paperless.ps1 -Undo`; then release a commit with the pre-step-6 Caddyfile. `pi-lock.py status` shows each item. A netmon deploy re-applies the lock.
- **Rollback:** a release from before the gate runs its hub on :80, so a release (or rollback) without `deploy/caddy/Caddyfile` stops Caddy.
- **Paperless** keeps its own login. Its port is limited to the Pi since step 6 (see the gap above); turning on its trusted login is still to do.

## Workshop display on Pi Hub

Step 1 of moving the workshop display's household side onto Pi Hub. Built, not yet in use: the display still pairs with Local AI until you pair it here.

**Pairing.** System, "Workshop display", Pair display. The page shows a 6-digit code with the minutes left (it re-checks every 5 seconds while open). Type it on the display. Afterwards the card says "Paired <date>"; "Pair again" makes a new code. Owner only.

**The hub key and Local AI's CA.** `deploy/install.sh` (run from the Mac) does two things on the Pi, each only if missing and never overwriting:
- Creates `/etc/pi-hub/secrets/localai_hub_key` (random, no trailing newline, mode 0640 root:pi-hub) and prints `LOCALAI_HUB_KEY_SHA256=<hash>`. Only the hash is printed. Put that line in Local AI's `C:\LocalAI\stack\stack.env`, then recreate the appliance so it loads it (this restarts Local AI, so ask first): `docker compose --env-file C:\LocalAI\stack\stack.env -f C:\LocalAI\repo\deploy\stack\compose.yml up -d appliance`.
- Reads Local AI's CA from the PC over ssh (`ssh windows`, `C:\LocalAI\https\localai-ca.crt`; never plain HTTP), checks it parses as a certificate, installs it as `/etc/pi-hub/secrets/localai-ca.crt` (0644), and prints its SHA-256 fingerprint. Confirm it matches the CA you expect; if the PC is off or ssh fails, that step is skipped and the release continues; rerun later.

**Check.** Pair a display, then `curl -s -H "X-Hub-Display-Key: <display key>" https://home.home.arpa/api/display/feed`: it should show the household cards, and `ai.available: true` once Local AI has the hash.

**Rollback.** Pair the display with Local AI again (its own pairing screen); the display then ignores Pi Hub. Nothing on the Pi needs undoing.

## Family-room panel

The family-room Skylight's page (`~/dev/family-room`, its own local repo; a household display, outside the platform baseline) is served at `https://family.rahe-home.duckdns.org`. It is not in use yet: the Skylight is still stock until its kiosk plan (`~/dev/family-room/docs/`) is approved stage by stage.

**What the Pi serves.** Caddy (`site_family` in `deploy/caddy/Caddyfile`), checks in this order:
- Only `10.0.0.18` (the Skylight, on the house network) and `100.109.178.34` (the Mac over Tailscale) get in; anything else gets 403.
- Only GET and HEAD (405 otherwise).
- `/api/laundry` goes to the hub's read-only `GET /api/shortcut/laundry`. Caddy adds the panel's Shortcut key from `FAMILY_ROOM_HUB_KEY` in `/etc/pi-hub/secrets/family_room.env` (root, 0600, read by systemd for Caddy) and drops cookies and the peer headers, so the hub never takes it for the owner, even from the Mac. The key never reaches the display or the page.
- Everything else is a file from `/srv/family-room/current`.

**Verified access assumptions (2 Nov 2026).**
- `family.rahe-home.duckdns.org` resolves to `10.0.0.80` through AdGuard and to the Pi's Tailscale address publicly.
- AdGuard's query log shows the house's DNS reaching it through the router (`10.0.0.1`), and the Mac as `100.109.178.34`.

**Still to verify on the device:**
- that the Skylight uses the router's DNS;
- that the Skylight arrives as `10.0.0.18` (Caddy logs no access lines; check with a one-off request from the Skylight);
- that it keeps that address, which needs a DHCP reservation (a network change, so ask first).

**Setup, once.**
1. In Settings → Shortcut keys, make a key named "Family room panel" (one already exists from 2 Nov; reuse it).
2. Put it on the Pi:
   ```
   printf 'FAMILY_ROOM_HUB_KEY=%s\n' "<key>" | ssh pi "sudo sh -c 'umask 077; cat > /etc/pi-hub/secrets/family_room.env'"
   ```
3. Run `deploy/install.sh` from the Mac. It adds the file to Caddy's environment and creates `/srv/family-room/releases`. This restarts Caddy, so ask first.

Without the file, the panel shows "Pi Hub isn't answering" for the appliances.

**Publish, from the Mac.**
- `deploy/family-room-release.sh publish` ships the committed `prototype/` of `~/dev/family-room`. Uncommitted changes are refused.
- Each release is `/srv/family-room/releases/<commit>`, with `version.json` naming the commit. `current` is switched in one rename.
- The five newest releases are kept; the live and previous ones are never removed.
- `list` shows them, with `*` on the live one.
- Check the live one with `curl -s https://family.rahe-home.duckdns.org/version.json` from the Mac.

**Roll back.**
- To the previous release: `deploy/family-room-release.sh rollback` (run it again to go forward). Nothing on the Skylight changes.
- To take the site away: remove the `@family` block from the Caddyfile and release. The files and the key can stay.
- To revoke the key: remove "Family room panel" in Settings → Shortcut keys.
