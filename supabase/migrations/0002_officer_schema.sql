-- 0002 — Officer schema: role, assignments, updates (idempotent)
--
-- Supersedes supabase/migrations/20240131_officer_schema.sql, which is not runnable on
-- its own after 0001 because its `create policy` statements collide. Nothing else in the
-- repo defines users.role, report_assignments or report_updates, so applying only
-- supabase_schema.sql yields a console that cannot work.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role') then
    create type user_role as enum ('citizen', 'official', 'admin');
  end if;
end $$;

alter table users add column if not exists role user_role default 'citizen';

create table if not exists report_assignments (
  id uuid default gen_random_uuid() primary key,
  report_id uuid references reports(id) on delete cascade not null,
  officer_id uuid references users(id) on delete cascade not null,
  assigned_at timestamp with time zone default timezone('utc'::text, now()) not null,
  status text default 'ACTIVE' check (status in ('ACTIVE', 'COMPLETED', 'TRANSFERRED')),
  unique(report_id, officer_id)
);

create table if not exists report_updates (
  id uuid default gen_random_uuid() primary key,
  report_id uuid references reports(id) on delete cascade not null,
  officer_id uuid references users(id) on delete set null,
  image_url text,
  description text,
  type text default 'progress' check (type in ('progress', 'resolution', 'note')),
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_users_role on users(role);
create index if not exists idx_assignments_officer on report_assignments(officer_id);
create index if not exists idx_updates_report on report_updates(report_id);

alter table report_assignments enable row level security;
alter table report_updates enable row level security;

-- Reads of report_updates are governed by 0008, which must exclude internal notes.
drop policy if exists "Officials can view own assignments" on report_assignments;
create policy "Officials can view own assignments"
  on report_assignments for select
  using ( auth.uid() = officer_id );

drop policy if exists "Admins can view all assignments" on report_assignments;
create policy "Admins can view all assignments"
  on report_assignments for select
  using ( exists (select 1 from users where id = auth.uid() and role = 'admin') );

drop policy if exists "Officials can self-assign" on report_assignments;
create policy "Officials can self-assign"
  on report_assignments for insert
  with check (
    auth.uid() = officer_id
    and exists (select 1 from users where id = auth.uid() and role in ('official', 'admin'))
  );

drop policy if exists "Officials can post updates" on report_updates;
create policy "Officials can post updates"
  on report_updates for insert
  with check ( exists (select 1 from users where id = auth.uid() and role in ('official', 'admin')) );

commit;
