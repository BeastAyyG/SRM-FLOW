-- 0004 — F11: create a public.users row for every auth user
--
-- ROOT BLOCKER. Nothing in this repo ever inserted a public.users row — no trigger, no
-- insert, no backfill — while:
--   * middleware.ts:67-77 reads users.role with .single(), so zero rows raises PGRST116,
--     `error` becomes truthy and every authenticated session is redirected off /officer;
--   * report_assignments.officer_id and report_updates.officer_id both reference
--     users(id), so claiming a report and posting an update fail at the constraint level
--     independently of any RLS policy.
--
-- After this file, signing in produces a citizen row, and the officer console can be
-- reached by an account promoted with the statement in 0005's header note.

begin;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, phone, name, role)
  values (
    new.id,
    new.phone,
    coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), new.phone),
    'citizen'
  )
  on conflict (id) do nothing;
  return new;
end
$$;

-- A definer function's EXECUTE grant defaults to PUBLIC, so without this any
-- authenticated user could call it directly and mint rows.
revoke all on function public.handle_new_user() from public;
revoke all on function public.handle_new_user() from authenticated;
revoke all on function public.handle_new_user() from anon;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill accounts that already exist, since the trigger only fires on future inserts.
insert into public.users (id, phone, name, role)
select
  au.id,
  au.phone,
  coalesce(nullif(au.raw_user_meta_data ->> 'name', ''), au.phone),
  'citizen'
from auth.users au
where not exists (select 1 from public.users u where u.id = au.id)
on conflict (id) do nothing;

commit;

-- Verify with:
--   select count(*) from auth.users au
--     left join public.users u on u.id = au.id where u.id is null;
-- which must return 0.
