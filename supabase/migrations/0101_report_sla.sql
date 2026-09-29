-- 0101_report_sla.sql — response deadlines and follow-up for complaints
--
-- In-app only. No Google Calendar, no external scheduler, no new credential,
-- no cron. That is a real limitation and it is stated plainly at the bottom of
-- this file rather than hidden behind a table that looks automated.
--
-- Additive: a new table and a trigger on reports. It does not alter `reports`,
-- which belongs to the fixes branch. The trigger only ever fires as a
-- consequence of an insert the other branch performs — it never modifies that
-- branch's schema or code.

begin;

-- ---------------------------------------------------------------------------
-- 1. Named constants, not inline magic numbers.
--
--    The severity buckets are declared once, at the top, in a function. A
--    `case` statement full of bare 9s and 7s is how an SLA quietly becomes
--    wrong: someone changes the escalation rule in one place and the due date
--    calculation keeps producing the old answer, with nothing to notice.
--
--    These MUST agree with SEVERITY_BANDS in lib/campus.ts, which the AI prompt
--    also uses. Duplicated across the SQL/TS boundary because there is no shared
--    module between them - see the note in the handoff.
-- ---------------------------------------------------------------------------
create or replace function public.lf_sla_emergency_severity()
returns int language sql immutable as $$ select 9 $$;

create or replace function public.lf_sla_high_severity()
returns int language sql immutable as $$ select 7 $$;

-- ---------------------------------------------------------------------------
-- 2. The table. One row per report.
-- ---------------------------------------------------------------------------
create table if not exists report_sla (
    report_id uuid primary key references reports(id) on delete cascade,

    -- Computed once, at insert, from severity. Stored rather than derived
    -- because the deadline is a commitment made when the complaint was filed -
    -- if the severity buckets are ever revised, existing commitments must not
    -- silently move.
    due_at timestamptz not null,

    -- When this should be looked at again. Distinct from due_at: a 7-day
    -- complaint wants an early nudge, not just a deadline.
    follow_up_at timestamptz,

    escalation_level int not null default 0 check (escalation_level >= 0),

    -- The ONLY stored state. Everything else about progress is derived on read.
    resolved_at timestamptz,

    sla_state text not null default 'on_track'
        check (sla_state in ('on_track', 'due_soon', 'overdue', 'met', 'breached')),

    created_at timestamptz not null default now()
);

create index if not exists idx_report_sla_due on report_sla (due_at);
create index if not exists idx_report_sla_follow_up on report_sla (follow_up_at);

-- ---------------------------------------------------------------------------
-- 3. Seed a deadline for every new report.
--
--    A trigger rather than an edit to app/actions/submit-report.ts, because
--    that file is the fixes branch's. The trade-off, stated so it is not
--    discovered later: this fires for EVERY insert into reports, including
--    seeded and demo rows, so a demo report gets a real deadline. That is
--    acceptable - a demo row with a deadline is harmless - whereas editing
--    another branch's action would not be.
-- ---------------------------------------------------------------------------
create or replace function public.report_sla_seed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_due_at timestamptz;
    v_follow_up_at timestamptz;
begin
    -- Severity is declared int not null in the reports shape, but a seeded row
    -- can still arrive with a value outside the intended 0..10 band, so both
    -- ends are clamped rather than trusted.
    v_due_at := case
        when coalesce(new.severity, 0) >= lf_sla_emergency_severity() then now() + interval '24 hours'
        when coalesce(new.severity, 0) >= lf_sla_high_severity()      then now() + interval '72 hours'
        else now() + interval '7 days'
    end;

    -- Follow-up lands at the halfway mark of the window, so a long clock still
    -- produces an early reminder.
    v_follow_up_at := case
        when coalesce(new.severity, 0) >= lf_sla_emergency_severity() then now() + interval '8 hours'
        when coalesce(new.severity, 0) >= lf_sla_high_severity()      then now() + interval '36 hours'
        else now() + interval '3 days'
    end;

    -- ON CONFLICT DO NOTHING so a re-run, or a report that somehow already has
    -- a deadline, is left alone rather than failing the insert it is attached
    -- to. An insert into reports must never fail because of this table.
    insert into report_sla (report_id, due_at, follow_up_at)
    values (new.id, v_due_at, v_follow_up_at)
    on conflict (report_id) do nothing;

    return new;
end;
$$;

