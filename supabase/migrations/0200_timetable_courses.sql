-- ============================================================================
-- Dhaal — Module 4: student timetable (SRM AP, Kattankulathur)
-- Migration 0200 — timetable storage
--
-- Scope: this module's own tables only. Nothing here touches `reports`, `users`,
-- `comments`, `report_updates` or any Lost & Found table. Migrations 0001-0099
-- and 0100-0199 belong to other workers; 0200-0299 belong to this one.
--
-- Idempotent: every statement is `if not exists` / `drop ... if exists` first,
-- and the whole file is one transaction.
--
-- Ownership model: a timetable row belongs to the *auth user* who captured it.
-- `auth.users` is referenced rather than the public `users` table, because
-- `users` has no rows in this project today and RLS everywhere else keys off
-- `auth.uid()`.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Helper: validate a weekly day set without a subquery in a CHECK.
--    IMMUTABLE so the constraint is cheap; Postgres forbids subqueries inline.
-- ----------------------------------------------------------------------------

create or replace function timetable_weekdays_are_valid(p_weekdays smallint[])
returns boolean
language sql
immutable
parallel safe
as $$
    select  p_weekdays is not null
        and array_length(p_weekdays, 1) between 1 and 7
        and array_ndims(p_weekdays) = 1
        and p_weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
        and coalesce(
                (select count(distinct d) from unnest(p_weekdays) as d),
                0
            ) = array_length(p_weekdays, 1);
$$;

comment on function timetable_weekdays_are_valid(smallint[]) is
    'CHECK helper: a weekday set is 1..7 values from 0..6 (Sunday=0), no duplicates.';

-- Narrow the default PUBLIC execute grant. `anon` is excluded: nothing on these
-- tables is writable without a signed-in owner, so no anonymous role ever needs
-- to evaluate the constraint.
revoke all on function timetable_weekdays_are_valid(smallint[]) from public;
grant execute on function timetable_weekdays_are_valid(smallint[]) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. timetable_courses — one row per weekly class, not per dated occurrence.
--    A Tuesday/Thursday lecture is a single row whose `weekdays` is {2,4}; the
--    dated occurrences are computed in `lib/timetable/occurrences.ts`.
-- ----------------------------------------------------------------------------

create table if not exists timetable_courses (
    id                  uuid primary key default gen_random_uuid(),
    owner_user_id       uuid not null references auth.users (id) on delete cascade,

    code                text not null default '' check (char_length(code) <= 32),
    name                text not null check (char_length(name) between 1 and 160),
    room                text not null default '' check (char_length(room) <= 80),
    faculty             text not null default '' check (char_length(faculty) <= 120),

    -- Sunday = 0 .. Saturday = 6, matching JS `Date#getDay`.
    weekdays            smallint[] not null check (timetable_weekdays_are_valid(weekdays)),

    start_time          time not null,
    end_time            time not null,
    term_start_date     date not null,
    term_end_date       date not null,

    kind                text not null default 'lecture'
                            check (kind in ('lecture', 'lab', 'tutorial')),
    -- Provenance is recorded so the UI can say "extracted, please review".
    -- No source is treated as authoritative: a human confirmed every row on save.
    source              text not null default 'manual'
                            check (source in ('gemini', 'ics', 'csv', 'manual', 'demo')),

    created_at          timestamptz not null default timezone('utc'::text, now()),
    updated_at          timestamptz not null default timezone('utc'::text, now()),

    -- A slot that ends at or before it starts would expand to nothing silently.
    constraint timetable_courses_slot_ordered check (end_time > start_time),
    -- `time` has no date component, so an overnight lab cannot be represented;
    -- reject rather than mis-expand.
    constraint timetable_courses_slot_reasonable check (end_time <= time '23:59:59'),
    constraint timetable_courses_term_ordered check (term_end_date >= term_start_date)
);

comment on table timetable_courses is
    'A student''s weekly classes. Module 4 (timetable -> Google Calendar). Occurrences are derived, never stored.';
