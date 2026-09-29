-- ============================================================================
-- Dhaal — Module 4: student timetable
-- Migration 0201 — Google Calendar connection, and where the tokens live
--
-- Two tables, deliberately split:
--
--   timetable_google_connections  client-readable status for the consent and
--                                 disconnect screens. Contains no secret.
--   timetable_google_credentials  access/refresh tokens. Reachable ONLY through
--                                 the SECURITY DEFINER functions at the bottom,
--                                 which (a) compare auth.uid() to the owner and
--                                 (b) require a server-minted capability nonce.
--
-- Why the nonce: RLS authorises a row, not a request. A bearer token stored in a
-- row that the same row's owner can `select` is still a token a piece of injected
-- script can `select`, because it is inside that owner's own session. So the
-- credential table has NO policies at all — direct access is denied to every
-- client role — and the read path must present a nonce the server holds in an
-- HttpOnly cookie. The check happens in code, in a definer function that takes
-- the value as an argument, exactly as the security rules for this module
-- require. `execute` defaults to PUBLIC on functions, so every function here is
-- revoked from public and granted narrowly.
--
-- Tokens are NOT encrypted at rest: this deployment has no KMS and no
-- application secret to derive one from (see README note in the module commit).
-- That limit is stated rather than papered over.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Connection status. Safe to hand to a client component.
-- ----------------------------------------------------------------------------

create table if not exists timetable_google_connections (
    owner_user_id       uuid primary key references auth.users (id) on delete cascade,
    provider            text not null default 'google' check (provider = 'google'),

    -- Which calendar we write to, and its human label, so the consent screen can
    -- say plainly where the events are going.
    calendar_id         text not null default 'primary',
    calendar_label      text not null default '' check (char_length(calendar_label) <= 200),
    -- The scopes actually granted, for display. Never inferred from the token.
    granted_scopes      text not null default '',
    status              text not null default 'connected'
                            check (status in ('connected', 'revoked', 'error')),
    connected_at        timestamptz not null default timezone('utc'::text, now()),
    last_refreshed_at   timestamptz,
    updated_at          timestamptz not null default timezone('utc'::text, now())
);

comment on table timetable_google_connections is
    'Non-secret Google Calendar connection state for one student.';

create index if not exists idx_timetable_google_connections_status
    on timetable_google_connections (status);

alter table timetable_google_connections enable row level security;

drop policy if exists "timetable_google_connections_select_own" on timetable_google_connections;
create policy "timetable_google_connections_select_own"
    on timetable_google_connections for select
    to authenticated
    using (owner_user_id = auth.uid());

drop policy if exists "timetable_google_connections_upsert_own" on timetable_google_connections;
create policy "timetable_google_connections_upsert_own"
    on timetable_google_connections for insert
    to authenticated
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_google_connections_update_own" on timetable_google_connections;
create policy "timetable_google_connections_update_own"
    on timetable_google_connections for update
    to authenticated
    using (owner_user_id = auth.uid())
    with check (owner_user_id = auth.uid());

drop policy if exists "timetable_google_connections_delete_own" on timetable_google_connections;
create policy "timetable_google_connections_delete_own"
    on timetable_google_connections for delete
    to authenticated
    using (owner_user_id = auth.uid());

revoke all on table timetable_google_connections from public, anon;
grant select, insert, update, delete on table timetable_google_connections to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Credentials. No policies: with RLS enabled and no permissive policy, every
--    direct read/write by `authenticated` or `anon` returns zero rows / is
--    rejected. Only the definer functions below can touch it.
-- ----------------------------------------------------------------------------

create table if not exists timetable_google_credentials (
    owner_user_id       uuid primary key references auth.users (id) on delete cascade,

    access_token        text not null,
    -- Google only returns a refresh token on the first consent, so a reconnect
    -- without one must keep the existing value rather than null it out.
    refresh_token       text,
    access_expires_at   timestamptz,
    -- SHA-256 of the server-minted nonce. The raw nonce is never stored.
    nonce_hash          text not null,
    -- Was a refresh token ever issued? Distinguishes "not yet" from "lost".
    has_refresh_token   boolean not null default false,
    updated_at          timestamptz not null default timezone('utc'::text, now()),

    constraint timetable_google_credentials_nonce_shape
        check (nonce_hash ~* '^[0-9a-f]{64}$')
);

comment on table timetable_google_credentials is
    'Google access/refresh tokens. Not directly readable by any client role; see timetable_google_credential_* functions.';
comment on column timetable_google_credentials.nonce_hash is
    'SHA-256 of the capability nonce held in an HttpOnly cookie. Proves the caller is our server, which RLS cannot express.';

alter table timetable_google_credentials enable row level security;

revoke all on table timetable_google_credentials from public, anon, authenticated;
grant select, insert, update, delete on table timetable_google_credentials to service_role;

-- ----------------------------------------------------------------------------
-- 3. The only ways in.
-- ----------------------------------------------------------------------------

