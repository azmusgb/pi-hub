# OctoEverywhere: one camera connection

The Bambu X2D allows one comfortable RTSP session. The Pi's `x2d-camera-bridge` already holds it and serves the picture
on `127.0.0.1:8092`. The OctoEverywhere Bambu connector (`octoeverywhere-bambu.service`) used to open a second session and
run its own ffmpeg transcoder (about 135% CPU) for as long as a print runs.

## What the patch does

`bambu-local-camera.patch` changes one file, `bambu_octoeverywhere/bambuwebcamhelper.py`. The built-in "Bambu Cam" item
now points at the bridge (`/x2d/hd.jpg` for snapshots, `/x2d/stream.mjpg` for live view) while the bridge reports
`ok`, `ffmpegRunning` and a frame under 10 s old. If the bridge is unhealthy for 20 s the item falls back to the printer's
own RTSP URL, as upstream does. `OCTO_BAMBU_LOCAL_CAMERA=off` in the service environment disables the change;
`OCTO_BAMBU_LOCAL_CAMERA_BASE` changes the bridge address.

Why not the portal's Alternative Webcam alone: the connector keeps its RTSP transcoder alive for the whole print
(`ShouldQuickCamStreamKeepRunning` returns `IsPrinting`), and Gadget asks for the *default* webcam, which is index 0, the
built-in Bambu Cam, unless the portal has pushed a default to the connector. On 1 Dec 2026 no `webcam-settings.json`
existed on the Pi, so the portal setting had never reached it. Redefining the built-in item works whatever the portal holds.

## Apply, check, roll back (on the Pi, as `bjrmc`)

    deploy/octoeverywhere/apply-local-camera.sh --check    # upstream | patched | unknown
    deploy/octoeverywhere/apply-local-camera.sh            # only on the exact upstream file (connector 0f19f5d)
    sudo systemctl restart octoeverywhere-bambu            # needs the owner's go-ahead
    deploy/octoeverywhere/apply-local-camera.sh --revert   # then restart again

The script records the original in `/home/bjrmc/bambuwebcamhelper.py.orig-0f19f5d`, and refuses to apply or revert
unless the file's SHA-256 is exactly the recorded upstream or patched one. A connector update replaces the file, so `--check`
then prints `unknown`: re-read the new upstream `GetWebcamConfig` and `ShouldQuickCamStreamKeepRunning`, regenerate the
patch and the two checksums, then apply.

## Known behaviour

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
