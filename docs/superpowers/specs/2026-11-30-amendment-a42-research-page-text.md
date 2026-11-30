# Amendment A42: research intake may fetch the page a feed entry links to, when the entry has too little text to read

Date: 2026-11-30 · Status: **proposed** (approved when the owner merges this PR; D1-D7 as recommended) · Amends: A31
(D3's "LocalAI fetches Atom and RSS feeds" and its "Not decided here" item "Page fetching beyond feeds, and with it
robots.txt handling") · Builds on: baseline 10 (a failed read is never shown as empty), A28 D5 (stored text is data),
A31 D3 (network rules), A32 D2 and D4 (budgets before any model call), A32 D5 (a later phase starts with an amendment)
· Spec: LocalAI `docs/superpowers/specs/2026-11-19-knowledge-loop-design.md`, section 11.3 (the reader).

Read on 30 Nov 2026: LocalAI at `fadebcb5` (appliance reports version 2.0.1864), pi-hub at `6375136`.

## Why

The reader has passed every stored document and kept nothing, so no part of the loop after intake has ever run on real
data. Observed on the appliance on 30 Nov 2026, read-only, through `/api/research/state`, `/sources` and `/documents`:

- 282 documents stored, reader cursor at 282, last tick `idle: nothing new to read`, **0 findings**.
- The reader does not read a document with under 200 characters of text (`app/research/reader-job.js:89`, LocalAI #612),
  because a quote has to come from the document word for word. Intake stores only what the feed entry carries
  (`app/research/feed.js:236`: `content` or `summary`, `content:encoded` or `description`).

| Source | Documents | With 200 characters or more | Longest |
|---|---|---|---|
| Python PEPs | 10 | 7 | 547 |
| Python Insider | 50 | 0 | 195 |
| CPython tags | 10 | 0 | 0 |
| ESP-IDF releases | 11 | 10 | 5,835 |
| Espressif Developer Portal (paused) | 199 listed of 200 | 93 | 572 |

Two of the four active sources can never produce a finding as stored, and outside ESP-IDF releases the longest document
is 572 characters. The fix-log checks for LocalAI #614 and #615 (promote, reject and outcome on a real finding) are
blocked on this. A31 left page fetching undecided; under A32 D5 it needs this amendment before any code.

Not measured here: how many of these sources' pages allow fetching under their robots.txt, and how much readable text
those pages hold. D7 makes that the first evidence.

## Decisions

**D1 One more kind of fetch: the entry's own link, on the source's own host.** After a feed is parsed, intake may fetch
the URL an entry links to. Nothing else: no link found inside a page is followed, no second page, no images, scripts or
styles. A31 D3's rules apply to this fetch unchanged (https on 443, the host must be the source's own, every resolved
address checked, the connection pinned, three redirects at most and each re-checked, 2 MiB and 20 s, no credentials or
cookies, the generic user agent). An entry whose link is on another host is not fetched and keeps its feed text.

**D2 Only when the feed text is too short to read, once per entry revision.** A page is fetched only for an entry whose
stored text is under the reader's floor (200 characters today; the one constant is shared, not copied). An entry that
already has enough text is never page-fetched. A page that was fetched for a revision is not fetched again for that
revision, whatever the result.

**D3 robots.txt is honoured, and a robots.txt that cannot be read means no.** Before the first page fetch to a host each
day, intake reads `https://<host>/robots.txt` under the same network rules and applies the rules for its user agent, then
for `*`. Disallowed means the page is not fetched. A robots.txt that fails, times out or cannot be parsed is its own
state, shown as such, and stops page fetches to that host until the next daily read; it is never treated as "allowed".
A 404 for robots.txt means allowed, as the convention says. `Crawl-delay`, where given, is respected up to the tick
interval; a longer one means one page per tick for that host.

**D4 Page fetches spend the caps that exist, plus one new one.** Each page fetch and each robots.txt read is a row in
`research_fetches` and counts against A31's daily fetch cap (200). New: at most 3 page fetches per source per tick, so a
source with many thin entries cannot starve the others. Pause and the `LOCALAI_RESEARCH` switch stop page fetches the same
way they stop feed fetches, before the next call. Five page failures in a row for one source count toward A31's
quarantine exactly as feed failures do.

**D5 Page text is stored as a revision of the same document, marked with where it came from.** The page's HTML is reduced
to plain text by a pure function with no I/O (script, style, navigation and markup removed; the same redaction and the
same 20,000-character limit as feed text). It is saved as a new revision of the entry's document with `text_from` set to
`page`; a feed-only document says `feed`. A new revision is a new document for the reader, so it is read on a later tick
with no reader change. If the page yields under 200 characters, nothing is saved and the entry keeps its feed text and is
recorded as `page_too_thin`. The Research page shows, per document, whether its text came from the feed or the page, and
per source, the last page-fetch result including "robots.txt could not be read" and "not allowed by robots.txt".

**D6 No change to who reads, with what, or what a finding may do.** Page text is untrusted data like feed text. It is
read only by the no-tools Tier 1 reader on this PC, under the budgets A32 D2 put in force, and a finding still needs a
quote that appears word for word in the stored text. A31 D4.3 as amended by A32 D3 is unchanged. Cloud reading stays
undecided.

**D7 Measure before building the rest, and no silent backfill.** The first LocalAI PR adds only the fetcher's HTML and
robots.txt support and the text extractor, with a dry-run command that, for the sources registered today, reports per
source how many thin entries are allowed by robots.txt and how long the extracted text is, storing nothing. If fewer than
half of the thin entries on the active sources would gain 200 characters, the owner decides whether to continue. The 282
documents already stored are not re-fetched by the scheduled job; a separate owner-pressed "Fetch pages for this source"
does that one source at a time, inside the same caps.

## What this approves

1. In LocalAI, in this order, each its own PR: (a) `fetcher.js` accepts `text/html` and `text/plain` for the two new
   fetch kinds only, the robots.txt reader, the HTML-to-text function and the dry run of D7; (b) the page step in
   `intake.js`, the `text_from` column and the fetch rows; (c) the Research page's source and document labels and the
   owner-pressed backfill of D7.
2. No new dependency: the extractor is written in the repo, next to `feed.js`'s tag stripping, with its own tests.

## Not decided here

- Following links inside a page, crawling, sitemaps, or any page the owner did not reach through a registered feed.
- Fetching a link on a host other than the source's own (for example a feed that links out to a publisher).
- JavaScript-rendered pages, PDFs and any non-HTML body.
- Cloud models for reading (A31's open item, unchanged).
- Lowering the reader's 200-character floor, or reading titles alone.

## Non-goals

Any Pi Hub change; a headless browser; a new service; changing the reader, the budgets, the findings inbox or Promote;
turning sources on or off for the owner.

## Evidence required

- D1: tests that a link on another host, a non-https link and a link resolving to a private, loopback or tailnet address
  are refused, and that no URL found inside a fetched page is ever requested.
- D2: a test that an entry with 200 characters or more is never page-fetched, and that a revision is page-fetched once.
- D3: tests for allowed, disallowed, robots.txt 404, robots.txt timeout and an unparsable robots.txt; the last two show
  as "could not be read" in the state route and stop page fetches for that host.
- D4: a test that page and robots.txt fetches count against the daily cap, that the per-source cap holds, and that Pause
  stops the next page fetch.
- D5: a test that page text arrives as a new revision with `text_from: page`, that script and style content never reach
  stored text, and that a thin page stores nothing.
- D7: the dry run's output for the registered sources, in the first PR's description.
- After (b) is live: on the appliance, one document whose text came from a page, the reader's tally for it, and, if a
  finding results, the checks owed for LocalAI #614 and #615.
