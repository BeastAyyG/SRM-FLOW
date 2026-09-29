# SHOW PLAN — the small, demo-ready build

The full plan (`docs/PLAN.md`, `docs/briefs/WORKER-2-REMAINING.md`) is a
**17–20 hour** job: three new subsystems, two new migrations, SQL text tests,
and a merge across two branches. None of it can be *shown* until a Supabase
project exists.

This is the cut-down version: **~3 hours**, zero credentials, every screen
populated, every button wired.

---

## The one rule

> A complaint is only closed when there is a photo proving the work.
> Whoever does the closing does not get to assert that it is closed.

That rule is the product. It was broken in the live repo
(`work-console.tsx` discarded the photo and closed the ticket anyway). In this
build it is enforced in the UI and in the store, and it is visible on screen.

---

## Scope — 6 items

| # | Item | Where | Result you can see |
|---|---|---|---|
| S1 | Seeded demo store | `lib/demo/{flags,seed,store,format}.ts` | 12 campus complaints, every status, ages relative to now |
| S2 | Command Deck | `app/officer/queue/page.tsx` + `app/officer/queue/queue-table.tsx` | Worst-first queue, stat cards, search, category + status filters, sort toggle |
| S3 | Real case page | `app/officer/reports/[id]/page.tsx` (was a hardcoded fake pothole) | Photo, location, severity, timeline, work console |
| S4 | Working buttons | `app/actions/demo.ts` | Claim · Post progress · Internal note · **Close with photo** · Reset |
| S5 | Demo controls | `components/demo/demo-bar.tsx` | One click to Citizen feed / Command Deck / Track / Reset |
| S6 | Citizen tracking | `app/track/**` | Enter `TRK-…`, see status + official updates, nothing else |

---

## What each button does

| Button | Effect |
|---|---|
| **Claim** (queue row) | `OPEN → IN_PROGRESS`, assigns the officer, posts a progress entry |
| **Open case** | → `/officer/reports/[id]` |
| **Progress** | Posts to the public timeline; flips `OPEN → IN_PROGRESS` |
| **Internal note** | Saved, marked *hidden from citizen*, excluded from `/track` |
| **Close case with photo** | **Disabled until a photo is attached.** Then `→ RESOLVED` + proof on the timeline |
| **Reset demo data** | Rebuilds the 12 seed cases |

---

## Security ideas that are *visible*, not just asserted

- `/track/[token]` shows **only** status, category, severity and location. No
  photo, no description, no coordinates, no reporter. Internal notes are
  filtered out. The page says so.
- The officer console labels internal notes *hidden from citizen*.
- Tracking codes are opaque (`TRK-8F2K-3QZ1`), not sequential.

---

## Deliberately cut from the full plan

- Lost & Found routes (`app/lost-found/**`) — 5 pages, largest remaining chunk
- SLA / follow-up calendar (Feature B)
- `0100`–`0105` SQL migrations and their text tests
- Gamification, WhatsApp, heatmaps, analytics
- Anything that needs a real Supabase project or a Gemini key

## Known limits — say these out loud in a demo

1. State lives in one Node process. Two browsers see the same data; a server
   restart resets it. It is a demo store, not a database.
2. Resolution photos are data URLs held in memory (compressed to 220 KB).
3. `/officer` and `/officer/nearby` redirect to the Command Deck in demo mode —
   both need a live database and would otherwise spin forever.
4. `npm run build` still needs real env values; demo mode covers `next dev`.

## Which path is live — one flag, both builds

`NEXT_PUBLIC_DEMO_MODE=1`, or no `NEXT_PUBLIC_SUPABASE_URL` at all, renders every
surface in this plan from the seeded store. Otherwise the same pages read Supabase
through the session layer, with the same components and the same design tokens —
the flag chooses the **data source**, not the interface. `lib/demo/flags.ts` is the
only definition of the flag, and `middleware.ts` reads that constant rather than
re-testing the environment, so a gate and a page can never disagree about which
mode a request is in.

What that means for the three surfaces above:

| Surface | Demo | Live |
|---|---|---|
| Command Deck | seeded queue, working Claim button | `getOfficerQueue()`, rows link to the case; no claim button until routing lands |
| Case page | seeded report and timeline | `getOfficerCase()` — report, evidence photo, coordinates, timeline with internal notes marked |
| `/track/[token]` | seeded `TRK-…` codes | `report_status_by_token()`, a 40-hex capability token; revoked and unknown are the same 404 |

No surface fakes the other: the demo banner is on every demo-rendered screen, the
follow-up calendar is not offered in demo mode because it can only report a failed
read, and the work console says in one line which store it just wrote to.

## Run it

```bash
cd D:/GDG/dhaal-features
npm run dev          # http://localhost:3000
```
Then: **Command Deck → open the Gas Leak case → Resolution → attach a photo →
close.** Open `/track` and paste `TRK-8F2K-3QZ1` to see it from the citizen side.
