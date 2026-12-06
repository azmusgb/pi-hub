# Home platform: goal and evolution

Date: 2026-11-28 · Status: **read and confirmed by the owner on 28 Nov 2026**. A reading aid, not a decision.

This page says where the platform is going and how it got its current shape, in one place. It decides nothing. The
[baseline](superpowers/specs/2026-11-01-platform-product-architecture-design.md) and its merged amendments govern, and
where this page differs from them, they win. Start with the [current decision and amendment register](platform-amendments.md)
when provisions overlap. Change the direction with an amendment, then update this page.

It carries no build status, because status goes stale in a day. For that, read:

- System › Versions (the `release:<target>` records) for what is live;
- [operations.md](operations.md) for recorded acceptances;
- `docs/superpowers/plans/` for the plan of each step in flight.

[roadmap.md](archive/roadmap.md) is the 20 October plan for Pi Hub alone and its delivery history. It is kept as history.

## The goal

From baseline section 2: the platform is the house, run from one place by one person. It answers four questions, in
this order:

1. What is happening now?
2. What needs me?
3. What changed since I last looked?
4. What can I do about it?

Everything else is a way to act on one of those answers. Printing, documents, movies, the AI and the platform's own
engineering are reached from the same front door and use the same words.

What stays fixed while everything else moves:

- **One user.** The owner, on the Mac, the PC and the iPhone, plus the wall and the display. No roles or accounts are
  added (section 2).
- **Pi Hub is the front door, not the platform.** It owns the shell, the gate, records, Needs you and push, because the
  Pi is always on. Local AI owns AI work, print-lab owns experiment records, the display keeps its own printer link
  (section 2).
- **Each system owns its own facts.** A deploy target writes its release record; probes verify, they never rebuild
  the truth (D1, D7).
- **Unknown is its own state.** A stale or failed read is never shown as empty, idle or done (A7, A34 and A35
  anti-goals, A37).
- **A normal decision answer records, not executes.** A33 and A35 preserve that distinction. A43 specifies a separate
  scoped merge instruction, with its own owner approvals and activation gates. Printer, restart and host actions
  keep their own confirmations (A12, A30 D3).

## The evolution

Each stage answered the gap the one before left open. The stages overlap in time; the order is the order of the idea,
not of the work.

| Stage | The gap it answers | Where it is defined |
|---|---|---|
| 0. A hub for the house | Nothing showed the house in one place | [roadmap.md](archive/roadmap.md): show it, then fix it, then run it |
| 1. One front door | Four systems, each with its own truth, alerts and names | Baseline; migration steps 1 to 10; A1 to A5 |
| 2. One site | One front door, but two menus, two looks, two sign-ins | A6, A7, A10, A14, A22; steps 11 to 16 |
| 3. One product | The sites look like one, but a print is drawn five ways and actions report differently | A25; steps 17 to 21 |
| 4. The Assistant acts | The AI was a separate app that answered questions and went dark with the PC | A27, A28 to A32, A30, A34, A38 |
| 5. The owner decides | Engineering work lived in five places with no one view and no place to answer | A13, A33, A35 |
| 6. The page speaks | Pages listed conditions the owner could do nothing about, under static titles | A36, A37 |

Beside these runs the Workshop line, which grew by use and not by stage: a staged lab print started from Pi Hub (A12,
A12b), the lab page as the place to plan and approve (A16), Room view (A17, A18, A20, A23), Quick Print (A19, A26).

### 1. One front door

The baseline reconciled the approved designs of Pi Hub, Local AI, print-lab, the kit and the display into one product.
Pi Hub became the one sender of pushes (D2) and the one place release truth is read (D1, D7). An outage path that does
not depend on Pi Hub came first, because the later steps make Pi Hub the only sender (step 2). Off-site backup (C1, A5)
sits outside the sequence as its own resilience track.

### 2. One site

Pi Hub alone draws the menu, the page title, search and the phone tabs. One page list in the kit (`pages.json`) names
five areas: Home, Workshop, Household, Network, System. Every page follows one anatomy (A7), layouts flow from their
content and container instead of fixed widths (A10), and both apps take their values from the kit under a ratchet check
(step 13).

