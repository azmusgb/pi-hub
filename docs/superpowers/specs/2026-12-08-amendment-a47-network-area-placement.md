# Proposal A47: Where Lights and Weather belong (the Network area holds the internet)

**Draft.** Approval and merge of this proposal are required before any product change. The amendment number is provisional.
Amends: A6 decisions 1 to 3 (`2026-11-04-amendment-a6-navigation-cleanup.md`: strips, network-split, weather).

## Evidence

On Pi Hub `main` (8 Dec 2026) the Network area (`pages.json` area `network`) holds three pages: Lights (`/devices`),
Internet (`/network`) and Weather (`/weather`). Tapping Network opens Lights, not the internet, and only one of the three
pages is about the network. The owner noticed it on 8 Dec 2026: "weather seems to not belong". A6 put Weather under "Home &
network" when the area was still named that; the area has since been renamed Network, so two of its three pages lost their
reason to be there. The baseline's own route table keeps Weather as "Home › Weather, opened from Now's weather record".

## Proposed behavior

1. **Weather moves to the Home area**, as the baseline's route table says. `/weather` keeps its address.
2. **Lights moves to the Home area** with it. The house's lights and plugs and the weather outside are both "the house, now".
   `/devices` keeps its address; links that meant devices keep working.
3. **The Network area is the internet.** Its first page, and the page the Network tab opens, is Internet (`/network`). The
   machines on the network (the Windows PC, the printer, the Pi) already show there as "In the house" rows, so the area has room to
   grow without borrowing unrelated pages.
4. Home's page strip becomes Home | Lights | Weather. The Wall display stays a link, not a strip page.
5. The bottom bar stays at five areas. No route, API or permission changes.

## Alternatives considered

- **Move Weather only.** Leaves Lights in an area it does not belong to, and Network would then be Lights and Internet.
- **Fold Network into System.** Fewer tabs, but the internet is something the household looks at daily and System is for the
  owner's upkeep. Rejected for now.
- **Leave as is.** The tab's label and its first page disagree.

## Acceptance

- `pages.json` places `lights` and `weather` in area `home` and `internet` in area `network`; the bottom bar, the rail, the site map,
  the page strips and the palette agree. The kit change lands in appliance-ui first and is synced here as its own PR.
- Tapping Network opens Internet; tapping Home still opens Home. Every old address (`/devices`, `/weather`, `/network`) still loads.
- Nothing links to a page that moved by area name; the area-strip and sitemap tests pass with the new map.
- Phone, tablet and desktop widths, light and dark; keyboard order follows the strip.

## Not changed

Page contents, data, permissions, the wall, the Assistant's areas, or the number of areas.

## Open decision for the owner

Approve the placement above, or choose an alternative. Nothing is implemented until this proposal is approved and merged.