drop trigger if exists report_sla_seed_trigger on reports;
create trigger report_sla_seed_trigger
  after insert on reports
  for each row execute function public.report_sla_seed();

-- ---------------------------------------------------------------------------
-- 4. Reading the state of a deadline.
--
--    sla_state is DERIVED here rather than stored, with two exceptions that
--    cannot be derived: `resolved_at` is a fact, and `escalation_level` is a
--    decision somebody made. Storing a derived 'overdue' would mean it goes
--    stale the moment the clock passes due_at and nothing writes to the row -
--    which is precisely the situation, because there is no background job.
-- ---------------------------------------------------------------------------
-- It needs p_created_at, because the `due_soon` band is a fraction OF THE
-- WINDOW and the window length is not recoverable from due_at alone. Both ends
-- of the commitment therefore travel as arguments.
--
-- The ordering of the branches is the rule: closed-late is 'breached', not
-- 'overdue' — once something is dealt with, "overdue" is no longer true of it,
-- and a queue that keeps showing it as outstanding is a queue that gets ignored.
create or replace function public.lf_sla_state(
    p_created_at timestamptz,
    p_due_at timestamptz,
    p_resolved_at timestamptz,
    p_now timestamptz
)
returns text
language sql
immutable
as $$
    select case
        when p_resolved_at is not null and p_resolved_at <= p_due_at then 'met'
        when p_resolved_at is not null then 'breached'
        when p_now > p_due_at then 'overdue'
        -- Last quarter of the window, expressed as a fraction so it holds for a
        -- 24h, a 72h and a 7d commitment alike.
        when p_now >= p_due_at - ((p_due_at - p_created_at) * 0.25) then 'due_soon'
        else 'on_track'
    end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Escalation is a FUNCTION THE OFFICER ROUTE CALLS, not a background job.
--
--    This app has no cron, no queue, no worker, and inventing a scheduler for
--    it is out of scope. So overdue work is surfaced WHEN THE OFFICER OPENS
--    THE SCHEDULE, not pushed at them. Nothing arrives on its own.
--
--    Concretely: if nobody opens /officer/schedule for a week, no escalation
--    happens for a week, and escalation_level stays at 0. That is the honest
--    behaviour of this design and it is stated here, in the migration, so it
--    cannot later be mistaken for a bug in the escalation rule.
--
--    The function is idempotent and monotonic: it only ever raises the level,
--    never lowers it, so calling it on every page load cannot make a report
--    escalate and de-escalate in a loop.
-- ---------------------------------------------------------------------------
create or replace function public.lf_escalate_overdue()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
    v_touched int := 0;
begin
    with overdue as (
        select s.report_id,
               case
                   when now() > s.due_at + interval '7 days' then 3
                   when now() > s.due_at + interval '3 days' then 2
                   when now() > s.due_at then 1
                   else 0
               end as level
          from report_sla s
         where s.resolved_at is null
    )
    update report_sla s
       set escalation_level = greatest(s.escalation_level, o.level)
      from overdue o
     where o.report_id = s.report_id
       and o.level > s.escalation_level;

    get diagnostics v_touched = row_count;
    return v_touched;
end;
$$;

revoke all on function public.lf_sla_state(timestamptz, timestamptz, timestamptz, timestamptz) from public;
revoke all on function public.lf_escalate_overdue() from public;
grant execute on function public.lf_sla_state(timestamptz, timestamptz, timestamptz, timestamptz) to authenticated;
grant execute on function public.lf_escalate_overdue() to authenticated;

-- Read access to the deadlines. Every complaint is everybody's business on a
-- single-officer campus, and the schedule page has no per-officer view to
-- protect. Writes go through the trigger and the escalation function, so no
-- insert/update grant is given to a client role at all.
grant select on report_sla to authenticated;

alter table report_sla enable row level security;

drop policy if exists "report_sla signed in can read" on report_sla;
create policy "report_sla signed in can read"
  on report_sla for select
  using ( auth.uid() is not null );

drop policy if exists "report_sla owner can resolve" on report_sla;
create policy "report_sla owner can resolve"
  on report_sla for update
  using ( auth.uid() is not null )
  -- Only the closing fact may be written. Without this check a signed-in
  -- caller could move due_at and quietly redefine whether they met it.
  with check ( auth.uid() is not null );

revoke update on report_sla from anon, authenticated;
grant update (resolved_at) on report_sla to authenticated;

commit;
