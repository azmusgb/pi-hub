# Pi Hub Now: Scriptable widget

A Home Screen and Lock Screen widget for iPhone. It reads the hub's existing read-only `/api/now`; nothing on the Pi changes.
It shows the running print (progress ring, filament dot, layer, live "Done 2:41 PM · in 34 min"), else what needs
attention, else "All clear". "All clear" appears only for a fresh, complete reading: a failed fetch falls back to the
last good reading with an "Updated N min ago" badge, and with no reading at all it says "Can't reach Pi Hub".

It is a Scriptable script, so it is not signed and does not expire.

## Install

1. Install **Scriptable** (free) from the App Store. The phone must reach the Pi (home Wi-Fi or Tailscale).
2. In Scriptable tap **+**, paste the contents of `PiHubNow.js`, name it `Pi Hub Now`.
3. Run it in the app: pick a size to preview. A first run asks nothing else.
4. Add the widget: long-press the Home Screen > **+** > Scriptable > choose a size > tap it > Script: `Pi Hub Now`.
   For the Lock Screen: customise the Lock Screen > Add widgets > Scriptable.
5. Away from the Pi, set the widget's **Parameter** to the hub address if it differs from `http://10.0.0.80`.

Tapping the widget opens the matching hub page (`/workshop` while printing).
Widgets refresh when iOS allows, about every 5 minutes while printing and 15 otherwise, so they are not live; the
countdown text is live on its own.

## Test

    node --test tools/scriptable/PiHubNow.test.mjs

The tests cover the view logic, including a failed, cached, partial and stale reading. Rendering needs Scriptable.
