-- ============================================================================
-- 0111 — route_report: the resolver, and the triggers that call it
-- ----------------------------------------------------------------------------
-- route_report(p_report_id) is the only thing that decides who owns a
-- complaint. It resolves in one strict order and writes its decision plus its
-- reason in a single transaction.
--
--   1. venue-rule    an ACTIVE rule for this category AND this venue
--   2. category-rule an ACTIVE rule for this category with venue IS NULL
--   3. backup        the matched rule's backup_officer_id, when the primary has
--                    no eligible users row (missing, or role not official/admin)
--   4. unrouted      nobody eligible -> the report is parked, loudly
--
-- Security posture: routing is what hands an officer authority over somebody
-- else's complaint, so the resolver must never *create* that authority. Hence:
--   * the target must have a users row whose role is 'official' or 'admin' —
--     the FK alone does not prove someone is an officer;
--   * the function is SECURITY DEFINER (it writes reports.officer_id and
--     report_assignments, which an officer cannot write through RLS), so
--     EXECUTE is revoked from PUBLIC and granted only to service_role;
--   * it never reads a caller-supplied officer id. The only argument is the
--     report. There is no way to ask it to route to somebody.
--
-- The four "-- tier:" markers below are load-bearing: tests/routing pins them
-- against lib/routing/tiers.ts so the SQL and the TypeScript preview cannot
-- drift. Do not reword them without updating that file.
-- ============================================================================

begin;

