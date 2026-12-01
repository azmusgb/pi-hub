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
