-- 0011 — F2: a vote is one per person, and only a signed-in person can cast it
--
-- 0006 closed the "anyone can close any complaint" hole by replacing reports'
-- `for update using (true)` policy with a narrow definer counter, but that counter had no
-- notion of *who* voted: `upvote_report()` incremented unconditionally and was granted to
-- `anon` as well as `authenticated`, so a single visitor with a loop was indistinguishable
-- from a hundred residents. F2 asks for the vote to be authenticated and idempotent per
-- user, which needs the voter recorded somewhere.
--
-- reports.upvotes stays as the rendered counter. It is only ever moved by one row appearing
-- in report_upvotes, so a repeat call returns the same number instead of inflating it.

begin;

create table if not exists report_upvotes (
  report_id uuid not null references reports(id) on delete cascade,
  user_id uuid not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (report_id, user_id)
);

-- user_id deliberately carries no foreign key, matching reports.user_id in 0001. It holds
-- auth.uid(), which outlives any public.users row, and a constraint here would make voting
-- fail for an account whose users row has not been created yet — 0004 is what populates it,
-- and an unapplied migration must not be able to break a citizen's tap.
create index if not exists idx_report_upvotes_user on report_upvotes(user_id);

alter table report_upvotes enable row level security;

-- A visitor may see that they voted, and nothing about anyone else's votes.
drop policy if exists "Voters can read own upvotes" on report_upvotes;
create policy "Voters can read own upvotes"
  on report_upvotes for select
  to authenticated
  using ( user_id = auth.uid() );

-- No INSERT / UPDATE / DELETE policy on purpose: every write goes through the definer
-- function below, which pins user_id to auth.uid(). Taking the table privileges away as well
-- means a missing policy is not the only thing standing between a client and this table,
-- because Supabase grants new tables to anon and authenticated by default.
revoke all on public.report_upvotes from anon;
revoke all on public.report_upvotes from public;
grant select on public.report_upvotes to authenticated;

-- The return type changes from int to jsonb, and `create or replace function` cannot change
-- one, so the 0006 definition is dropped first. Its grants to `anon` disappear with it.
drop function if exists public.upvote_report(uuid);

create or replace function public.upvote_report(p_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows int;
  v_count int;
begin
  if v_uid is null then
    raise exception 'authentication required to upvote' using errcode = '42501';
  end if;

  insert into report_upvotes (report_id, user_id)
  values (p_report_id, v_uid)
  on conflict (report_id, user_id) do nothing;

  get diagnostics v_rows = row_count;

  if v_rows > 0 then
    update public.reports
       set upvotes = coalesce(upvotes, 0) + 1
     where id = p_report_id;
  end if;

  select coalesce(upvotes, 0) into v_count from public.reports where id = p_report_id;

  if v_count is null then
    raise exception 'report not found: %', p_report_id using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'upvotes', v_count,
    'alreadyVoted', v_rows = 0
  );
end
$$;

revoke all on function public.upvote_report(uuid) from public;
revoke all on function public.upvote_report(uuid) from anon;
grant execute on function public.upvote_report(uuid) to authenticated;

commit;

-- Verified as text by tests/migrations.test.ts, and against a live database by
-- supabase/verify_fixes.sql. Calling upvote_report() twice as the same user must return the
-- same "upvotes" value with "alreadyVoted" flipping from false to true.