-- 3a. Store (or rotate) tokens on a successful exchange or refresh.
--     First write establishes the nonce; a later write must present the same
--     nonce, otherwise a forged call could overwrite a student's credential row
--     and learn the shape of it. Returns false when rejected.
create or replace function timetable_google_credential_store(
    p_owner uuid,
    p_nonce text,
    p_access_token text,
    p_refresh_token text,
    p_access_expires_at timestamptz
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    v_nonce_hash text := encode(sha256(convert_to(coalesce(p_nonce, ''), 'UTF8')), 'hex');
    v_existing timetable_google_credentials%rowtype;
begin
    if auth.uid() is null or auth.uid() <> p_owner then
        return false;
    end if;
    if p_access_token is null or length(trim(p_access_token)) = 0 then
        return false;
    end if;
    if coalesce(p_nonce, '') = '' then
        return false;
    end if;

    select * into v_existing from timetable_google_credentials where owner_user_id = p_owner;

    if found then
        if v_existing.nonce_hash <> v_nonce_hash then
            -- Wrong nonce: reject and leave the stored token untouched.
            return false;
        end if;

        update timetable_google_credentials
            set access_token = p_access_token,
                -- Google omits refresh_token on a refresh; never erase the one we have.
                refresh_token = coalesce(p_refresh_token, timetable_google_credentials.refresh_token),
                has_refresh_token = has_refresh_token or (p_refresh_token is not null and p_refresh_token <> ''),
                access_expires_at = p_access_expires_at,
                updated_at = timezone('utc'::text, now())
            where owner_user_id = p_owner;
        return true;
    end if;

    insert into timetable_google_credentials (
        owner_user_id, access_token, refresh_token, access_expires_at, nonce_hash, has_refresh_token
    ) values (
        p_owner,
        p_access_token,
        nullif(coalesce(p_refresh_token, ''), ''),
        p_access_expires_at,
        v_nonce_hash,
        coalesce(p_refresh_token, '') <> ''
    );
    return true;
end;
$$;

-- 3b. Read tokens. Returns the row the server needs, or NULL when the caller is
--     not the owner or cannot present the nonce. Never used by a client path.
create or replace function timetable_google_credential_reveal(
    p_owner uuid,
    p_nonce text
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select case
        when auth.uid() is null or auth.uid() <> p_owner then null
        when coalesce(p_nonce, '') = '' then null
        else to_jsonb(t)
    end
    from (
        select c.access_token,
               c.refresh_token,
               c.access_expires_at,
               c.has_refresh_token,
               c.updated_at
        from timetable_google_credentials c
        where c.owner_user_id = p_owner
          and c.nonce_hash = encode(sha256(convert_to(p_nonce, 'UTF8')), 'hex')
    ) t;
$$;

-- 3c. Forget. One call for disconnect: removes the tokens and returns the event
--     ids we created, so the caller can delete them on Google and then drop the
--     sync rows. Everything is scoped to the caller's own owner id.
create or replace function timetable_google_credential_forget(p_owner uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    v_events jsonb;
    v_credential_rows integer;
begin
    if auth.uid() is null or auth.uid() <> p_owner then
        return jsonb_build_object('ok', false, 'events', '[]'::jsonb);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'courseId', s.course_id,
               'eventId', s.google_event_id,
               'calendarId', s.calendar_id
           )), '[]'::jsonb)
        into v_events
    from timetable_course_sync s
    join timetable_courses c on c.id = s.course_id
    where c.owner_user_id = p_owner
      and s.provider = 'google'
      and s.google_event_id is not null;

    delete from timetable_google_credentials where owner_user_id = p_owner;
    get diagnostics v_credential_rows = row_count;

    delete from timetable_google_connections where owner_user_id = p_owner;

    update timetable_course_sync s
        set google_event_id = null,
            content_signature = null,
            status = 'pending',
            error = null,
            last_synced_at = null,
            updated_at = timezone('utc'::text, now())
    where s.provider = 'google'
      and exists (select 1 from timetable_courses c where c.id = s.course_id and c.owner_user_id = p_owner);

    return jsonb_build_object(
        'ok', true,
        'events', v_events,
        'credentialsCleared', v_credential_rows > 0
    );
end;
$$;

-- 3d. Mark the *status* row after a refresh or a provider-side revocation.
create or replace function timetable_google_connection_touch(
    p_owner uuid,
    p_status text,
    p_refreshed boolean default false
)
returns boolean
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
    update timetable_google_connections c
        set status = case when p_status in ('connected', 'revoked', 'error') then p_status else c.status end,
            last_refreshed_at = case when p_refreshed then timezone('utc'::text, now()) else c.last_refreshed_at end,
            updated_at = timezone('utc'::text, now())
    where c.owner_user_id = p_owner
      and auth.uid() is not null
      and auth.uid() = p_owner
      and exists (select 1 from timetable_google_credentials g where g.owner_user_id = p_owner)
    returning true;
$$;

-- ----------------------------------------------------------------------------
-- 4. `updated_at` trigger on the credential row.
-- ----------------------------------------------------------------------------

drop trigger if exists trg_timetable_google_credentials_updated_at on timetable_google_credentials;
create trigger trg_timetable_google_credentials_updated_at
    before update on timetable_google_credentials
    for each row execute function timetable_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Function privileges. `execute` is granted to PUBLIC by default, so it is
--    revoked first and then given only to the role the server code runs as.
--    `anon` is excluded on purpose: no signed-in user means no owner to match.
-- ----------------------------------------------------------------------------

revoke all on function timetable_google_credential_store(uuid, text, text, text, timestamptz) from public, anon;
revoke all on function timetable_google_credential_reveal(uuid, text) from public, anon;
revoke all on function timetable_google_credential_forget(uuid) from public, anon;
revoke all on function timetable_google_connection_touch(uuid, text, boolean) from public, anon;

grant execute on function timetable_google_credential_store(uuid, text, text, timestamptz) to authenticated;
grant execute on function timetable_google_credential_reveal(uuid, text) to authenticated;
grant execute on function timetable_google_credential_forget(uuid) to authenticated;
grant execute on function timetable_google_connection_touch(uuid, text, boolean) to authenticated;

commit;
