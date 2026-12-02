#!/bin/bash
# Serve the OctoEverywhere Bambu connector's "Bambu Cam" from the Pi's x2d-camera-bridge, so the connector never opens a
# second printer RTSP session or runs its own ffmpeg transcoder. Run ON THE PI as the connector's user (bjrmc).
#   apply-local-camera.sh           apply (refuses unless the file is the exact upstream version this patch was made for)
#   apply-local-camera.sh --revert  restore the original (refuses unless the file is the exact patched version)
#   apply-local-camera.sh --check   say which state the file is in; exit 0 only when patched, 3 when the override is
#                                   configured but the patch is absent (for example after a connector update)
# Restart octoeverywhere-bambu afterwards (needs the owner's go-ahead). A connector update replaces the file: --check
# then says "unknown", and the patch must be re-checked against the new upstream before applying again.
set -euo pipefail
ROOT=${OCTO_ROOT:-/home/bjrmc/octoeverywhere}
F=$ROOT/bambu_octoeverywhere/bambuwebcamhelper.py
BAK=${OCTO_BACKUP:-/home/bjrmc/bambuwebcamhelper.py.orig-0f19f5d}
PATCH=$(dirname "$(readlink -f "$0")")/bambu-local-camera.patch
UPSTREAM_SHA=0c2d596d017cbbac10afd69edb1489b953631e87f46ebebc4349ea1d4ef12347   # connector commit 0f19f5d
PATCHED_SHA=2c20f70215f9a6f30f0c6a2cfc917da9fe70ae51d6fe116a6ed74dc923ebe756
# earlier versions of this patch: the always-on first one (1c9024b1) and the opt-in one without the fallback keep-alive fix (486cca83)
LEGACY_SHAS="1c9024b1d612403a32e9e044f74c3a48aa2b9357deb5d5adac025cbbe38d3536 486cca8318544d160fc5a11bd3c65a49db9da083149db49b365b6711b202b98d"
DROPIN=${OCTO_DROPIN:-/etc/systemd/system/octoeverywhere-bambu.service.d/local-camera.conf}
sha=$(sha256sum "$F" | cut -d' ' -f1)
state=unknown; [ "$sha" = "$UPSTREAM_SHA" ] && state=upstream; [ "$sha" = "$PATCHED_SHA" ] && state=patched; case " $LEGACY_SHAS " in *" $sha "*) state=legacy ;; esac
case "${1:-apply}" in
  --check)
    echo "$state"
    if [ "$state" != patched ] && grep -qs "OCTO_BAMBU_CAMERA_OVERRIDE=on" "$DROPIN"; then
      echo "WARNING: the override is configured in $DROPIN but the connector file is '$state', so it is NOT active" >&2; exit 3
    fi
    [ "$state" = patched ] ;;
  apply)
    [ "$state" = patched ] && { echo "already patched"; exit 0; }
    [ -e "$BAK" ] || { [ "$state" = upstream ] && cp -p "$F" "$BAK"; }
    if [ "$state" = legacy ]; then   # move the first version back to upstream through the verified backup
      [ "$(sha256sum "$BAK" | cut -d' ' -f1)" = "$UPSTREAM_SHA" ] || { echo "backup $BAK is not the upstream file" >&2; exit 1; }
      cp -p "$BAK" "$F"; state=upstream
    fi
    [ "$state" = upstream ] || { echo "refusing: $F is '$state' (expected the upstream file $UPSTREAM_SHA)" >&2; exit 1; }
    (cd "$(dirname "$F")" && patch -p0 --forward "$(basename "$F")" < "$PATCH")
    [ "$(sha256sum "$F" | cut -d' ' -f1)" = "$PATCHED_SHA" ] || { cp -p "$BAK" "$F"; echo "patched file differs from the recorded result; restored" >&2; exit 1; }
    python3 -m py_compile "$F" && echo "patched; restart octoeverywhere-bambu to use it" ;;
  --revert)
    [ "$state" = upstream ] && { echo "already original"; exit 0; }
    [ "$state" = patched ] || [ "$state" = legacy ] || { echo "refusing: $F is '$state', not a patched version" >&2; exit 1; }
    [ "$(sha256sum "$BAK" | cut -d' ' -f1)" = "$UPSTREAM_SHA" ] || { echo "backup $BAK is not the upstream file" >&2; exit 1; }
    cp -p "$BAK" "$F" && echo "reverted; restart octoeverywhere-bambu" ;;
  *) echo "usage: $0 [--check|--revert]" >&2; exit 2 ;;
esac
