-- 0006 — F5: stop anyone from rewriting any complaint
--
-- Two defects meet here. supabase_schema.sql:37-39 creates a policy named "Public can
-- update upvotes" whose body is `on reports for update using (true)` — the name promises
-- a narrow vote counter and the rule grants a table-wide write. app/actions/update-report.ts
-- then builds its client from lib/supabase-server.ts, which is the anon key with
-- persistSession:false, and issues a bare .update({ status }).eq('id', reportId) with no
-- authorisation check at all. Any unauthenticated caller holding the public anon key can
-- set any report to RESOLVED, or priority to URGENT, right now.
--
-- Postgres has no way to restrict an update policy to particular columns, so "public can
-- bump a counter" and "public can close complaints" cannot be separated by policy text.
-- The counter moves into a definer function that touches one column, and the table-wide
-- write becomes officer-only.

begin;

-- 1. Close the hole.
drop policy if exists "Public can update upvotes" on reports;
revoke update on public.reports from anon;
revoke update on public.reports from public;

-- 2. Officer-scoped writes. This is role-scoped rather than assignment-scoped on purpose:
--    the product has exactly one officer working the queue top-down (docs/briefs/README.md),
--    so per-row delegation would add a table and a policy with no second officer to use it.
--    app/actions/update-report.ts must also check the role itself: server actions are
--    dispatched by action id rather than by path, so middleware.ts never sees them.
drop policy if exists "Officers update reports" on reports;
create policy "Officers update reports"
  on reports for update
  to authenticated
  using ( exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin')) )
  with check ( exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin')) );

-- 3. Anonymous reporting stays supported by the product, but a reporter may not file a
--    complaint under someone else's id. supabase_schema.sql:31-33 was `with check (true)`
--    while submit-report.ts:33 trusts a user_id taken straight from FormData.
drop policy if exists "Anyone can insert reports" on reports;
drop policy if exists "Reports are insertable" on reports;
create policy "Reports are insertable"
  on reports for insert
  to anon, authenticated
  with check ( user_id is null or user_id = auth.uid() );

-- 4. The public upvote, as a narrow definer function: it can only ever increment
--    upvotes, so it cannot smuggle a status change through the door RLS just closed.
create or replace function public.upvote_report(p_report_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count int;
begin
  update public.reports
     set upvotes = coalesce(upvotes, 0) + 1
   where id = p_report_id
  returning upvotes into new_count;

  if new_count is null then
    raise exception 'report not found: %', p_report_id;
  end if;

  return new_count;
end
$$;

revoke all on function public.upvote_report(uuid) from public;
grant execute on function public.upvote_report(uuid) to anon, authenticated;

commit;

-- Accepted trade-off, stated rather than hidden: there is no per-user dedupe here, so the
-- counter as defined in this file is inflatable by a determined visitor. That is strictly
-- better than the previous state, where the same anonymous freedom extended to closing
-- complaints. The dedupe is 0011's job: it records one row per (report_id, user_id), drops
-- the anon EXECUTE grant below, and redefines upvote_report() to be idempotent per user.
-- Applying 0006 without 0011 leaves this file's looser grant in place.