### 3. One product

A thing (a print, a system, a release, an experiment) has one address and one row and opens in place. Every action
reports the same way and offers the next step. One History page answers "what changed". It is built one real moment
at a time, starting with a print finishing (step 17). **Steps 18 to 21 are not approved to start**: they are
confirmed, changed or dropped after the owner's walk of step 17.

### 4. The Assistant acts

Chat is the Assistant's front door, and the Assistant is an operational agent: it proposes, Pi Hub executes and logs
(A30). Its memory holds only its own work, and house questions are answered from Pi Hub at ask time (A28, A29). Pi Hub
draws every Assistant page that is a list, a state or a plain form, so those pages open with labelled last-known data
while the PC sleeps; Local AI is the engine (A34). What stays framed reads as one page, with Pi Hub drawing its
navigation (A38).

### 5. The owner decides

Questions that need the owner are one list in Pi Hub, answered by a tap (A33). Mission Control extends that into a
ledger of initiatives, stages, gates, work, evidence and decisions that sessions, Local AI, print-lab, GitHub and Pi
Hub's own releases write to. Only Pi Hub's own sources and the owner can make work verified or accepted (A35).

### 6. The page speaks

Needs you lists only what the owner can act on; conditions are Heads up (A36). A page with a reading opens by saying
it in a sentence or two, with stale, unavailable, unknown and loading as their own cases (A37).

## The through-line

Read together, the stages move the owner's job in one direction: from **looking** (stage 0), to **operating** from
one place (1 to 3), to **deciding** while agents do the work and Pi Hub keeps the evidence (4 to 6). The four
questions do not change. What changes is who does the fourth one.

This paragraph is a reading of the amendments, written on 28 Nov 2026 and confirmed by the owner the same day ("Yes,
as written"). No amendment states it.

## What is already decided ahead

These are in merged amendments. Each has its own phases and its own completion criteria there.

- **A34, P1 to P6:** the contract and key, the adapter and last-known store, one owner for each of eight duplicates,
  the tier 1 pages area by area, chat through the Pi after measuring, then deleting Local AI's moved views.
- **A35, M2 to M6:** all decision kinds, the Plan and Work tabs with trusted verification, Local AI missions
  reporting to the ledger, Agent World drawn from the ledger with the City renderer retired, then a Learning page.
- **A38, steps 1 to 4:** an address for every Assistant page, framed mode in Local AI, one page in Pi Hub, the owner's
  check on three devices.
- **A37:** Printer is the pilot, with an owner go-or-stop gate before the restyle and Home.
- **Steps 8 and 9:** the display takes its household facts from Pi Hub; the old hostname and local CA stay for the
  display and OTA until a firmware release can use the real name (D4).
- **Steps 14 to 16:** the Assistant as content, linked apps absorbed one per PR, sign-in and the nightly check.

## What is open

Owner decisions that set the direction past what is merged. None is a gate for work already approved.

1. **Steps 18 to 21 (A25).** Confirm, change or drop them after the step 17 walk. A34 and A35 have since moved much of
   "things" and "History" toward the ledger; the steps may need rewriting more than confirming.
2. **Scoped merge authorization (A43).** A43 reopens A35 D11 and records the approved direction. Activation and the
   explicitly reserved owner choices still follow A43 §10; a merged spec or advisory claim does not activate enforcement.
3. **Where the platform lives.** Pi Hub's repository is the baseline's administrative home "until a `home-platform`
   repository exists" (section 13 leaves whether and when to the Report).
4. **The forge (D9).** Section 12 leaves GitHub or Forgejo to be decided separately, outside the sequence.
5. **After M6.** Nothing merged describes the platform beyond the Learning page. If the through-line above is right,
   the next question is how much the owner wants decided for them, and what evidence makes that safe.

## Keeping this page true

- Update it in the PR that merges an amendment which adds a stage, moves an item from "open" to "decided ahead", or
  changes one of the fixed points.
- Never add status here. If a line needs a date or a commit to be true, it belongs in operations.md or a plan.