create or replace function route_report(p_report_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_report    reports%rowtype;
  v_previous  report_route%rowtype;
  v_rule      routing_rule%rowtype;
  v_matched   boolean := false;
  v_conflict  boolean := false;
  v_officer   uuid;
  v_reason    text := 'unrouted';
begin
  -- This function writes reports.officer_id, which fires the update trigger on
  -- the same table. The WHEN clause on that trigger already excludes a plain
  -- officer_id change, but a transaction-local flag makes any re-entry a no-op
  -- rather than a recursion. It is reset on every exit path.
  if coalesce(current_setting('dhaal.routing_busy', true), '') = 'on' then
    return 'skipped';
  end if;
  perform set_config('dhaal.routing_busy', 'on', true);

  select * into v_report from reports where id = p_report_id;
  if not found then
    perform set_config('dhaal.routing_busy', 'off', true);
    return 'unrouted';
  end if;

  ----------------------------------------------------------------------------
  -- tier: venue-rule
  -- Most specific wins. A rule whose venue is NULL cannot match here, and a
  -- report whose venue is NULL cannot match here either (= NULL is never true),
  -- so an unpopulated venue column degrades to the category tier instead of
  -- failing. That matters: reports.venue is NULL for every row today.
  ----------------------------------------------------------------------------
  select * into v_rule
    from routing_rule rr
   where rr.active = true
     and rr.category = v_report.category
     and rr.venue = v_report.venue
   order by rr.updated_at desc nulls last, rr.id
   limit 1;

  if v_rule.id is not null then
    v_matched := true;
    v_reason := 'venue-rule';
  end if;

  ----------------------------------------------------------------------------
  -- tier: category-rule
  -- Fallback tier: one rule per category, any venue. Reached when no venue rule
  -- exists, and when the report has no venue at all.
  ----------------------------------------------------------------------------
  if not v_matched then
    select * into v_rule
      from routing_rule rr
     where rr.active = true
       and rr.category = v_report.category
       and rr.venue is null
     order by rr.updated_at desc nulls last, rr.id
     limit 1;

    if v_rule.id is not null then
      v_matched := true;
      v_reason := 'category-rule';
    end if;
  end if;

  ----------------------------------------------------------------------------
  -- Eligibility. Not "does the FK resolve" — "is this person actually an
  -- officer". A rule aimed at a citizen, or at a users row that no longer
  -- exists, must not hand that person a report and must not be recorded as a
  -- successful route.
  ----------------------------------------------------------------------------
  if v_matched then
    if exists (
        select 1 from users u
         where u.id = v_rule.officer_id
           and u.role in ('official', 'admin')
      ) then
      v_officer := v_rule.officer_id;
    else
      ----------------------------------------------------------------------------
      -- tier: backup
      -- The tier still fired; the primary simply could not take the case. The
      -- reason becomes 'backup' so the audit trail says who really got it and
      -- why, and matched_rule_id still names the rule that needed a backup.
      ----------------------------------------------------------------------------
      if exists (
          select 1 from users u
           where u.id = v_rule.backup_officer_id
             and u.role in ('official', 'admin')
        ) then
        v_officer := v_rule.backup_officer_id;
        v_reason := 'backup';
      end if;
    end if;
  end if;

  ----------------------------------------------------------------------------
  -- tier: unrouted
  -- Nothing eligible. The report keeps no officer, and matched_rule_id is kept
  -- on purpose: "a rule exists but its officer is gone" is the most actionable
  -- kind of unrouted, and the admin pile has to be able to tell it apart from
  -- "nobody ever mapped this category".
  ----------------------------------------------------------------------------
  if v_officer is null then
    v_reason := 'unrouted';
  end if;

  ----------------------------------------------------------------------------
  -- Never steal a live case. If an officer has already acted on this report
  -- (any row in report_updates), the assignment is left exactly as it was and
  -- the conflict is recorded instead: matched_rule_id, category and venue are
  -- refreshed so the divergence is visible, officer_id and reason are not.
  -- On the insert path v_previous is absent, so this guard is inert there.
  ----------------------------------------------------------------------------
  select * into v_previous from report_route where report_id = p_report_id;

  if found
     and v_officer is not null
     and v_previous.officer_id is not null
     and v_previous.officer_id is distinct from v_officer
     and exists (select 1 from report_updates ru where ru.report_id = p_report_id)
  then
    v_conflict := true;
  end if;

  ----------------------------------------------------------------------------
  -- One transaction: audit row, assignment row, denormalised pointer.
  ----------------------------------------------------------------------------
  insert into report_route (
      report_id, category, venue, matched_rule_id, officer_id, reason, routed_at, attempted_at
    )
  values (
      p_report_id,
      v_report.category,
      v_report.venue,
      v_rule.id,
      case when v_conflict then v_previous.officer_id else v_officer end,
      case when v_conflict then v_previous.reason       else v_reason    end,
      case when v_conflict then v_previous.routed_at    else now()       end,
      now()
    )
  on conflict (report_id) do update set
      category        = excluded.category,
      venue           = excluded.venue,
      matched_rule_id = excluded.matched_rule_id,
      officer_id      = excluded.officer_id,
      reason          = excluded.reason,
      routed_at       = excluded.routed_at,
      attempted_at    = excluded.attempted_at;

  if v_conflict or v_officer is null then
    perform set_config('dhaal.routing_busy', 'off', true);
    return case when v_conflict then 'conflict' else v_reason end;
  end if;

  -- report_assignments is the repo's existing assignment table: a routed
  -- assignment is an ACTIVE row there, not a parallel concept.
  --
  -- The displaced row is closed FIRST. Without this, a re-route that moves a
  -- case from officer A to officer B (because the map changed and B has not
  -- touched it) leaves A's ACTIVE assignment in place, and get_my_routed_queue()
  -- filters on status = 'ACTIVE' — so BOTH officers would see the case as theirs
  -- and each would assume the other was going to work it. That is the exact
  -- failure this module exists to remove, and it is a silent one.
  -- TRANSFERRED is a value the 0002 check constraint already allows.
  update report_assignments
     set status = 'TRANSFERRED'
   where report_id = p_report_id
     and status = 'ACTIVE'
     and officer_id is distinct from v_officer;

  insert into report_assignments (report_id, officer_id, assigned_at, status)
  values (p_report_id, v_officer, timezone('utc'::text, now()), 'ACTIVE')
  on conflict (report_id, officer_id) do nothing;

  -- `do nothing` is right for the common case (the row is already ACTIVE, leave
  -- its original assigned_at alone) but it is inert for the one case that has to
  -- work: A -> B -> A. A's row still exists, so the insert above does nothing and
  -- the row is still TRANSFERRED from the previous move — reports.officer_id says
  -- A and A's queue says nothing. Re-activate it explicitly rather than
  -- weakening the conflict clause to `do update`, which would rewrite
  -- assigned_at on every re-run and destroy the "waiting" clock the queue sorts
  -- on. This is three statements instead of one on purpose.
  update report_assignments
     set status      = 'ACTIVE',
         assigned_at = timezone('utc'::text, now())
   where report_id = p_report_id
     and officer_id = v_officer
     and status = 'TRANSFERRED';

  update reports
     set officer_id = v_officer
   where id = p_report_id
     and officer_id is distinct from v_officer;

  perform set_config('dhaal.routing_busy', 'off', true);
  return v_reason;
end;
$fn$;

-- Revoked from PUBLIC *and* anon: Supabase's default privileges hand EXECUTE to
-- anon and authenticated for every new function in the public schema, so
-- `revoke ... from public` alone still leaves an anonymous caller able to run a
-- definer function with no RLS in front of it. Trigger invocation is not gated by
-- EXECUTE, so revoking from authenticated does not break the insert path — only
-- a naked RPC call. An officer must not be able to drive routing from the client:
-- route_report writes reports.officer_id and report_assignments.
revoke all on function route_report(uuid) from public, anon, authenticated;
grant execute on function route_report(uuid) to service_role;

comment on function route_report(uuid) is
  'Resolve and apply the routing map for one report. SECURITY DEFINER; EXECUTE is service_role only. Returns the reason written, or conflict/skipped.';

-- ----------------------------------------------------------------------------
-- Trigger function: one guarded wrapper for both triggers.
--
-- A failing AFTER trigger would abort the citizen's insert, and routing runs on
-- every single report. So routing is allowed to be wrong but not to be fatal:
-- if resolution raises (a table mid-deploy, unexpected data), the report is
-- still saved, the failure is logged as a warning, and the report shows up in
-- the admin's unrouted pile — which is the loud, fixable version of the error.
-- ----------------------------------------------------------------------------
create or replace function trg_reports_route_guarded()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  begin
    perform route_report(new.id);
  exception when others then
    raise warning 'routing failed for report %: %', new.id, sqlerrm;
  end;
  return null; -- AFTER triggers ignore the return value
end;
$fn$;

-- public and anon only. The trigger function deliberately keeps authenticated's
-- EXECUTE: PostgreSQL does not check EXECUTE when a trigger fires, but if that
-- ever changed, the citizen's report insert would be the thing that broke — and
-- a direct call here is inert, since `new` is undefined outside a trigger.
revoke all on function trg_reports_route_guarded() from public, anon;

drop trigger if exists reports_route_on_insert on reports;
create trigger reports_route_on_insert
  after insert on reports
  for each row
  execute function trg_reports_route_guarded();

drop trigger if exists reports_route_on_category_or_venue_change on reports;
create trigger reports_route_on_category_or_venue_change
  after update on reports
  for each row
  when ( old.category is distinct from new.category
         or old.venue is distinct from new.venue )
  execute function trg_reports_route_guarded();

comment on trigger reports_route_on_insert is
  'Route every new complaint on arrival.';
comment on trigger reports_route_on_category_or_venue_change is
  'Re-resolve only when category or venue changes. An officer_id or status change must not re-run routing.';

commit;