comment on column timetable_courses.source is
    'How the row was captured. Presentation only — every row was confirmed by the student before insert.';

create index if not exists idx_timetable_courses_owner
    on timetable_courses (owner_user_id);

create index if not exists idx_timetable_courses_owner_term
    on timetable_courses (owner_user_id, term_start_date, term_end_date);

-- One student cannot store the same weekly slot twice. Rows with no code are
-- excluded so two blank-code courses can coexist until the student names them.
create unique index if not exists uq_timetable_courses_slot
    on timetable_courses (owner_user_id, code, start_time, weekdays)
    where code <> '';

-- ----------------------------------------------------------------------------
-- 3. timetable_course_sync — the sync record per course per provider.
--    `google_event_id` is what makes a second sync an update instead of a
--    duplicate, and what lets disconnect delete exactly our own events.
-- ----------------------------------------------------------------------------

create table if not exists timetable_course_sync (
    course_id           uuid not null references timetable_courses (id) on delete cascade,
    provider            text not null default 'google' check (provider = 'google'),

    google_event_id     text,
    calendar_id         text not null default 'primary',
    -- Signature of the exact fields last pushed. Unchanged signature => skip.
    content_signature   text,
    status              text not null default 'pending'
                            check (status in ('pending', 'synced', 'error', 'removed')),
    last_synced_at      timestamptz,
    -- Student-readable, never a raw provider response body.
    error               text check (error is null or char_length(error) <= 500),
    created_at          timestamptz not null default timezone('utc'::text, now()),
    updated_at          timestamptz not null default timezone('utc'::text, now()),

    primary key (course_id, provider)
);

comment on table timetable_course_sync is
    'Provider-side identity of each synced class event. Idempotency anchor for the sync.';

-- Two courses must never claim the same Google event: that would let one delete
-- silently remove another's event.
create unique index if not exists uq_timetable_course_sync_event
    on timetable_course_sync (provider, google_event_id)
    where google_event_id is not null;

create index if not exists idx_timetable_course_sync_provider
    on timetable_course_sync (provider, status);

-- ----------------------------------------------------------------------------
-- 4. timetable_settings — per-student defaults for the capture step.
--    A campus grid almost never carries term dates, so the student supplies the
--    window once and every capture path fills it in.
-- ----------------------------------------------------------------------------

create table if not exists timetable_settings (
    owner_user_id       uuid primary key references auth.users (id) on delete cascade,
    default_term_start  date,
    default_term_end    date,
    -- Where to write. Kept here (not on the credential row) so it survives a disconnect.
    target_calendar_id  text not null default 'primary',
    updated_at          timestamptz not null default timezone('utc'::text, now()),

    constraint timetable_settings_term_ordered
        check (default_term_start is null or default_term_end is null or default_term_end >= default_term_start)
);

-- ----------------------------------------------------------------------------
-- 5. `updated_at` maintenance.
-- ----------------------------------------------------------------------------

create or replace function timetable_touch_updated_at()
returns trigger
language plpgsql
volatile
parallel safe
set search_path = public, pg_temp
as $$
begin
    new.updated_at := timezone('utc'::text, now());
    return new;
end;
$$;

revoke all on function timetable_touch_updated_at() from public;

drop trigger if exists trg_timetable_courses_updated_at on timetable_courses;
create trigger trg_timetable_courses_updated_at
    before update on timetable_courses
    for each row execute function timetable_touch_updated_at();

drop trigger if exists trg_timetable_course_sync_updated_at on timetable_course_sync;
create trigger trg_timetable_course_sync_updated_at
    before update on timetable_course_sync
    for each row execute function timetable_touch_updated_at();

drop trigger if exists trg_timetable_settings_updated_at on timetable_settings;
create trigger trg_timetable_settings_updated_at
    before update on timetable_settings
    for each row execute function timetable_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Ownership predicate.
