# OctoEverywhere: one camera connection

The Bambu X2D allows one comfortable RTSP session. The Pi's `x2d-camera-bridge` already holds it and serves the picture
on `127.0.0.1:8092`. The OctoEverywhere Bambu connector (`octoeverywhere-bambu.service`) used to open a second session and
run its own ffmpeg transcoder (about 135% CPU) for as long as a print runs.

## What the patch does

`bambu-local-camera.patch` changes one file, `bambu_octoeverywhere/bambuwebcamhelper.py`, and only when you opt in.
Without the opt-in the patched connector behaves exactly like upstream (`test_override.py` checks that).

Opt in with `octoeverywhere-bambu.service.d/local-camera.conf` (a systemd drop-in, copied to
`/etc/systemd/system/octoeverywhere-bambu.service.d/`):

| Variable | Meaning |
|---|---|
| `OCTO_BAMBU_CAMERA_OVERRIDE=on` | the switch; anything else leaves upstream behaviour |
| `OCTO_BAMBU_CAMERA_SNAPSHOT_URL` | http(s) snapshot URL for "Bambu Cam" (required with the switch) |
| `OCTO_BAMBU_CAMERA_STREAM_URL` | http(s) MJPEG URL for "Bambu Cam" (required with the switch) |
| `OCTO_BAMBU_CAMERA_HEALTH_URL` | optional JSON health URL; if it reports not ok, no ffmpeg, or a frame over 10 s old for 20 s, the camera falls back to the printer's own RTSP stream |

If the switch is on but a URL is missing or not http(s), the connector logs an error and stays on upstream behaviour. When the
override is active it logs one line at start: `camera override ACTIVE`. The camera keeps its name ("Bambu Cam") and index 0; the
print-state keep-alive is unchanged, except in one case: a native RTSP/WS capture that started during an outage of the
override source is allowed to end once the source is healthy again (upstream would keep it, and its second printer session, for the rest of the print). These variable names are ours, not an upstream feature.

Why not the portal's Alternative Webcam alone: the connector keeps its RTSP transcoder alive for the whole print
(`ShouldQuickCamStreamKeepRunning` returns `IsPrinting`), and Gadget asks for the *default* webcam, which is index 0, the
built-in Bambu Cam, unless the portal has pushed a default to the connector. On 1 Dec 2026 no `webcam-settings.json`
existed on the Pi, so the portal setting had never reached it. Redefining the built-in item works whatever the portal holds.

## Apply, check, roll back (on the Pi, as `bjrmc`)

    deploy/octoeverywhere/apply-local-camera.sh --check    # upstream | patched | legacy | unknown; exit 3 = configured but absent
    deploy/octoeverywhere/apply-local-camera.sh            # idempotent; only on the exact upstream file (connector 0f19f5d)
    sudo systemctl restart octoeverywhere-bambu            # needs the owner's go-ahead
    deploy/octoeverywhere/apply-local-camera.sh --revert   # then restart again; also remove the drop-in to opt out

The script keeps the original in `/home/bjrmc/bambuwebcamhelper.py.orig-0f19f5d` and works from SHA-256 values: upstream
`0c2d596d…`, patched `2c20f702…`. It never patches an unknown file. `legacy` is an earlier version of this patch (`1c9024b1…`, the always-on first one, or `486cca83…`); `apply` moves it to the
current version through the backup.

A connector update replaces the file. `--check` then prints `upstream` or `unknown` and exits 3 while the drop-in still
opts in, so the override is silently off and the connector is back on its own transcoder. Run `--check` after any connector
update (a follow-up wires it into the hub's health). Then re-read the new upstream `GetWebcamConfig` and
`ShouldQuickCamStreamKeepRunning`, regenerate the patch and the checksums, and re-run `test_override.py` before applying:

    PYTHONPATH=/home/bjrmc/octoeverywhere /home/bjrmc/octoeverywhere-env/bin/python3 deploy/octoeverywhere/test_override.py <patched file>

Nothing reapplies the patch automatically.

The Pi's nightly self-check (`deploy/pi-hub-selfcheck.py`) runs this `--check` from `/home/bjrmc/oe-camera-patch/` (where the
artifact is installed) whenever the drop-in opts in, and fails "Camera override applied" with the file's state if the patch is
gone, which sends the usual phone alert. A check that cannot run also fails.

## Failover timing (request-driven, not a timer)

The override's health check runs only when the connector builds its camera list, and that happens on a request (Gadget about
every 20-40 s, a portal live view or snapshot, a webcam-list command). Nothing polls in the background. The result is cached
for 5 s. The first failing check starts a 20 s grace; the camera moves to the printer's own stream at the first request after
that grace ends. In the worst case the fallback therefore starts about 20 s plus one request interval (up to 40 s) after the
outage began, so an outage shorter than about 40 s usually never triggers it, and one of about 60 s or more always does.

Measured on 1 Dec 2026 (the bridge stopped, then started):
- 45 s outage (20:53:11 to 20:53:59): the last healthy request was 20:52:52 and the first failing check came only at 20:53:54,
  the next Gadget request. The bridge was back at 20:54:00, 6 s into the 20 s grace, so no fallback and no native ffmpeg.
  That is why 45 s did not trigger the 20 s setting: the clock starts at the first request that notices, not at the outage.
