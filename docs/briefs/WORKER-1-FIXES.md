# Worker 1 — The 14 Fixes

Branch: `fix/f1-f14` · Worktree: `../dhaal-fixes` · Base: `a054abf`

You own every pre-existing file listed in `README.md` under Worker 1. You do **not** create
feature code. Worker 2 is building three new subsystems in a separate worktree and will not
touch your files.

## Order matters — do these two first

### F11 — `public.users` is never populated. Nothing reaches `/officer`.

**This is the root blocker. No session can reach `/officer` today, independent of env vars.**

Verified: grep for `insert into users|handle_new_user|create trigger|auth.users` across every
`.sql`/`.ts`/`.tsx` returns **zero hits**. Nothing in the application creates a row.

Chain: `middleware.ts:67-71` runs `users.select('role').single()` → zero rows → `:75`
`if (error || !isOfficial)` → redirect `/`. Every officer path is unreachable.

Worse, the break is at the FK level too: `report_assignments.officer_id` and
`report_updates.officer_id` both reference `users(id)`, so the entire assignment and update
chain fails independently of RLS.

Also: `app/dev/page.tsx:31-34` updates zero rows and still prints "Success! You are now an
Official."

**Do:** a `security definer` trigger on `auth.users` `after insert` creating a `public.users`
row (`id = new.id`, `role = 'citizen'`), in your `0001`–`0009` block. `set search_path` on the
function. `drop trigger if exists` first.

### F5 — Anyone can close any complaint, unauthenticated

`app/actions/update-report.ts:16` builds its client from `lib/supabase-server.ts`, which is the
**anon key**, and does a bare `.update({status}).eq('id', reportId)` with **no authorisation
check at all**.

Combined with `supabase_schema.sql`'s policy:

```sql
create policy "Public can update upvotes" on reports for update using (true);
```

any unauthenticated caller can set any report to `RESOLVED` or `priority = 'URGENT'`.

> **Do not scope your sweep to `app/actions/officer.ts`.** `update-report.ts` is a different
> file with a different client and no role check. `get-report.ts` and `get-updates.ts` are
> separate again. Audit every file in `app/actions/` individually.

**Do:** switch to the session client, require `official`/`admin`, and replace the
`using (true)` update policy with role-scoped ones. The `reports` select policy is also
`using (true)`, which makes `lat`, `lng` and `user_id` world-readable through
`get-report.ts:10-12` (`.select('*')`). Tighten or move those behind a view.

## Then, in this order

### F4 — The resolution photo is discarded. The product's core promise is fake.

`components/officer/work-console.tsx:22-26`:

```js
let imageUrl = undefined;
if (file) {
    // imageUrl = await uploadFile(file);
}
```

The officer selects a photo, the file sits in component state, and `postUpdate` is called with
`imageUrl: undefined` every time. The ticket still closes.

This is the single most important fix in the list. "Work done → final photo → closed" is the
entire product, and right now the photo is discarded and the ticket closes anyway.

**Do:** implement the upload reusing the working pattern at `app/actions/submit-report.ts:63-81`
(same `report-images` bucket, `upsert: false`, then `getPublicUrl`). Then **make a photo
required before `type='resolution'`** — see the handoff patch in `HANDOFF-PATCHES.md` item 5;
if you prefer to implement it directly, that is your file and you may.

Verify: post a resolution with and without a photo. Without one must be rejected, and
`reports.status` must remain `IN_PROGRESS`.

### F3 — The officer report page renders a hardcoded fake report

`app/officer/reports/[id]/page.tsx`:
- `:10` `params: { id: string }` read synchronously at `:21` and `:24` — **the Next 16 bug.**
  The contract is `params: Promise<{id: string}>` + `await params`. Copy
  `app/report/[id]/page.tsx:7,11`. Plain `tsc` does not catch this; only `next build`'s
  generated route-type check does.
- `:25` `user_id: "u-123"`, `:29-30` hardcoded `lat: 28.6139, lng: 77.2090` — a literal object,
  not a query.

**Do:** a real fetch of the report and its updates.

### F6 — Dead code

`app/officer/officer-dashboard-client.tsx` (174 lines) is imported by nothing. **Delete it.**
Worker 2 is building a replacement at `app/officer/queue/**`; do not build a queue, you will
collide.

### F7 — The officer's only route to a complaint is a 404

`app/officer/nearby/page.tsx:144` links to `/reports/${report.id}` — **plural**. Every other
link in the app uses singular `/report/${id}` (`report-card.tsx:66`, `social-actions.tsx:74`,
`emergency-alert-banner.tsx:79`). Hard 404.

Separately, the whole page is gated on `navigator.geolocation.getCurrentPosition` (`:28-44`).
On denial it renders a dead-end panel with only a retry button (`:70-88`); the comment at `:38`
says `// Could load default location or empty state` and it was never implemented.

Fix the path. The geolocation gate: Worker 2 is replacing this surface entirely, so a correct
fallback is enough — do not redesign it.

### F8 — AI overwrites the user, and the fallback is in the wrong city