--    A SECURITY DEFINER function so the child table can ask "does this caller
--    own the parent course?" without its policy recursing into RLS on
--    `timetable_courses` (which would itself be filtered by the same policy).
--    It takes the row's value as an argument and compares it to `auth.uid()`;
--    it is not a token check and holds no capability of its own.
-- ----------------------------------------------------------------------------

create or replace function timetable_owns_course(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from timetable_courses c
        where c.id = p_course_id
          and c.owner_user_id = auth.uid()
    );
$$;

comment on function timetable_owns_course(uuid) is
    'RLS helper: true when the current auth user owns the given course row.';

revoke all on function timetable_owns_course(uuid) from public;
grant execute on function timetable_owns_course(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Row Level Security. Owner-only, everywhere. One student must never be able
--    to read another's timetable.
-- ----------------------------------------------------------------------------

alter table timetable_courses enable row level security;
alter table timetable_course_sync enable row level security;
alter table timetable_settings enable row level security;

-- courses -------------------------------------------------------------------

drop policy if exists "timetable_courses_select_own" on timetable_courses;
create policy "timetable_courses_select_own"
    on timetable_courses for select
    to authenticated
    using (owner_user_id = auth.uid());

drop policy if exists "timetable_courses_insert_own" on timetable_courses;
create policy "timetable_courses_insert_own"
    on timetable_courses for insert
    to authenticated
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_courses_update_own" on timetable_courses;
create policy "timetable_courses_update_own"
    on timetable_courses for update
    to authenticated
    using (owner_user_id = auth.uid())
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_courses_delete_own" on timetable_courses;
create policy "timetable_courses_delete_own"
    on timetable_courses for delete
    to authenticated
    using (owner_user_id = auth.uid());

-- sync records --------------------------------------------------------------

drop policy if exists "timetable_course_sync_select_own" on timetable_course_sync;
create policy "timetable_course_sync_select_own"
    on timetable_course_sync for select
    to authenticated
    using (timetable_owns_course(course_id));

drop policy if exists "timetable_course_sync_insert_own" on timetable_course_sync;
create policy "timetable_course_sync_insert_own"
    on timetable_course_sync for insert
    to authenticated
    with check (timetable_owns_course(course_id));

drop policy if exists "timetable_course_sync_update_own" on timetable_course_sync;
create policy "timetable_course_sync_update_own"
    on timetable_course_sync for update
    to authenticated
    using (timetable_owns_course(course_id))
    with check (timetable_owns_course(course_id));

drop policy if exists "timetable_course_sync_delete_own" on timetable_course_sync;
create policy "timetable_course_sync_delete_own"
    on timetable_course_sync for delete
    to authenticated
    using (timetable_owns_course(course_id));

-- settings ------------------------------------------------------------------

drop policy if exists "timetable_settings_select_own" on timetable_settings;
create policy "timetable_settings_select_own"
    on timetable_settings for select
    to authenticated
    using (owner_user_id = auth.uid());

drop policy if exists "timetable_settings_upsert_own" on timetable_settings;
create policy "timetable_settings_upsert_own"
    on timetable_settings for insert
    to authenticated
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_settings_update_own" on timetable_settings;
create policy "timetable_settings_update_own"
    on timetable_settings for update
    to authenticated
    using (owner_user_id = auth.uid())
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_settings_delete_own" on timetable_settings;
create policy "timetable_settings_delete_own"
    on timetable_settings for delete
    to authenticated
    using (owner_user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 8. Privileges. Supabase grants the `public` role generously by default; these
--    tables are private student data, so `public` and `anon` get nothing and
--    `authenticated` gets exactly the four DML verbs it needs. No REFERENCES,
--    no TRIGGER from client roles.
-- ----------------------------------------------------------------------------

revoke all on table timetable_courses from public, anon;
revoke all on table timetable_course_sync from public, anon;
revoke all on table timetable_settings from public, anon;

grant select, insert, update, delete on table timetable_courses to authenticated;
grant select, insert, update, delete on table timetable_course_sync to authenticated;
grant select, insert, update, delete on table timetable_settings to authenticated;

commit;
