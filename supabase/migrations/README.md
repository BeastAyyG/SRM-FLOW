# Applying the fixes migrations (0001–0011)

There is no migration runner in this repo: there is no `supabase` dependency, no
`config.toml`, and `supabase_schema.sql:1` says "Run this in your Supabase SQL Editor".
These files are pasted by hand, in ascending numeric order, one transaction at a time.

Every file is idempotent — re-run a half-applied one safely. Each is wrapped in
`begin; … commit;`, so it either applies fully or rolls back fully, which gives "where did
I stop?" a definite answer. Every `create policy` is preceded by `drop policy if exists`,
because the originals used bare `create policy` and could not be re-run at all.

| File | What it does | Fix |
|---|---|---|
| `0001_baseline_core.sql` | `reports`, `users`, `comments`, indexes, RLS on, read policies | — |
| `0002_officer_schema.sql` | `user_role` enum, `users.role`, `report_assignments`, `report_updates` | — |
| `0003_identity_columns.sql` | `users.avatar_url`, `reports.officer_id` / `priority`, `users_public` view | schema gap |
| `0004_new_user_trigger.sql` | trigger + backfill so every auth user gets a `public.users` row | **F11** |
| `0005_role_integrity.sql` | blocks a user from changing their own `role` | escalation hole |
| `0006_reports_write_policies.sql` | officer-scoped report writes, author-checked inserts, `upvote_report()` | **F5**, **F2** |
| `0007_comments_policies.sql` | author-checked comment inserts, delete rights | **F1** |
| `0008_updates_visibility.sql` | hides `type='note'` from non-officers, adds the missing assignments UPDATE policy | **F12** |
| `0009_storage_policies.sql` | replaces anon update/delete on `report-images` with officer-scoped ones | storage hole |
| `0010_public_updates_view.sql` | `report_updates_public` view: note-filtered, resolves officer names | **F12** |
| `0011_per_user_upvotes.sql` | `report_upvotes`, and `upvote_report()` made authenticated and idempotent per user | **F2** |

## Order matters

`0004` before `0002` fails: the trigger *body* is not checked at creation time, but 0004's
backfill `insert into public.users (… role)` runs immediately, and `users.role` does not
exist until `0002` adds it. `0006` before `0002` fails for the same reason — its policies
select on `users.role`. Numeric order satisfies both.

Do **not** run `supabase_schema.sql` or `20240131_officer_schema.sql` after applying these.
They are superseded, and their bare `create policy` statements collide with the ones here.

## Verify

Run `supabase/verify_fixes.sql` after the last migration and after every later change. It is
read-only: it reports whether the permissive policies are gone, whether the trigger exists,
and whether any auth user still lacks a `public.users` row. This is the closest available
substitute for a migration runner.

## Promoting the officer

`0004` creates every account as `citizen`, and `0005` deliberately blocks a user from
changing their own role from inside a request. Promote the one officer from the SQL Editor,
where `auth.uid()` is null and the guard does not apply:

```sql
update public.users set role = 'official' where phone = '+91…';
```

Until that runs, `/officer` stays unreachable for everyone — `middleware.ts:75` redirects
unless a `users` row says `official` or `admin`.
