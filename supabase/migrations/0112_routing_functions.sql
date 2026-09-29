-- ============================================================================
-- 0112 — The admin's hands and the officer's eyes
-- ----------------------------------------------------------------------------
-- Everything that writes the map, everything that reads a queue.
--
-- Three rules govern this file.
--
-- 1. Writes go through definer functions that check the CALLER is an admin, and
--    the tables themselves get no write policies at all (0113). So "writable
--    only by admin" is enforced in exactly one place per operation, and a
--    forgotten policy cannot open a hole.
-- 2. Reads that belong to one officer resolve auth.uid() inside the database and
--    take no officer id as an argument. There is nothing to spoof: the shape of
--    the API makes "read somebody else's queue" unrepresentable rather than
--    merely disallowed, and an officer calling it still gets only their own rows.
-- 3. The revokes below name `anon` explicitly. This is not belt-and-braces
--    decoration: Supabase ships `alter default privileges ... grant all on
--    functions to anon, authenticated, service_role`, so a function created here
--    is born with EXECUTE granted to anon by a DEFAULT PRIVILEGE, and
--    `revoke ... from public` does not remove that separate ACL entry. A
--    SECURITY DEFINER function left at its defaults is callable by an anonymous
--    request and runs as the table owner — which is to say, with no RLS at all.
--
-- Neither function touches users.role. Promoting an officer is a trusted-context
-- SQL statement (see 0113's comment and the handoff), never an app operation:
-- 0005_role_integrity.sql ships a BEFORE UPDATE trigger, guard_users_role_change(),
-- that raises whenever a role change arrives with auth.uid() non-null, so a
-- signed-in user — including this code path — can only ever fail at promotion.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- Helpers. One definition of "is an administrator" and one of "is somebody we
-- may hand a complaint to", shared by every function below and matching the
-- predicate inside route_report (0111) character for character.
-- ----------------------------------------------------------------------------
create or replace function routing_is_admin()
returns boolean
language sql stable
set search_path = public
as $fn$
  select exists (
    select 1 from users u
     where u.id = auth.uid()
       and u.role = 'admin'
  );
$fn$;

create or replace function routing_officer_is_eligible(p_user_id uuid)
returns boolean
language sql stable
set search_path = public
as $fn$
  select exists (
    select 1 from users u
     where u.id = p_user_id
       and u.role in ('official', 'admin')
  );
$fn$;

revoke all on function routing_is_admin() from public, anon;
revoke all on function routing_officer_is_eligible(uuid) from public, anon;
grant execute on function routing_is_admin() to authenticated;
grant execute on function routing_officer_is_eligible(uuid) to service_role;

comment on function routing_is_admin() is
  'The single definition of "administrator": a users row for auth.uid() with role admin.';
comment on function routing_officer_is_eligible(uuid) is
  'The FK alone does not prove someone is an officer: they must have a users row with role official or admin.';

-- ----------------------------------------------------------------------------
-- The map, readable. The officer/backup names are joined with a role filter, so
-- a rule aimed at a citizen or at a vanished users row comes back with
-- officer_role NULL. The TypeScript core treats a NULL role as ineligible and
-- fails closed, which is why the join condition is part of the contract and not
-- decoration.
--
-- SECURITY DEFINER IS LOAD-BEARING, not a privilege convenience. "Users can read
-- own data" (0002_officer_schema.sql:47-50) is the only SELECT policy on users, so
-- a SECURITY INVOKER join here would return the caller's own name and NULL for
-- every other officer — a map in which nobody is anybody. The definer owner reads
-- past that policy, which is the whole point, and the role filter in the join is
-- what keeps it from naming a citizen instead.
-- ----------------------------------------------------------------------------
create or replace function list_routing_rules()
returns table (
    id                  uuid,
    category            text,
    venue               text,
    officer_id          uuid,
    officer_name        text,
    officer_role        user_role,
    backup_officer_id   uuid,
    backup_name         text,
    backup_role         user_role,
    active              boolean,
    note                text,
    updated_at          timestamptz
)
language sql stable
security definer
set search_path = public
as $fn$
  select
    rr.id,
    rr.category,
    rr.venue,
    rr.officer_id,
    o.name,
    o.role,
    rr.backup_officer_id,
    b.name,
    b.role,
    rr.active,
    rr.note,
    rr.updated_at
  from routing_rule rr
  -- The role filter here is what makes an ineligible officer read as NULL.
  left join users o on o.id = rr.officer_id and o.role in ('official', 'admin')
  left join users b on b.id = rr.backup_officer_id and b.role in ('official', 'admin')
  order by rr.category asc, rr.venue asc nulls first, rr.updated_at desc nulls last;
$fn$;

revoke all on function list_routing_rules() from public, anon;
grant execute on function list_routing_rules() to authenticated;

comment on function list_routing_rules() is
  'The routing map with officer identities. Reads users rows the caller cannot see through RLS on purpose: an officer must be able to see who owns what. The join filters to official/admin, so no citizen is ever named.';

-- The people an admin may pick for a rule. Definer for the same reason as
-- list_routing_rules(): it reads users rows the caller has no SELECT policy for.
-- The WHERE filter is what bounds the disclosure to officers, and it is the only
-- thing standing between this function and a directory of every account.
create or replace function list_routing_officers()
returns table (id uuid, name text, role user_role)
language sql stable
security definer
set search_path = public
as $fn$
  select u.id, u.name, u.role
    from users u
   where u.role in ('official', 'admin')
   order by u.role desc, u.name asc nulls last, u.id;
$fn$;

revoke all on function list_routing_officers() from public, anon;
grant execute on function list_routing_officers() to authenticated;

comment on function list_routing_officers() is
  'Everyone eligible to own a queue. Officer identities are organisational information; citizen accounts are never returned.';

-- ----------------------------------------------------------------------------
-- saveRule / disableRule / deleteRule
-- ----------------------------------------------------------------------------
create or replace function admin_upsert_routing_rule(
    p_category          text,
    p_officer_id        uuid,
    p_venue             text default null,
    p_backup_officer_id uuid default null,
    p_note              text default null,
    p_active            boolean default true
)
returns setof routing_rule
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rule   routing_rule%rowtype;
  v_is_new boolean;
  v_venue  text;
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required'
      using hint = 'Only an admin may change the routing map.';
  end if;

  v_venue := nullif(btrim(coalesce(p_venue, '')), '');

  if coalesce(btrim(p_category), '') = '' then
    raise exception 'routing_category_required';
  end if;

  -- Refuse a map that routes to nobody: failing the save is better than parking
  -- every complaint in that category. This is the same eligibility test
  -- route_report applies at resolution time, applied a day earlier.
  if not routing_officer_is_eligible(p_officer_id) then
    raise exception 'routing_officer_not_eligible'
      using hint = 'The target must have a public.users row with role official or admin.';
  end if;

  if p_backup_officer_id is not null and not routing_officer_is_eligible(p_backup_officer_id) then
    raise exception 'routing_backup_not_eligible';
  end if;

  select exists (
    select 1 from routing_rule rr
     where rr.category = btrim(p_category)
       and rr.venue is not distinct from v_venue
  ) into v_is_new;
  v_is_new := not v_is_new;

  insert into routing_rule (
      category, venue, officer_id, backup_officer_id, active, note, updated_at, updated_by
    )
  values (
      btrim(p_category), v_venue, p_officer_id, p_backup_officer_id,
      coalesce(p_active, true), p_note, timezone('utc'::text, now()), auth.uid()
    )
  on conflict (category, venue) do update set
      officer_id        = excluded.officer_id,
      backup_officer_id = excluded.backup_officer_id,
      active            = excluded.active,
      note              = excluded.note,
      updated_at        = excluded.updated_at,
      updated_by        = excluded.updated_by
  returning * into v_rule;

  insert into routing_change_log (rule_id, action, detail, actor_id)
  values (
      v_rule.id,
      case
        when v_is_new then 'rule-created'
        when coalesce(p_active, true) then 'rule-updated'
        else 'rule-disabled'
      end,
      jsonb_build_object(
        'category', v_rule.category,
        'venue', v_rule.venue,
        'officer_id', v_rule.officer_id,
        'backup_officer_id', v_rule.backup_officer_id,
        'active', v_rule.active
      ),
      auth.uid()
    );

  return next v_rule;
end;
$fn$;

revoke all on function admin_upsert_routing_rule(text, uuid, text, uuid, text, boolean) from public, anon;
grant execute on function admin_upsert_routing_rule(text, uuid, text, uuid, text, boolean) to authenticated;

-- Disable rather than delete: reversible, and the previous owner stays visible
-- in routing_change_log and in every report_route row that already fired.
create or replace function admin_set_routing_rule_active(
    p_rule_id uuid,
    p_active  boolean
)
returns setof routing_rule
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rule routing_rule%rowtype;
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  update routing_rule
     set active     = p_active,
         updated_at = timezone('utc'::text, now()),
         updated_by = auth.uid()
   where id = p_rule_id
  returning * into v_rule;

  if not found then
    raise exception 'routing_rule_not_found';
  end if;

  insert into routing_change_log (rule_id, action, detail, actor_id)
  values (
      v_rule.id,
      case when p_active then 'rule-enabled' else 'rule-disabled' end,
      jsonb_build_object('category', v_rule.category, 'venue', v_rule.venue, 'officer_id', v_rule.officer_id),
      auth.uid()
    );

  return next v_rule;
end;
$fn$;

revoke all on function admin_set_routing_rule_active(uuid, boolean) from public, anon;
grant execute on function admin_set_routing_rule_active(uuid, boolean) to authenticated;

create or replace function admin_delete_routing_rule(p_rule_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rule routing_rule%rowtype;
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  delete from routing_rule
   where id = p_rule_id
  returning * into v_rule;

  if not found then
    return false;
  end if;

  -- The history of the deletion is kept even though the rule is not.
  insert into routing_change_log (rule_id, action, detail, actor_id)
  values (
      p_rule_id, 'rule-deleted',
      jsonb_build_object('category', v_rule.category, 'venue', v_rule.venue, 'officer_id', v_rule.officer_id),
      auth.uid()
    );

  return true;
end;
$fn$;

revoke all on function admin_delete_routing_rule(uuid) from public, anon;
grant execute on function admin_delete_routing_rule(uuid) to authenticated;

comment on function admin_delete_routing_rule(uuid) is
  'The one destructive operation in this module. The UI confirms it; everything else disables.';

-- ----------------------------------------------------------------------------
-- reassignReport: an admin override. Recorded with reason = 'manual' so the
-- audit trail never claims a rule chose this officer when one did not, and the
-- displaced assignment is marked TRANSFERRED instead of vanishing.
-- ----------------------------------------------------------------------------
create or replace function admin_reassign_report(p_report_id uuid, p_officer_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_report reports%rowtype;
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  -- An admin override is still not a licence to hand a complaint to a citizen.
  if not routing_officer_is_eligible(p_officer_id) then
    raise exception 'routing_officer_not_eligible'
      using hint = 'Never routes to a citizen or a missing users row.';
  end if;

  select * into v_report from reports where id = p_report_id;
  if not found then
    raise exception 'report_not_found';
  end if;

  update report_assignments
     set status = 'TRANSFERRED'
   where report_id = p_report_id
     and status = 'ACTIVE'
     and officer_id is distinct from p_officer_id;

  insert into report_assignments (report_id, officer_id, assigned_at, status)
  values (p_report_id, p_officer_id, timezone('utc'::text, now()), 'ACTIVE')
  on conflict (report_id, officer_id) do update set
      status      = 'ACTIVE',
      assigned_at = excluded.assigned_at;

  update reports set officer_id = p_officer_id where id = p_report_id;

  insert into report_route (
      report_id, category, venue, matched_rule_id, officer_id, reason, routed_at, attempted_at
    )
  values (p_report_id, v_report.category, v_report.venue, null, p_officer_id, 'manual',
          timezone('utc'::text, now()), timezone('utc'::text, now()))
  on conflict (report_id) do update set
      matched_rule_id = null,
      officer_id      = excluded.officer_id,
      reason          = excluded.reason,
      routed_at       = excluded.routed_at,
      attempted_at    = excluded.attempted_at;

  insert into routing_change_log (report_id, action, detail, actor_id)
  values (p_report_id, 'report-reassigned',
          jsonb_build_object('officer_id', p_officer_id), auth.uid());

  return 'manual';
end;
$fn$;

revoke all on function admin_reassign_report(uuid, uuid) from public, anon;
grant execute on function admin_reassign_report(uuid, uuid) to authenticated;

-- Re-run the map over one report. A rule fix has to reach the pile it was meant
-- to clear, otherwise the admin repairs the map and the complaints still sit.
create or replace function admin_reroute_report(p_report_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  return route_report(p_report_id);
end;
$fn$;

revoke all on function admin_reroute_report(uuid) from public, anon;
grant execute on function admin_reroute_report(uuid) to authenticated;

comment on function admin_reroute_report(uuid) is
  'Admin-initiated re-resolution. Delegates to route_report, which still refuses ineligible officers and still never moves a case an officer has acted on.';

-- The same for the whole unrouted pile, in bounded batches.
create or replace function admin_reroute_unrouted(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_row   record;
  v_count integer := 0;
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  for v_row in
    select r.id
      from reports r
      left join report_route rt on rt.report_id = r.id
     where coalesce(rt.reason, 'unrouted') = 'unrouted'
       and r.status <> 'RESOLVED'
     order by r.severity desc, r.created_at asc
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  loop
    if route_report(v_row.id) in ('venue-rule', 'category-rule', 'backup') then
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$fn$;

revoke all on function admin_reroute_unrouted(integer) from public, anon;
grant execute on function admin_reroute_unrouted(integer) to authenticated;

-- ----------------------------------------------------------------------------
-- The unrouted pile. Reports with reason = 'unrouted' plus reports that have no
-- route row at all — every report created before this module shipped, which is
-- all of them on day one, and they are exactly as unowned as a report nobody
-- mapped.
-- ----------------------------------------------------------------------------
create or replace function admin_get_unrouted_reports(p_limit integer default 100)
returns table (
    report_id       uuid,
    category        text,
    venue           text,
    severity        integer,
    status          text,
    description     text,
    created_at      timestamptz,
    matched_rule_id uuid,
    officer_id      uuid,
    attempted_at    timestamptz
)
language plpgsql stable
security definer
set search_path = public
as $fn$
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  return query
    select r.id, r.category, r.venue, r.severity, r.status, r.description, r.created_at,
           rt.matched_rule_id, rt.officer_id, rt.attempted_at
      from reports r
      left join report_route rt on rt.report_id = r.id
     where coalesce(rt.reason, 'unrouted') = 'unrouted'
       and r.status <> 'RESOLVED'
     order by r.severity desc, r.created_at asc
     limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$fn$;

revoke all on function admin_get_unrouted_reports(integer) from public, anon;
grant execute on function admin_get_unrouted_reports(integer) to authenticated;

comment on function admin_get_unrouted_reports(integer) is
  'Complaints with nobody responsible. The reason they are unrouted is recoverable: matched_rule_id NULL means no rule exists for that category, non-NULL means a rule exists but its officer is not eligible.';

-- ----------------------------------------------------------------------------
-- Divergence: the map has moved under a live case. This is the conflict path of
-- route_report made visible, so "I changed the map and nothing happened" is
-- explainable instead of mysterious.
-- ----------------------------------------------------------------------------
create or replace function admin_get_routing_conflicts()
returns table (
    report_id      uuid,
    category       text,
    venue          text,
    incumbent_id   uuid,
    incumbent_name text,
    waiting_id     uuid,
    waiting_name   text,
    attempted_at   timestamptz
)
language plpgsql stable
security definer
set search_path = public
as $fn$
begin
  if not routing_is_admin() then
    raise exception 'routing_admin_required';
  end if;

  return query
    select rt.report_id,
           rt.category,
           rt.venue,
           rt.officer_id,
           cu.name,
           nr.officer_id,
           nu.name,
           rt.attempted_at
      from report_route rt
      join routing_rule nr on nr.id = rt.matched_rule_id
      left join users cu on cu.id = rt.officer_id
      left join users nu on nu.id = nr.officer_id
     where rt.officer_id is not null
       and nr.officer_id is distinct from rt.officer_id
     order by rt.attempted_at desc nulls last;
end;
$fn$;

revoke all on function admin_get_routing_conflicts() from public, anon;
grant execute on function admin_get_routing_conflicts() to authenticated;

-- ----------------------------------------------------------------------------
-- get_my_routed_queue(): the officer's own work.
--
-- No parameters. The caller is resolved with auth.uid() inside the database and
-- the restriction is written twice on purpose:
--   * the explicit  a.officer_id = auth.uid()  filter, and
--   * SECURITY INVOKER (the default), so the existing RLS policy on
--     report_assignments — using ( auth.uid() = officer_id ),
--     0002_officer_schema.sql:47-50 — applies on top of it.
-- An officer cannot ask for someone else's queue because there is no argument to
-- put another officer's id in; an admin cannot use it to read the whole room for
-- the same reason.
--
-- Ordering is severity desc, then oldest first: the worst thing that has been
-- waiting longest is on top. The same ordering is reimplemented in
-- lib/routing/order.ts and pinned by tests/routing against this text.
-- ----------------------------------------------------------------------------
create or replace function get_my_routed_queue()
returns table (
    assignment_id     uuid,
    report_id         uuid,
    assigned_at       timestamptz,
    category          text,
    venue             text,
    severity          integer,
    status            text,
    description       text,
    image_url         text,
    report_created_at timestamptz,
    route_reason      text
)
language sql stable
set search_path = public
as $fn$
  select a.id,
         a.report_id,
         a.assigned_at,
         r.category,
         r.venue,
         r.severity,
         r.status,
         r.description,
         r.image_url,
         r.created_at,
         rt.reason
    from report_assignments a
    join reports r on r.id = a.report_id
    left join report_route rt on rt.report_id = a.report_id
   where a.officer_id = auth.uid()
     and a.status = 'ACTIVE'
     and r.status <> 'RESOLVED'
   order by r.severity desc, r.created_at asc, a.id asc;
$fn$;

revoke all on function get_my_routed_queue() from public, anon;
grant execute on function get_my_routed_queue() to authenticated;

comment on function get_my_routed_queue() is
  'The caller''s own ACTIVE assignments, severity desc then oldest first. Takes no officer id: auth.uid() is resolved server-side and RLS still applies.';

commit;
