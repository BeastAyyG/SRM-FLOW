# WORKER-2 — Remaining work, goal by goal

**Read this first.** You are continuing work already in progress on a separate git worktree.
Do not start from scratch. Do not redo what is listed as DONE.

| | |
|---|---|
| **Repo** | `D:\GDG\Dhaalv2` (Next.js 16.1.6, React 19, Supabase) |
| **Your worktree** | `D:\GDG\dhaal-features` |
| **Your branch** | `feat/modules` (branched from `main` @ `56e7ce5`) |
| **`node_modules`** | already a junction to the main repo — do NOT run `npm install` |
| **Do not touch** | `D:\GDG\dhaal-fixes` (branch `fix/f1-f14`) — a different AI owns it |

## Gates — run these, they are the definition of done

```powershell
cd D:\GDG\dhaal-features
npx tsc --noEmit --incremental false    # baseline is EXIT=0. Any non-zero is your regression.
npx vitest run tests/features/          # currently 27 passed
npx eslint lib/lost-found app/actions/lost-found app/lost-found components/lost-found tests/features
```

`npm run build` is gated by `scripts/check-env.js` and needs
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`.
It has **never** been green in this repo, so do not treat a build failure as
your regression — but DO run it once with placeholder values purely to get
Next's generated route-type check, because that is the only thing that
validates a `params: Promise<...>` contract. Plain `tsc` does not check it.

## Hard rules (violating any of these is a fail, not a style note)

1. **Migrations `0100`–`0199` only.** Each one wrapped in `begin; … commit;`, fully
   idempotent, and **every** `create policy` preceded by `drop policy if exists`.
2. **Never `alter table` `reports`, `users`, `comments`, or `report_updates`.**
   These belong to the other AI's fixes branch. Add your own tables.
3. **`params` is a Promise on every dynamic route:**
   ```tsx
   export default async function Page({ params }: { params: Promise<{ token: string }> }) {
       const { token } = await params;
   ```
   Copy `app/report/[id]/page.tsx:7,11`. Do **not** copy
   `app/officer/reports/[id]/page.tsx:10`, which is the known bug.
4. **Pure core / thin IO shell.** Nothing imported by a unit test may transitively
   reach `lib/supabase.ts` — it *throws at module import* when env vars are
   absent, and `tests/setup.ts` has no env stubs. `lib/lost-found/db.ts` is the
   only place a Supabase client is constructed, precisely for this reason.
5. **No new npm dependencies.** Everything needed is already installed.
6. **Officer paths must degrade, not crash**, when `public.users` is empty. It
   *is* empty today — nothing anywhere creates a `users` row. That is the other
   AI's fix F11. Do not depend on it existing.

## Product context you need to make correct decisions

This is a **complaint management system for SRM AP** (SRM University,
Kattankulathur, Chennai — campus centre is `12.6916, 80.2094`). There is
**exactly one officer** who handles everything: no departments, no triage, no
routing. The flow is:

> photo + description posted → **given to the officer** → officer does the work →
> **final photo posted to close it** → two dashboards (officer's, and the system's)

The single most important idea in this whole codebase: **whoever does the closing
does not get to assert that it is closed.** The repo breaks this in three places
(`work-console.tsx` discards the resolution photo, `update-report.ts` lets an
anon-key caller set any report `RESOLVED`, and the lostlink source project lets
only the *finder* mark an item claimed, so the owner can never object). Every
claim/close flow you build must require confirmation from the other side.

---

# G0 — Finish the claim path in `0102` ⛔ BLOCKING

**The migration does not apply today.** This is the first thing to fix; nothing
else can be trusted until it does.

### G0.1 Wrong function signatures (hard error, migration aborts)

`lf_finder_confirm` and `lf_finder_reject` are declared `(text, uuid)`, but their
revoke/grant lines say `(text, text)`:

- `supabase/migrations/0102_lost_found.sql:648` — `revoke all on function public.lf_finder_confirm(text, text) from public;`
- `supabase/migrations/0102_lost_found.sql:649` — `revoke all on function public.lf_finder_reject(text, text) from public;`
- `supabase/migrations/0102_lost_found.sql:655` — `grant execute on function public.lf_finder_confirm(text, text) to authenticated;`
- `supabase/migrations/0102_lost_found.sql:656` — `grant execute on function public.lf_finder_reject(text, text) to authenticated;`

The declarations are at lines `492` and `550`. Postgres raises
`function ... does not exist` when a `revoke` names a signature that isn't
there, so the whole transaction rolls back. **Change all four to `(text, uuid)`.**

### G0.2 Add `lf_open_claim()` — `0102`, after `lf_raise_dispute`

`app/actions/lost-found/claim.ts` currently does check-then-insert: read the
item, confirm `status === 'open'`, then insert. That is a TOCTOU race — two
simultaneous claims both pass the check. Collapse it into one atomic
`security definer` function that enforces both invariants atomically:

- the caller must not own the item (`owner_id <> auth.uid()`) — otherwise
  someone can manufacture a handover on their own listing and close it to stop
  search from matching it
- the item must still be `open` — do the insert and the status flip inside the
  one function, never across two statements
- one live claim per item
- set `claimant_id = auth.uid()`

Same boilerplate as the existing functions: `security definer`,
`set search_path = public`, explicit `revoke all … from public`, then
`grant execute … to authenticated`.

### G0.3 Add `lf_finder_claims(item_token text)`

Returns the caller's own item's claims so the finder can act on them. Two
requirements that are easy to get wrong:

- authorise with `owner_id = auth.uid()`, not by token
- **never return `claim_token`** — it is the claimant's capability credential and
  the finder has no business holding it

### G0.4 Tidy `lf_confirm_receipt` / `lf_withdraw_claim`

They currently locate the claim via a `v_item_id` + `claim_token` pair. Switch to
the `lf_claims%rowtype` form the other functions use — one lookup instead of two,
and it cannot be spoofed by pairing a mismatched id and token.

---

# G1 — Rework `app/actions/lost-found/claim.ts`

The file is stale: it still does direct table access, which is now revoked.

- **Delete `withdrawClaim` (currently ~line 140).** `confirm.ts` owns it now and
  has the signature `withdrawClaim(itemToken, claimToken)`. Two exports with the
  same name is a silent bug.
- **`openClaim` needs four changes:**
  1. it calls `auth.getUser()` but does not require a user — a claim now needs a
     session, because `lf_open_claim` authorises against `auth.uid()`
  2. it selects `id, kind, status, owner_id` from `lf_items_public` — **`owner_id`
     is not in the view.** Do not add it to the view; that would leak identity
     into a public shape. Let `lf_open_claim` own the ownership check.
  3. the insert and the `status: "claim_pending"` update must go through
     `lf_open_claim`, not two separate statements
  4. return the `claimPath` **exactly once**, and never log it or email it — it is
     the only credential the owner has to confirm receipt
- `claim_token` stays 128-bit `randomBytes` from `crypto`, never derived from the
  item id and never a counter. That is the whole reason the URL is not walkable.

---

# G2 — Lost & Found routes and components

No `app/lost-found/**` or `components/lost-found/**` exists yet. **No UI has been
built yet** — this is the largest remaining chunk.

## G2.1 Routes

| Path | Purpose |
|---|---|
| `app/lost-found/page.tsx` | Browse. Kind toggle (lost / found / all), search, filter by item type + campus location. Reads `searchItems()`. |
| `app/lost-found/new/page.tsx` | Post a listing. Calls `createItem()`. |
| `app/lost-found/[token]/page.tsx` | Public item view. Token-addressed, so a listing URL is not guessable. Shows matches, the flag button, and the claim CTA. |
| `app/lost-found/claim/[token]/page.tsx` | The claimer's own view of their claim. Drives `getClaimProgress` + `ownerConfirmsReceipt` / `withdrawClaim` / `disputeClaim`. |
| `app/lost-found/claim/[token]/submitted/page.tsx` | The one-time page showing `claimPath`. Shown exactly once, never emailed. |

On `[token]` pages the finder also needs the in-claims list for their own item →
that is `lf_finder_claims` from G0.3, wrapped in an action.

## G2.2 Components (`components/lost-found/`)

- `item-card.tsx` — uses `composeItemTitle()` and `itemStatusLabel()` from
  `lib/lost-found/display.ts`. Do not invent new strings; that file is the
  single place Lost & Found wording lives, deliberately kept out of
  `lib/i18n/{en,hi}.json` because those are the other AI's files.
- `image-uploader.tsx` — up to `MAX_IMAGES` (3), reuse `compressImage` from
  `lib/image-utils.ts` as `new-report-modal.tsx:73` does. Do not reimplement.
- `match-list.tsx` — renders `ScoredMatch[]` via `confidenceLabel()` and
  `scoreReason()`. **The wording must never say "verified" or "match".** A
  confidence score is a suggestion for a human to judge, not proof.
- `claim-panel.tsx` — the two-sided state machine. Render exactly one primary
  action at a time and only when it is the current user's to take.
- `kind-toggle.tsx`, `status-badge.tsx`, `empty-state.tsx`

## G2.3 The claim UI must make the two-sided rule visible

The state machine is the point of the whole module. It must be legible in the UI:

```
open ──owner claims──> claim_pending ──finder confirms handover──> handed_over
                            │                                             │
                            ├──finder rejects──> open                        │
                            └──dispute──> disputed (terminal; officer's problem)
                                                                           │
                              claimed <──owner confirms receipt────────────┘
```

`claimed` must be **unreachable** from one side's confirmation alone. This is
enforced three times over: by the CHECK constraint in `0102`, by the RPCs, and
by the UI. A test must assert it.

---

# G3 — Officer queue (`app/officer/queue/**`)

The officer's working surface. **A new page** — deliberately not a resurrection of
`app/officer/officer-dashboard-client.tsx`, which is dead code (defined at :17,
imported by nothing) and is the other AI's file.

This is new code, not a rename. Write the table yourself using the shape of that
dead file as a reference, and use `GlassCard` from `components/ui/glass-card.tsx`
(its `cn` helper is at `@/lib/utils`).

Requirements:
- **Every open complaint, ordered by severity desc then age desc.** One officer
  means no routing, no triage, no roster — this is a queue worked top-down.
- Search + filter by campus category. Use `CAMPUS_CATEGORIES` from `lib/campus.ts`.
- **No geolocation gate.** This is the load-bearing difference from
  `app/officer/nearby/page.tsx`, which is entirely gated on
  `navigator.geolocation.getCurrentPosition` (:28-44) and renders a dead end on
  denial (:70-88). A 5 km radius from wherever the officer happens to be standing
  hides the rest of campus. Do not copy that page.
- Degrade to an empty state when `public.users` is empty (it is, today).
- Link to `/officer/reports/${id}` (singular). Note
  `app/officer/nearby/page.tsx:144` uses `/reports/${id}` — plural, a hard 404.

---

# G4 — Report tracking tokens (Feature A)

Nothing exists yet. A citizen gets a capability token instead of a complaint
number, so they can check status **without logging in**.

## G4.1 `supabase/migrations/0100_report_tracking_tokens.sql`

- `report_tokens(token text primary key, report_id uuid not null references reports(id) on delete cascade, created_at timestamptz default now(), last_seen_at timestamptz, revoked_at timestamptz)` + index on `report_id`
- Mint via an `after insert on reports` trigger **in this migration** — do not
  edit `app/actions/submit-report.ts`, it is the other AI's file. Flag this
  trade-off in your notes: the trigger mints a token for every report including
  seeded/demo rows.
- **The view is the security boundary.** `create view public.report_status_public`
  must expose **only** `r.id, r.status, r.category, r.severity, r.created_at` plus
  the non-`note` update timeline. It must **exclude** `image_url`, `description`,
  `lat`, `lng`, `user_id`, `officer_id`. A token holder must not be able to infer
  where the reporter lives from a status page.
- Readable by `anon` and `authenticated` — the capability lives in the token's
  128 bits of unpredictability, not in a session. **State that assumption in a
  comment in the migration** so it is not later mistaken for sloppy RLS.

## G4.2 Code

- `app/actions/track-report.ts` — `getReportStatusByToken(token)`. Reads the view,
  returns the narrow row + non-`note` updates, stamps `last_seen_at`.
- `app/actions/revoke-tracking-token.ts` — rotation; old row gets `revoked_at`.
- `app/track/[token]/page.tsx` (`force-dynamic`) + `app/track/[token]/status-timeline.tsx`
- `app/track/page.tsx` — token lookup entry point
- `components/track/report-link-card.tsx` — post-submit, copy-link, with an
  explicit warning: **"this link is your proof — anyone holding it can see this
  report's status"**

## G4.3 Tests (`tests/features/tracking.test.ts`)

- 500 minted tokens: zero collisions, correct length and alphabet
- a `report_id` uuid must be **rejected** at the lookup path (enumeration guard)
- a revoked token is not found
- **`type='note'` rows must never appear** in the public payload — this is a live
  leak in the repo today: `20240131_officer_schema.sql:62-64` is
  `for select using (true)` on `report_updates`, `app/actions/get-updates.ts:29-36`
  applies no `type` filter, and `components/officer/work-console.tsx:70-79` lets
  an officer file `type='note'`
- a column-leak assertion: `image_url`, `lat`, `lng`, `user_id` absent from the
  view's output shape

---

# G5 — SLA / follow-up calendar (Feature B)

In-app only. No Google Calendar, no external service, no new credential.

## G5.1 `supabase/migrations/0101_report_sla.sql`

- `report_sla(report_id uuid primary key references reports(id) on delete cascade, due_at timestamptz not null, follow_up_at timestamptz, escalation_level int not null default 0, resolved_at timestamptz, sla_state text not null default 'on_track' check (sla_state in ('on_track','due_soon','overdue','met','breached')))`
- An `after insert on reports` trigger computes `due_at` from `severity` using
  **named constants, not inline magic numbers**: severity ≥ 9 → 24 h, 7–8 → 72 h,
  else 7 d. Same trigger seeds `follow_up_at`.
- **Escalation is a function the officer route calls, not a background job.** This
  app has no cron and inventing a scheduler for this is out of scope. `sla_state`
  is derived on read; only `resolved_at` is stored. Say this limitation out loud in
  your notes — overdue work is surfaced when the officer opens the schedule, not
  pushed to them.

## G5.2 Code

- `app/actions/schedule.ts` — `getScheduleWindow(from, to)`, `getOverdueQueue()`,
  `getMySchedule()` (officer-scoped via `report_assignments`)
- `app/officer/schedule/page.tsx` + `app/officer/schedule/schedule-calendar.tsx`
  — month/week grid of `due_at` / `follow_up_at`, plus an overdue queue list
- `components/schedule/{agenda-list,sla-badge,date-cell}.tsx`

Its own directory, so it cannot collide with the other AI's
`app/officer/reports/**`.

## G5.3 Tests (`tests/features/sla.test.ts`)

- table-driven `due_at` per severity bucket **including the ≥ 9 boundary**
- `sla_state` derivation for on-track / due-soon / overdue / met
- a report with **no** `report_sla` row renders without crashing

---

# G6 — Tests for the SQL itself

Migrations are unit-tested **as text** via `fs.readFileSync`. This repo has no
migration runner (there is no `supabase` dep, no `config.toml`;
`supabase_schema.sql:1` literally says "Run this in your Supabase SQL Editor"),
so this is the only way to get a real gate without credentials. It cannot prove a
policy is *correct* — only that it is *present and not leaking*. Say so in your
notes.

New file `tests/features/migrations.test.ts` asserting:
- `0100`: the view select list contains no `image_url` / `description` / `lat` /
  `lng` / `user_id` / `officer_id`, and its timeline subquery contains
  `type <> 'note'`
- `0102`: the `lf_claims` CHECK constraint exists; the three tautological policies
  are **gone**; `revoke select on lf_items` is present; no
  `create policy` on `lf_claims`
- `0103`: every policy is scoped to the `lf-items/` prefix
- **no file in `01xx` contains `alter table reports`, `alter table users`,
  `alter table comments`, or `alter table report_updates`**
- no migration numbered below `0100`

Also write `supabase/verify_lost_found.sql` — read-only assertions a human can
paste into the Supabase SQL editor once credentials exist (view exists, note rows
hidden, token column not null, trigger present). This is the substitute for a
migration runner.

---

# G7 — Final gates and commit

1. `npx tsc --noEmit --incremental false` → exit 0
2. `npx vitest run` → all green
3. `npx eslint` on your files → clean
4. `git status --short` must show **only untracked new files**. If any existing
   file shows as modified (` M`), you have touched the other AI's scope — find
   which line and move it into a handoff patch instead.
5. Commit to `feat/modules`.
6. Write the handoff section.

## The handoff section must state

- every file created
- every export added, with signatures
- every assumption made
- **explicitly what could not be verified** — no live Supabase means no end-to-end
  claim, no real token mint, no real upload. Say it plainly.

---

# Handoff patches — write, do not apply

These are files owned by the fixes branch. Do **not** edit them. Write each as a
before/after diff in `docs/briefs/HANDOFF-PATCHES.md` (which already exists on
`main` with 7 patches; append these). All are 1–3 line appends.

| Target (theirs) | Patch |
|---|---|
| `app/officer/layout.tsx:30-33` | add a nav item to `/officer/queue` |
| `app/officer/nearby/page.tsx` | redirect to `/officer/queue`, or mark deprecated |
| `app/client-home.tsx:50` | `defaultCenter` → `CAMPUS_CENTER` (currently Bengaluru `[12.9716, 77.5946]`) |
| `components/feed/new-report-modal.tsx:127` | `CATEGORIES` → `CAMPUS_CATEGORIES` (currently a city-emergency set) |
| `components/feed/new-report-modal.tsx:339` | silent Delhi fallback `{28.6139, 77.2090}` → surface an error instead of filing a report in the wrong city |
| `app/actions/analyze.ts:47-81` | the Gemini prompt classifies earthquakes and stampedes; make it campus-shaped, preserving the exact JSON contract |
| `components/officer/work-console.tsx:22-26` | the resolution photo is collected and **discarded** — this is the single most important fix in the whole project, because "work done, photo posted" *is* the product |

## Known baseline defects — do not fix, do not assume fixed

These were verified present. If you depend on one, work around it.

1. `npx tsc --noEmit` exits **0** across the repo. The mixed `{error}` /
   `{success,data}` return shapes in `app/actions/officer.ts` do not produce
   compile errors. Anyone claiming the build is blocked on types is wrong.
2. **Nothing creates a `public.users` row.** grep for
   `insert into users|handle_new_user|create trigger|auth.users` across all
   `.sql`/`.ts`/`.tsx` → zero hits. So `middleware.ts:67-71` finds no role,
   `:75` redirects to `/`, and **no session can reach `/officer` today.**
   That is the other AI's F11. My Lost & Found schema deliberately references
   **`auth.users(id)`, not `public.users(id)`**, to stay independent of it.
3. Officer internal notes are published to the public report page today —
   `20240131_officer_schema.sql:62-64` is `for select using (true)`,
   `get-updates.ts:29-36` filters nothing, `work-console.tsx:70-79` writes
   `type='note'`. Feature A's view is the fix for the tracking path.
4. `lib/supabase-server.ts` returns **non-null**, so every `if (!supabase)`
   branch in the repo is dead — including `submit-report.ts:40-43`, which returns
   `{success:true, message:"Report processed (Mock)"}` from a dead branch.
5. `users.avatar_url` is used (`lib/types.ts:12`, `get-updates.ts:33`) but is
   defined in **no** SQL file.
6. **Server actions bypass middleware entirely** — Next dispatches by action id,
   not path, and `middleware.ts` never inspects method or `Next-Action`. Every
   action you write must self-authorise. This is why `lib/lost-found/db.ts` is
   the only place a client is built and why the claim path went to
   `security definer` functions.
7. `report_assignments` has **no UPDATE policy**, although `officer.ts:90-94`
   attempts an update — so a closed ticket stays in the officer's ACTIVE list
   forever, and the return value is unchecked so nobody notices.
8. `app/officer/reports/[id]/page.tsx` renders a **hardcoded fake report**
   (`user_id: "u-123"`, Delhi coordinates) and reads `params` synchronously.
9. `dhaal.vercel.app` is **not this app** (HTTP 200, `Content-Length: 1`, body
   `c`). It is the only URL referenced anywhere in the repo. There is nothing to
   compare against, so no parity check is possible.

## The mistake I made, so you do not repeat it

I wrote three RLS policies on `lf_claims` reading
`auth.uid() is not null or claim_token is not null`. `claim_token` is
`text not null`, so that expression is **true for every row, always**. RLS
evaluates the *row*, not the *request*, and cannot see a query parameter — so all
three policies were `using (true)`. Anonymous users could read every claim on the
platform including every `claim_token` and `proof_answer`, and could write
`finder_confirmed_at` + `owner_confirmed_at` and reach `status='approved'` in one
REST call.

**The lesson, in general terms: a bearer token cannot be enforced by an RLS
predicate.** If the credential is a value in a query parameter, RLS cannot see it,
and any predicate referencing that column is a tautology. Either compare against
a real principal (`auth.uid()`), or move the operation into a `security definer`
function that takes the token as an argument and checks it properly. Also remember
`execute` defaults to `PUBLIC` — a definer function is public in name only until
you `revoke all … from public` and re-`grant` it to the one role that needs it.
