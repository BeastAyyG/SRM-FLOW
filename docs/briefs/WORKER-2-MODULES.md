# Worker 2 — The Three New Subsystems

Branch: `feat/modules` · Worktree: `../dhaal-features` · Base: `a054abf`

You own **net-new files only**. Every pre-existing file belongs to Worker 1. Where you need a
change in one of their files, it is a handoff patch in `HANDOFF-PATCHES.md` — documented, not
applied.

Feature migrations use **`0100`–`0199`**. Worker 1 uses `0001`–`0009`. Disjoint, so the two
workers can never produce the same filename.

---

## 1. `lib/campus.ts` — the foundation

The single source of truth the rest of the work depends on.

- `CAMPUS_CENTER: [number, number] = [12.6916, 80.2094]` — SRM AP, Kattankulathur, Chennai.
  Replaces three hardcoded centres: Bengaluru at `client-home.tsx:50`, Delhi at
  `new-report-modal.tsx:339`, Delhi at `officer/reports/[id]/page.tsx:29-30`.
- `CAMPUS_CATEGORIES` — the real taxonomy. The current set is city-civic
  (`Fire / Explosion`, `Gas Leak`, `Violence`); campus complaints are hostel water, mess food,
  Wi-Fi, projector, lift, parking, broken fan, library, medical, sports ground.
- `CAMPUS_LOCATIONS` — named places on campus, so `lf_items.location` can be filtered.

Export as data, not as a component. Worker 1's patches 1–4 import it.

## 2. Lost & Found — a port, not a merge

Source: `github.com/maxyt2958-web/lostlink` — **Python/Flask + SQLite**, one commit, six seconds
old. It cannot be merged into a Next.js app. **Port the design; do not import the code.**

What is worth porting:

- **3-tier AI matching.** An `item_type` pre-filter runs *before any Gemini call*, then
  description similarity (≥0.40) → weighted metadata (≥0.35) → image similarity (≥0.55), each
  tier early-`continue`ing so the expensive vision tier only sees survivors. Final confidence
  `= desc*0.3 + meta*0.3 + img*0.4`.
- **Multi-image child table** rather than a single `photo_url`.
- **Discrete `item_type` / `color` / `brand` / `location` columns.** "Black iPhone, blue
  bottle" is the actual campus case.
- **`description` (human) separate from `ai_description` (Gemini).**
- **A `Flag` table, auto-flagging at 3 reports** — cheaper anti-abuse than private Q&A.
- **A private message inbox** so contact details are never published.

Matching is **semantic, not spatial** — that drops the PostGIS / bounding-box work entirely.
No PostGIS in this project.

### Two defects to fix rather than copy

**Empty-field scoring.** lostlink awards partial credit when *both* sides of a metadata key are
blank, so two items that both lack a colour get *bonus* points for lacking one.
→ **A key with either side blank drops out of the weighted mean entirely.**

**The claim is unverified.** Only the *finder* can mark an item claimed; the person who lost it
cannot agree or object, and the finder can declare it returned regardless. This is the same bug
shape as the discarded resolution photo and the anonymous `RESOLVED` write — *whoever closes it
gets to assert it closed.*

→ **Two-sided claim:**
```
open → claim_pending  (the owner claims)
     → handed_over    (the finder confirms physical handover)
     → claimed        (the owner confirms receipt)
     → disputed       (the owner rejects)
```
**`claimed` is unreachable on one side's confirmation alone. That is the test.**

Also: lostlink's `/item/<int:item_id>` is a sequential integer and trivially walkable. Ours is
**token-addressed** via the tracking-token primitive, so a listing URL is not guessable either.

Contact is **optional** here. lostlink makes it `nullable=False` and rejects the form without
it, which suppresses adoption and creates a spam surface. Escalation goes to the officer.

Identity is **Supabase Auth**, not Firebase — `users.id` is a `uuid` referenced by
`report_assignments.officer_id`, `report_updates.officer_id` and every RLS policy. A Firebase
uid is not a Postgres uuid; it would need a mapping table in front of every identity read.
Login required to post or claim.

### Files

```
supabase/migrations/0102_lost_found.sql
supabase/migrations/0103_lost_found_storage.sql
supabase/migrations/0104_lost_found_matching.sql

lib/lost-found/match.ts      PURE — 3-tier cascade, no IO. Unit-testable with no Supabase.
lib/lost-found/gemini.ts     the three Gemini calls, reusing @google/generative-ai
lib/lost-found/types.ts
lib/lost-found/db.ts         thin IO shell
lib/lost-found/strings.ts    feature-local copy of UI strings — avoids lib/i18n/{en,hi}.json

app/actions/lost-found/{create,search,claim,confirm,flag,message}.ts
app/lost-found/**            browse, new, item/[token], inbox
components/lost-found/**
```

