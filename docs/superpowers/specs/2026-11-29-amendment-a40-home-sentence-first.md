# Amendment A40: Home opens with one sentence, then what needs you, then the day; healthy systems fold into one line

Date: 2026-11-29 · Status: **proposed** (approved when the owner merges this PR; D1-D7 as recommended) · Amends:
- **A8** (`2026-11-05-amendment-a8-home-dashboard.md`): D2 (Needs you beside the rack) and D3 (Systems is a rack) change;
  D1 (Today is the hero) is kept but narrowed to what the hub can date; D4 (readouts) is kept.
- **A37** (the spoken readout): the sentence stays the page's `<h1>` and becomes its one large element.
- **A34** (only where it places Today on Home, as the Home review reports; unverified): D5.
- **A39** (`2026-11-29-amendment-a39-one-place-per-fact.md`): D1-D3 are built here, not separately.

Read on 29 Nov 2026: pi-hub at `4bd26ad`, appliance-ui 2.39.0, live hub state at 9:13 PM. Evidence: the owner asked for a
Home overhaul that "feels intentional, not AI made", named four faults (equal-weight blocks, wording, look and feel,
content repeated from other pages), and chose to stay inside the design contract. A prototype is at
https://claude.ai/artifact/KQknp6K3Z5AyZBLk9pzqHh. Under the frozen baseline this is a proposal until this PR merges;
nothing here is built by being said.

## Why

Home draws a spoken line, a plate, a Today band with up to five lanes, a Needs you list and a Systems rack of five rows,
all at similar weight. On a phone the first screen holds several equal-looking blocks, so nothing is first. The Systems
rack repeats readings that Workshop and the Needs you list already carry (A39). Rows read like system output
("Raspberry Pi: Pi 79 °C. Running hot at 79 °C.").

## Goals, non-goals, anti-goals

Goals: one thing is read first; a person scans Needs you before anything else; a healthy system costs one line, not a
row; every figure appears once on Home; wording is the owner's, not the system's.

Non-goals: a new typeface, palette or token (the kit is unchanged); the wall (`/wall`) and the desk layouts; the tab bar;
Local AI's Home; the data behind Home (no new endpoint).

Anti-goals: hiding a fault because its row folded away (a system that is not fine stays a Need); inventing a time or
figure to fill a lane the hub cannot date; motion beyond A8's single Now sweep.

## Decisions (recommended answers first)

**D1. The sentence is the page.** *Recommended:* `<h1 class="ui-say">` stays, set at the kit's largest step (`--ui-fs-7`),
the only large type on the page. It counts the asks ("Three things need you.", "All calm.", "The X2D stopped."). One
quieter line below it names the printer once (progress and finish time, in the readout face). The A37 plate leaves Home
with A39: the printer's faceplate, readings, camera and Pause are Workshop's. *Alternative:* keep the plate on Home and
drop the line (leaves the A39 repeat).

**D2. Needs you comes first, as plain rows.** *Recommended:* the kit's Needs-you list, first on narrow screens and beside
the day on wide ones (about 22 rem and the rest). Each ask is a lamp, a title, one reason in the source's own words
(A39 D3), and verb actions: one primary at most, others as links. No panel and no stripe; hairlines between rows.
Titles say what is wrong in a person's words ("The Pi is running hot", "E-028 can't start"). *Alternative:* keep A8's
tone-ordered list with its current wording.

**D3. Today is one ruler of what the hub can date.** *Recommended:* lanes only for records that carry a time: the
print (a bar from its start, solid to Now, dashed past it, running off the ruler's end when it finishes tomorrow) and
releases (one mark per deploy). Other lanes join when a record gives them real times (power dips, backups, the display's
offline spans). A Now line, hours to come hatched, and one line under the title that names a mark when pointed at,
focused or tapped. The Now sweep stays (skipped with reduced motion). *Alternative:* keep A8's five lanes and draw
undated ones as whole-day spans.

**D4. Healthy systems fold into one sentence.** *Recommended:* the Systems rack is replaced by one line ("Everything else
is fine: internet, ad blocking, backups, …") and an "All systems" disclosure listing each with its state in words. A
system that is not fine is a Need (D2) and is not repeated in the line. *Alternative:* keep the rack and drop only the
printer row (A39 D1 alone).

**D5. Where Today sits.** *Recommended:* beside Needs you on wide screens and directly after it on a phone (the prototype's
order), so on a phone it starts below the asks and not two screens down. A8 and DESIGN.md put the band on top as the hero;
the Home session's review reports that A34 puts it last, which I have not verified. This amendment makes the sentence the
hero (D1) and the band second, and supersedes both placements for Home. *Alternative:* keep the band on top and the sentence
above it (two heroes).

**D6. The Ask the Assistant block and weather.** *Recommended:* drop the block from Home's body, because the page head
already has the Ask button and the block leaves the left column half empty at 1440 px; draw weather once, as a clause in
the sentence's second line when it is notable (rain, a freeze) and in the "All systems" list otherwise, not at the bottom
and again in "other things are fine". *Alternative:* keep both where they are.

**D7. Wording of a lab ask.** *Recommended:* the reason shown on Home is the source's own (A39 D3), but E-028's reason is
print-lab's guard text passed through `hub/needs.py:123` (`n.get("why")`). Pi Hub already passes a separate `more` field.
The plain-language reason should be written in print-lab's `why`, with the guard's detail moved to `more`; that is a change
in the print-lab repo, ordered before this one. Until then Home shows the clipped `why` as it does now.

## Acceptance

- At 390 px the first screen shows the sentence, the printer line and the first ask, with no other block above them.
- The printer's readings appear once on Home (the line); no faceplate and no Pause.
- A system that is not fine appears in Needs you and is absent from the "everything else" line (a test builds both).
- No figure or time is drawn that the record does not carry; a lane without data is absent, not empty.
- Width sweep (320 to 2560 px, both themes), axe and the literals check pass; no new literal, no new token; sentence case,
  no all-caps labels, no eyebrows above headings.
- Home still reads correctly in the states: all calm, asks open, a source stale, a source down, printer stopped, printer
  idle, nothing dated yet today.

## Not measured

- The carry-over items from the Home review behind #384 that this does not decide: the "This week" row's lamp, the X2D lamp after a failed refresh, the "Isn't answering since" line not naming its source, a disclosure summary with a mark for a ruled row and an "ok on bar" contrast row (both kit gaps, appliance-ui), and `home-dashboard.js` at about 790 of 800 lines.
- Light theme and widths above a phone: the prototype was looked at at 390 px, dark and light not both.
- The wall, desk and iPad layouts and Local AI's Home.
- Whether the owner reads the ruler or ignores it: the band is kept on the owner's earlier "Today is the hero" decision.
- The prototype's lanes use two real records and one derived start time (from 15% and the time left); the stopped state is
  a mock.