- 100 s outage: native ffmpeg started at 20:56:02 and ran during the outage. After the bridge returned (20:57:47) the native
  capture exited by 20:57:56 and the camera went back to the override source. For about 10 s there were two printer
  sessions. Afterwards: native ffmpeg 0 and one session in every sample.

Failback is also request-driven: the first request after the bridge reports healthy uses the override again, and the native
capture is released within 30 s of that (`ShouldQuickCamStreamKeepRunning`). A live view or Gadget request that arrives
during the grace is served by the override source's reader, which keeps retrying every second.

## Known behaviour

- After a bridge restart the connector's local reader retried for about 3 s and reconnected, but Gadget's upload counter paused
  for about 90 s around it (restart at 19:30:19, next upload after 19:31:41). While the bridge is down the picture is stale; nothing
  in the hub says so yet (tracked).
- A restart of the connector, or of the bridge, can stall the printer's camera for about 15 s, and the bridge restarts its
  pipeline once. Seen on 1 Dec 2026 at both connector restarts.
- If the bridge is down for more than 20 s while a print runs, the connector falls back to its own RTSP transcoder and
  keeps it for the rest of the print (upstream behaviour), until the connector restarts.

## Request for upstream (OctoEverywhere)

> **Title:** Let a Bambu connector use a local camera source, and stop the native QuickCam transcoder
>
> The Bambu connector always defines one built-in camera from the printer's RTSP stream, and
> `ShouldQuickCamStreamKeepRunning` keeps its ffmpeg transcoder running for the whole print. On a Raspberry Pi 4 that is
> about 135% CPU, and a second RTSP session on a printer that already feeds a local camera service.
>
> Please add a supported setting (config option or environment variable) that either replaces the built-in camera's snapshot
> and stream URLs with local ones, or disables the built-in camera. Also let the keep-running policy be configured, or only
> hold the transcoder while a consumer has asked for an image in the last N seconds. Without that, a user-defined
> Alternative Webcam does not stop the transcoder, and Gadget still reads the built-in camera unless the default name has
> been pushed to the connector.

## Measured on the Pi 4 (X2D printing, 5 fps bridge, CPUQuota=150%, 1 Dec 2026)

Baseline before: connector transcoder about 135-140% plus bridge about 85-90%, about 225% combined, 74-78 °C, two camera
sessions. After the patch, 45 minutes (90 samples, 18:43-19:28):

| | Result |
|---|---|
| Combined camera CPU | 84-86% (bridge ffmpeg ~83% + connector Python ~2%); native ffmpeg launches: 0 |
| Printer camera sessions (port 322) | 1 in every sample |
| Temperature | 62-71 °C, average 64 °C; the sticky `0x80000` flag only, no active throttling |
| Bridge quota throttling | 2.0% of periods (544 of 26,904) |
| Frame age | 25-251 ms, average 113 ms; HD generated at 5.04 fps; delivered to an MJPEG client 5.03 fps, largest gap 0.33 s |
| Memory | bridge 151 -> 153 MB, connector 51 -> 52 MB |
| Bridge pipeline restarts | none in the window |

Bridge restart test (19:30): the connector's local reader retried for about 3 s and reconnected; no fallback to RTSP, no
native ffmpeg. Gadget's upload counter paused for about 90 s around it, then resumed.
Not measured: remote live view with a viewer connected, and whether Gadget's scores were unchanged.

## Post-deployment check of the opt-in version (1 Dec 2026, 21:00-21:15, 30 samples, printing)

Combined camera CPU 85-86% (average 85%), 61.8-64.7 °C (average 63.4), only the sticky `0x80000` heat flag, quota throttling
2.2% (189 of 8,771 periods), frame age at most 244 ms, bridge memory 139 -> 140 MB, connector 44 -> 44 MB, one printer camera
session and no native ffmpeg in every sample, no bridge pipeline restarts in the window (the count of 1 is the deliberate test
stop/start).

## Acceptance still owed (manual; not verified by this record)

- **Gadget AI analysis.** Confirmed: images leave the Pi to the Gadget server about every 25-45 s (about 230 KB per 45 s) and the
  connection stayed up. Not confirmed: that Gadget analysed them or would raise a failure alert. The connector does not log scores
  at normal verbosity. Check the print's Gadget status in the OctoEverywhere app for a recent "last checked" time and a score.
- **Remote live view, correlated in time.** The owner opened and closed the view, but the connector does not log viewers, so the
  session cannot be placed on the benchmark timeline. All 90 benchmark samples show one printer session, no native ffmpeg and
  connector Python at 1-3% CPU, so nothing in the window shows a viewer costing resources. Record the clock times next time.
- **Notification images** were not triggered.

## Related findings

- The hourly `pi-hub-mirror` job failed at 19:00:06 and in every hour the Pi's journal covers (since 10:00): `ssh: Could not
  resolve hostname windows`, exit in 60 ms, so it did not cause the quota throttling seen from 18:56 to 19:01. The latest local backup
  (`/var/backups/pi-hub/pi-20261201-0331.tgz`, 03:32) is current; the copy to the PC is not happening.
- The printer access code is visible in `ps` for the bridge's ffmpeg (the connector's own ffmpeg, which showed it too, no longer runs).