`match.ts` must be pure. Nothing a unit test imports may transitively reach `lib/supabase.ts`
(it throws at module import) or `lib/supabase-server.ts` — `tests/setup.ts:1-12` has no env
stubs, so any test touching that graph dies on import.

Storage: own `lf-items/` prefix in the existing `report-images` bucket, with its own
insert/select policies in `0103`. No bucket creation, no new dependency.

Attribution: the lostlink README instructs cloning from `sushruta08/lostlink` — a different
owner. Owe an attribution line.

## 3. The officer's queue

`app/officer/queue/**` — a **new page**, not a resurrection of
`officer-dashboard-client.tsx` (Worker 1 deletes that as dead code, F6).

- All open complaints ordered by **severity, then age**.
- Searchable, filterable by campus category.
- **No geolocation gate.** `/officer/nearby` hides the rest of campus inside 5 km of wherever
  the officer is standing, and shows a dead-end permission prompt on denial.
- **Degrades to an empty state when `users` is empty** — it has no rows today and cannot be
  relied on. Never crash on it.

## 4. Tracking tokens

A **capability token** standing in for a complaint number, so a citizen can check status without
logging in.

- `0100_report_tracking_tokens.sql`. Token is 128 bits of `crypto.getRandomValues` rendered
  base32 — never derived from `report_id`, never sequential, so `GET /track/<token>` cannot be
  enumerated. The token **is** the credential.
- Minted by an `after insert on reports` trigger, which avoids editing
  `submit-report.ts` (Worker 1's F10/F13). Trade-off: it mints for every report, including
  seeded rows.
- `report_status_public` view exposing **only** `id, status, category, severity, created_at` and
  the non-`note` update timeline. It deliberately excludes `image_url`, `description`, `lat`,
  `lng`, `user_id`, `officer_id` — a token holder must not infer the reporter's location from a
  status page. **The view is the security boundary.**
- `app/track/{page.tsx,[token]/page.tsx}`, `app/actions/{track-report,revoke-tracking-token}.ts`,
  `components/track/*`.

Dynamic routes take `params: Promise<{token: string}>` and `await params`. Copy
`app/report/[id]/page.tsx:7,11` — do not copy the sync bug at
`officer/reports/[id]/page.tsx:10`.

## 5. SLA calendar

In-app only. No Google Calendar, no new credential.

- `0101_report_sla.sql`. `due_at` from severity: ≥9 → 24 h, 7–8 → 72 h, else 7 d. Named
  constants, not magic numbers inline in SQL.
- Escalation is a function the officer route calls, **not** a background job — this app has no
  cron and inventing a scheduler for a demo is out of scope. `sla_state` is derived on read;
  only `resolved_at` is stored. Honest limitation: overdue work is surfaced when the officer
  opens the schedule, not pushed to them.
- `app/officer/schedule/**`, `app/actions/schedule.ts`, `components/schedule/*`.

## 6. Verification — all of it credential-free

- `npx tsc --noEmit --incremental false` → exit **0**. Baseline is 0, so non-zero is mine.
- `npx vitest run tests/features/` — named tests:
  - matching — tier gating, weighting, the empty-field regression, a pair inside box/window
    returned and one outside excluded
  - claim — `claimed` unreachable without `approved`; contact never in a public payload
  - tokens — 500 minted, zero collisions, alphabet and length asserted; a `report_id` uuid
    rejected at the lookup; revoked → not found; `type='note'` absent from the public payload;
    `image_url`/`lat`/`lng`/`user_id` absent from the view's output shape
  - sla — `due_at` per severity bucket including the ≥9 boundary; `sla_state` derivation;
    a report with no `report_sla` row renders without crashing
- **Migrations unit-tested as text** — `fs.readFileSync` the `.sql` and assert on the DDL.
  This proves policies are *present and not leaking*; it cannot prove a policy is *correct*.
  That limit is stated, not hidden.
- `supabase/verify_modules.sql` — read-only assertions to run in the SQL Editor by hand.
- `npx eslint` on every file touched.
- `next build` under placeholder env, best-effort, for the route-type check `tsc` cannot do.

## Cannot be verified here — say so, do not claim it

Token minting via the trigger, `/track/<token>` loading live data, `lf-items/` upload, and the
claim/handover flow all need real Supabase credentials. The claim path additionally needs
Worker 1's **F11** applied first, because it reads `users`, which has zero rows today.

## Out of scope — Worker 1 owns these

Every pre-existing file. The 7 handoff patches. Migrations `0001`–`0009`. `lib/supabase/*` and
`lib/action-result.ts`. `tests/helpers/supabase-mock.ts` and `tests/setup.ts`.
