-- ============================================================================
-- 0113 — Who may see the map, and who may change it
-- ----------------------------------------------------------------------------
-- 0110 created the tables, 0111 the resolver, 0112 the admin and officer
-- functions. Nothing in those three files enabled RLS on the new tables, and
-- on Supabase that is not a neutral omission: the project ships
-- `alter default privileges ... grant all on tables to anon, authenticated`, so
-- a table created in `public` by a migration is born with direct SELECT, INSERT,
-- UPDATE and DELETE for `anon` — the role an anonymous web visitor holds. A
-- routing map that anonymous callers can read tells a scout where the campus
-- staff is thin, and one they can write tells them where to send complaints.
--
-- Three decisions in this file.
--
-- 1. RLS is enabled on every new table, and the table GRANTS are revoked from
--    `anon`, `public` AND `authenticated` as well. Two mechanisms, both real:
--    the grant removes the privilege, the policy removes the rows. Either one
--    failing alone still leaves the table closed.
--
-- 2. There is NO write policy on routing_rule at all. Admin writes reach the
--    table only through the 0112 definer functions, which check
--    `routing_is_admin()` themselves. A table with no INSERT/UPDATE/DELETE
--    policy cannot be written by a client even if a future migration carelessly
--    grants it the table privilege — the missing policy is the hole that stays
--    shut. This is the same shape 0011 uses for report_upvotes and 0102 for
--    lf_claims ("every door is a function").
--
-- 3. No policy here reads a request-supplied value. Every predicate names
--    `auth.uid()` or a column of the row being read. RLS evaluates the ROW, not
--    the request, so a predicate written to test a caller's intent
--    (`using ( $1 = ... )`, `using ( current_setting('request.…') … )`) can only
--    ever be written as `using (true)` — which is the F5 bug that 0006 exists to
--    close. Authorising a request-supplied value belongs in a definer function
--    that checks the caller; that is what 0112 does.
--
-- Promoting the first officer is NOT here, deliberately: `guard_users_role_change`
-- (0005) raises for any role change made while `auth.uid()` is non-null, so no
-- function in this module can do it and none tries.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- routing_rule — readable by anybody signed in, writable by nobody directly.
-- ----------------------------------------------------------------------------
alter table routing_rule enable row level security;

-- The anonymous grant that a Supabase default privilege hands to a brand-new
-- table, taken back — from `authenticated` too, because that default grants the
-- whole of INSERT/UPDATE/DELETE as well as SELECT and `enable row level security`
-- alone would still let a write be *attempted* and fail with an opaque RLS error
-- instead of a permission denied. SELECT is then handed back, narrowly.
revoke all on public.routing_rule from anon, public, authenticated;
grant select on public.routing_rule to authenticated;

drop policy if exists "Routing map is readable by signed-in users" on routing_rule;
create policy "Routing map is readable by signed-in users"
  on routing_rule for select
  to authenticated
  using (
    -- Not `using (true)`: a session must resolve to a public.users row. 0004
    -- mints one for every auth user, so this admits signed-in users and refuses
    -- any caller whose JWT does not correspond to a profile.
    exists (select 1 from public.users u where u.id = auth.uid())
  );

-- No INSERT / UPDATE / DELETE policy, on purpose. See the header: admin writes
-- go through admin_upsert_routing_rule / admin_set_routing_rule_active /
-- admin_delete_routing_rule in 0112, each of which tests routing_is_admin().

comment on policy "Routing map is readable by signed-in users" on routing_rule is
  'SELECT only, and only for a session with a users row. There is no write policy on routing_rule: 0112 definer functions are the only way in, and they check for the admin role.';

-- ----------------------------------------------------------------------------
-- report_route — the audit trail.
--
-- An officer may read the row that says why THEIR case was routed to them; an
-- admin may read all of them; anon may read none. The officer predicate is on
-- the row's own column rather than a lookup, so it is true of the row and not of
-- the request — and it is exactly what get_my_routed_queue() (0112, SECURITY
-- INVOKER) relies on to keep its own join visible and everybody else's invisible.
-- ----------------------------------------------------------------------------
alter table report_route enable row level security;

revoke all on public.report_route from anon, public, authenticated;
grant select on public.report_route to authenticated;

drop policy if exists "Routed officer reads their own route" on report_route;
create policy "Routed officer reads their own route"
  on report_route for select
  to authenticated
  using ( officer_id = auth.uid() );

drop policy if exists "Admins read the whole route audit" on report_route;
create policy "Admins read the whole route audit"
  on report_route for select
  to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
  );

-- The two policies above are OR'd by Postgres, which is the intended reading:
-- own route, or (if you are an admin) every route. Neither admits a write, and
-- `routed officer` is matched on the row column, so passing somebody else's id
-- in a query filter changes nothing — the row set is decided before filters run.

comment on table report_route is
  'Routing audit trail. readable by the routed officer and by admin; never by anon; never written by a client — route_report and admin_reassign_report own it.';

-- ----------------------------------------------------------------------------
-- routing_change_log — the admin's own paper trail. Read-only for admin.
--
-- Deliberately unreadable by an ordinary officer: it names who moved their work
-- and is an accountability record about admins, not a working surface. An
-- officer who wants to know why their case moved reads report_route, which they
-- can see for their own rows.
-- ----------------------------------------------------------------------------
alter table routing_change_log enable row level security;

revoke all on public.routing_change_log from anon, public, authenticated;
grant select on public.routing_change_log to authenticated;

drop policy if exists "Admins read the routing change log" on routing_change_log;
create policy "Admins read the routing change log"
  on routing_change_log for select
  to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
  );

-- ----------------------------------------------------------------------------
-- reports.venue — the column 0110 added, now populated by the citizen path.
--
-- It needs NO grant and NO policy of its own, and saying so is part of the
-- design: `reports` is already SELECTable by everyone (0001 "Public reports are
-- viewable by everyone") and INSERTable by anon and authenticated (0006
-- "Reports are insertable"), and both of those are whole-table statements that
-- cover every column including this one. Postgres has no way to restrict an
-- existing whole-table policy to particular columns, which is exactly why 0006
-- moved the one column the public may write into a definer function — venue is
-- not that case: it is a place name on a complaint whose existence is already
-- public by product decision, so reading it publicly is not a new disclosure.
--
-- A `grant select (venue)` here would have been worse than nothing: column
-- grants ADD to a table grant rather than narrowing it, so it would read like a
-- boundary while changing no privilege at all.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- Function ACL reconciliation. 0111/0112 revoke from `public` and `anon` and
-- then grant narrowly, which is right. Two entries were left wider than their
-- own grant statement claims, because a Supabase DEFAULT PRIVILEGE grants
-- EXECUTE to `authenticated` at creation time and that is an ACL entry
-- `revoke ... from public` does not touch. Taking it back here makes the file
-- that created them say what it means.
-- ----------------------------------------------------------------------------
revoke all on function public.routing_officer_is_eligible(uuid) from authenticated;
grant execute on function public.routing_officer_is_eligible(uuid) to service_role;

commit;