`components/feed/new-report-modal.tsx:339`:
```js
const finalLocation = location || { lat: 28.6139, lng: 77.2090 }; // Default to New Delhi if GPS blocked
```
Silently. A user who denies GPS gets a complaint pinned to Delhi. `app/client-home.tsx:50` has
`[12.9716, 77.5946]` — Bengaluru. `officer/reports/[id]/page.tsx:29-30` — Delhi again. The app
is for **SRM AP, Kattankulathur, Chennai (≈12.69, 80.22)**.

Also `:127` `CATEGORIES` is a city-civic/emergency set (`Fire / Explosion`, `Gas Leak`,
`Violence`) and `app/actions/analyze.ts:50-81` prompts Gemini with earthquake/stampede/terror
tiers. Real campus complaints — broken fan, hostel water, mess food, Wi-Fi, projector, lift,
parking — fall through to `"Other"`.

**Do:** surface the fallback instead of applying it silently. The coordinate and category
replacements are **handoff patches** (items 1–4 in `HANDOFF-PATCHES.md`) because they consume
`lib/campus.ts`, which Worker 2 owns. They are one line each.

### F1 — Comments
`app/actions/comments.ts` and `app/report/[id]/report-detail-client.tsx`. Note
`:113-114` inserts with a hardcoded `user_id: "anonymous"`.

### F2 — Upvotes + story card
`reports.upvotes` exists. Its update policy is `using (true)` — see F5, fix the policy there
and the upvotes action here.

### F9 — Hindi voice misrouting
`components/ui/voice-input.tsx`.

### F10 — Dead mock-success path
`app/actions/submit-report.ts:40-43` returns `{success:true, message:"Report processed (Mock)"}`
from inside `if (!supabase)`. That branch is **unreachable** — `lib/supabase-server.ts`
`createClient()` returns non-null unconditionally. Delete the branch. Do not leave a mock path
that cannot be reached.

### F12 — Officer internal notes are published to the public report page
`20240131_officer_schema.sql:62-64`:
```sql
create policy "Public can read report updates" on report_updates for select using (true);
```
`app/actions/get-updates.ts:29-36` applies **no** `type` filter, and
`components/officer/work-console.tsx:70-79` lets an officer file `type='note'`. Internal notes
are therefore visible to every visitor.

**Do:** restrict select to non-`note` rows, or gate the whole table behind official role and
serve the public timeline from a view. Add a test asserting a `note` row is absent from the
public payload.

### F13 — The duplicate-image fraud alert can never fire
Two different hash functions run over the same input:
- `app/actions/check-duplicate.ts:20-33`
- `app/actions/submit-report.ts:7-20`

Size radix, sample length, step, and `padStart` all differ, so the hashes never match and
duplicate detection is dead. Extract one function and use it in both.

### F14 — `test-db` and `/test` are exposed
`app/actions/test-db.ts` and `app/test/page.tsx` are reachable. Remove or gate both.

## Also in your scope

- **Canonical Supabase layer** at `lib/supabase/*` — replacing the ad-hoc clients currently
  duplicated across `lib/supabase-server.ts`, `middleware.ts`, `app/actions/officer.ts:8-21` and
  `app/actions/get-updates.ts:7-20`. Export a server client, an anon read client, and
  `requireUser()` / `requireOfficer()` guards.
- **`lib/action-result.ts`** — one discriminated result type. The current files return a mix of
  `{error}`, `{success, data}` and `{success, message}` and nothing enforces it.
- **`tests/helpers/supabase-mock.ts`** — Worker 2 will not create this and will not touch
  `tests/setup.ts`. It is yours; they consume it if they want to.

> **Server actions bypass middleware entirely.** Next dispatches by action id, not by path, and
> `middleware.ts` never inspects method or the `Next-Action` header. Every action must
> self-authorise. Do not assume the middleware already checked.

## Known schema gaps to close in your `0001`–`0009`

- `users.avatar_url` is used by `lib/types.ts:12` and `get-updates.ts:33` but **defined in no
  SQL file**.
- `report_assignments` has no UPDATE policy, so `officer.ts:90-94` silently fails.
- `users` has no `role` column in `supabase_schema.sql` — it arrives via the 20240131 migration.
  Confirm the ordering works from a clean database.
- No `location` column on `reports`, but `officer-dashboard-client.tsx` renders
  `report.location`. (You are deleting that file — just do not reintroduce the column use.)

## Gate

1. `npx tsc --noEmit --incremental false` → exit 0. Baseline is 0.
2. `npx vitest run` → green. Cover at minimum: F11 trigger creates a row; F5 an anonymous
   status write is rejected; F4 resolution without a photo is rejected; F12 a `note` row is
   absent from the public payload; F13 both call sites produce identical hashes.
3. `npx eslint <files>` clean.
4. `next build` under placeholder env, to catch the `params` contract that `tsc` misses.
5. Write the handoff: what changed, what you could not verify, and anything Worker 2 must
   adapt to.

## Out of scope — Worker 2 owns these

`lib/campus.ts` · everything under `app/lost-found/`, `app/officer/queue/`, `app/track/`,
`app/officer/schedule/`, `components/{lost-found,track,schedule}/`, `lib/lost-found/` ·
`app/actions/{lost-found,track-report,revoke-tracking-token,schedule,queue}.ts` ·
migrations `0100`–`0104` · `supabase/verify_modules.sql` · `tests/features/**`

Do not create any of these. Do not create a migration numbered below `0100`.
