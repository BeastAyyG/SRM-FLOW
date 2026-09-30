# SRM FLOW v2 — Parallel Work Briefs

Two workers, two git worktrees, one repo. This directory is the contract.

**Product context:** SRM AP (SRM University, Kattankulathur, Chennai). A **campus complaint
management system** with **one officer** who handles everything.

The flow the product must support end to end:

1. Anyone spots a problem on campus and photographs it.
2. The photo is described (Gemini, auto) and posted.
3. It lands in the officer's queue — "given to the people responsible".
4. The work gets done and **a final photo is posted as proof**.
5. Only then is it closed.

Two dashboards: the **officer's** (his queue) and the **system's** (`/analytics`).

Because there is one officer, there is no routing graph, no department table, and no push
notification infrastructure. Routing is a queue worked top-down by severity.

## Read this before writing any code

### Why the split is by file ownership, not by phase

An earlier draft split the work "by phase". That is not executable: every file the feature
phases need is already on the fixes list. Splitting by phase means seven files written by two
workers simultaneously — the exact collision the split exists to prevent. The seam that works
is **who owns each file**.

### Hard rules — both workers

| Rule | Reason |
|---|---|
| Feature migrations use **`0100`–`0199` only** | Disjoint from the fixes worker's `0001`–`0009`, so filenames can never collide and apply order is deterministic |
| Every migration idempotent, wrapped `begin; … commit;` | There is no migration runner. `supabase_schema.sql:1` says "Run this in your Supabase SQL Editor". Re-runnability is the only safety net |
| Every policy: `drop policy if exists` then `create policy` | Re-runnable |
| No `alter table` on `reports`, `users`, `comments`, `report_updates` | Those are the fixes worker's. Feature state lives in new tables keyed by `report_id` |
| Dynamic routes use `params: Promise<{…}>` + `await params` | Next 16 contract. Copy `app/report/[id]/page.tsx:7,11`. **Do not** copy `app/officer/reports/[id]/page.tsx:10` — that is the sync bug (fixes F3) |
| Pure core / thin IO shell | Nothing a unit test imports may transitively reach `lib/supabase.ts` (throws at import, `tests/setup.ts:1-12` has no env stubs) or `lib/supabase-server.ts` |
| No new npm dependencies | Everything needed is already installed |
| Officer paths **degrade, never crash**, when `public.users` is empty | `users` has zero rows today and cannot be relied on |

### Known baseline defects (do not "fix" these, do not assume they are fixed)

These are the fixes worker's scope. Documented here because they are load-bearing.

1. `tsc --noEmit` exits **0** across 326 files. The mixed `{error}` / `{success,data}` return
   shapes in `app/actions/officer.ts` are not a compile error. A clean non-zero result is a
   real regression.
2. **Nothing creates a `public.users` row.** No `insert into users`, no `handle_new_user`, no
   trigger. So `middleware.ts:67-75` finds no role and redirects to `/` — **no session can
   reach `/officer`** regardless of env vars. This is fixes F11.
3. `supabase_schema.sql` has `"Public can update upvotes" on reports for update using (true)`
   combined with `app/actions/update-report.ts` using the **anon** client. Anyone unauthenticated
   can set any report to `RESOLVED`. This is fixes F5.
4. `20240131_officer_schema.sql:62-64` publishes all `report_updates` including
   `type='note'` (internal officer notes) to the public. This is fixes F12.
5. `report_assignments` has **no UPDATE policy**, so `officer.ts:90-94` silently fails to
   complete an assignment. Return value is unchecked.
6. `lib/types.ts:12` uses `users.avatar_url`, defined in **no** SQL file.

## File ownership

Nothing below appears in both columns. This table is the whole coordination mechanism.

### Worker 1 — `fix/f1-f14` — the 14 fixes

Owns: every existing file touched by a fix, plus the shared library layer.

```
app/actions/comments.ts                     app/officer/reports/[id]/page.tsx
app/actions/update-report.ts                components/officer/work-console.tsx
app/actions/get-report.ts                   components/officer/report-actions.tsx
app/actions/get-updates.ts                  components/officer/officer-dashboard-client.tsx
app/actions/submit-report.ts               app/officer/nearby/page.tsx
app/actions/check-duplicate.ts              components/feed/new-report-modal.tsx
app/actions/analyze.ts                      components/feed/social-actions.tsx
app/actions/test-db.ts                      components/feed/report-card.tsx
app/dev/page.tsx                            components/ui/voice-input.tsx
app/test/page.tsx                           app/report/[id]/report-detail-client.tsx
app/actions/worker-1-upvote.ts (new)        lib/supabase/**            (new)
lib/action-result.ts             (new)      supabase/migrations/0001-0009
tests/helpers/supabase-mock.ts   (new)      supabase/migrations/20240131_officer_schema.sql
```

### Worker 2 — `feat/modules` — the three new subsystems

Owns: net-new files only. Touches **zero** Worker 1 files.

```
lib/campus.ts                                        app/lost-found/**
lib/lost-found/{match,gemini,types,db,strings}.ts     app/actions/lost-found/**
app/actions/{track-report,revoke-tracking-token,     components/lost-found/**
           schedule,queue}.ts                        app/officer/queue/**
app/track/**                                         components/officer/queue/**
app/officer/schedule/**                              components/track/**
components/schedule/**                               supabase/migrations/0100-0104
supabase/verify_modules.sql                          tests/features/**
```

### Contested — handoff patches only

Worker 2 does **not** edit these. Proposed diffs are in `HANDOFF-PATCHES.md`; Worker 1 applies
them. Seven files, 1–3 lines each, all appendable.

```
components/feed/new-report-modal.tsx   (x2 hunks)
app/actions/analyze.ts
app/client-home.tsx
components/officer/work-console.tsx
app/actions/officer.ts
app/officer/layout.tsx
```

## Acceptance gate

Both workers are measured the same way.

1. `npx tsc --noEmit --incremental false` — exit **0**. Baseline is 0, so non-zero is attributable.
2. `npx vitest run <their test files>` — green, with the named tests in their brief.
3. `npx eslint <their files>` — clean.
4. Self-check: no `alter table` on the four reserved tables; no new migration below `0100`.
5. Best-effort `next build` under placeholder env, to exercise Next's generated route-type
   check. Plain `tsc` does **not** check the `params` contract — this is the only thing that
   catches it. Best-effort: the repo has never had a green build.
6. A written handoff: files created, exports added, assumptions, and **what could not be
   verified**.

## Verification that needs no credentials

`scripts/check-env.js` checks presence of only three vars, so placeholders unblock `next build`.

Migrations are **unit-tested as text** — `fs.readFileSync` the `.sql` and assert on the DDL.
This verifies policies are *present and not leaking*; it cannot prove a policy is *correct*.
That limit is stated honestly rather than papered over.
