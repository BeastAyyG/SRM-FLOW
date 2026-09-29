-- 0001 — Baseline core tables and read policies (idempotent)
--
-- Supersedes the table/index/RLS sections of supabase_schema.sql, which uses bare
-- `create policy` and therefore fails on a second run. Every statement here is
-- re-runnable. Apply the files in this directory in ascending numeric order.
--
-- Write policies are deliberately NOT here: reports writes are owned by 0006,
-- comments by 0007, report_updates / report_assignments by 0008.

begin;

create table if not exists reports (
  id uuid default gen_random_uuid() primary key,
  user_id uuid,
  category text not null,
  severity int not null,
  description text,
  lat float not null,
  lng float not null,
  image_url text,
  image_hash text,
  status text default 'OPEN' check (status in ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
  upvotes int default 0,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_reports_image_hash on reports(image_hash);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  phone text unique,
  name text,
  xp int default 0,
  level int default 1,
  badges text[] default '{}',
  created_at timestamptz default now()
);

create table if not exists comments (
  id uuid default gen_random_uuid() primary key,
  report_id uuid references reports(id) on delete cascade not null,
  user_id uuid references users(id) on delete set null,
  user_name text default 'Anonymous',
  content text not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_comments_report_id on comments(report_id);

alter table reports enable row level security;
alter table users enable row level security;
alter table comments enable row level security;

-- A complaint's existence is public information on this app's own feed.
drop policy if exists "Public reports are viewable by everyone" on reports;
create policy "Public reports are viewable by everyone"
  on reports for select
  using ( true );

drop policy if exists "Comments are viewable by everyone" on comments;
create policy "Comments are viewable by everyone"
  on comments for select
  using ( true );

-- A user may read their own row. Officer display names are served to the public by
-- the users_public view in 0003, not by widening this policy.
drop policy if exists "Users can read own data" on users;
create policy "Users can read own data"
  on users for select
  using ( auth.uid() = id );

commit;
