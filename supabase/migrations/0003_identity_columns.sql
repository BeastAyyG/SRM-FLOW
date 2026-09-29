-- 0003 — Columns the code already assumes, and a public-safe officer identity view
--
-- users.avatar_url is read by lib/types.ts:12 and selected by
-- app/actions/get-updates.ts:33, but is defined in no SQL file in this repo, so that
-- join can never resolve. reports.officer_id and reports.priority likewise arrive only
-- in the "PHASE 2" block of supabase_schema.sql, which 0001 deliberately does not repeat.

begin;

alter table users add column if not exists avatar_url text;
alter table reports add column if not exists officer_id uuid;
alter table reports add column if not exists priority text default 'NORMAL';

-- The public report timeline needs an officer's name and avatar, and nothing else.
--
-- This view is owned by the migration role and therefore reads past the
-- "Users can read own data" policy, which is exactly why its column list must stay at
-- these three columns: adding phone, xp, badges or role here would publish them to
-- anonymous visitors. Widening that policy instead would expose whole user rows.
create or replace view public.users_public as
  select id, name, avatar_url
  from users;

revoke all on public.users_public from public;
grant select on public.users_public to anon, authenticated;

commit;
