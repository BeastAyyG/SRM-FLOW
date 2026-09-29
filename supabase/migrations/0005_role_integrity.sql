-- 0005 — Block self-escalation to officer
--
-- supabase_schema.sql:65 grants "Users can update own data" with
-- `using ( auth.uid() = id )` and no WITH CHECK on the new values. Because `role` lives
-- on that same table (0002), any signed-in user could set their own role to 'official'
-- in one authenticated update — app/dev/page.tsx:29-30 says as much in its own comment
-- ("In PROD, this column should be protected from self-update!").
--
-- RLS predicates cannot see which column changed, so this is enforced by a trigger.
-- Inside a user request auth.uid() resolves; from the SQL Editor or a service-role
-- connection it is null, which is the trusted path.
--
-- Promote the officer with:
--   update public.users set role = 'official' where phone = '+91...';

begin;

create or replace function public.guard_users_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null then
    raise exception 'users.role may only be changed from a trusted context';
  end if;
  return new;
end
$$;

revoke all on function public.guard_users_role_change() from public;
revoke all on function public.guard_users_role_change() from authenticated;
revoke all on function public.guard_users_role_change() from anon;

drop trigger if exists guard_users_role_change on public.users;
create trigger guard_users_role_change
  before update on public.users
  for each row execute function public.guard_users_role_change();

commit;
