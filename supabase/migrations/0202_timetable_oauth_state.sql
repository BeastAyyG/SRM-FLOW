-- ============================================================================
-- Dhaal — Module 4: student timetable
-- Migration 0202 — OAuth 2.0 authorization-code state + PKCE store
--
-- The `state` parameter is the anti-CSRF defence for the callback, and the PKCE
-- verifier is what stops an intercepted code being redeemed elsewhere. Both are
-- single-use and short-lived, and both must be checked against the value the
-- *request* carries.
--
-- RLS cannot express that: a policy sees the row, never the request. Matching a
-- presented secret with a row column would also mean a SELECT policy keyed on
-- the secret, which leaks existence to anyone guessing values. So the store has
-- NO policies (direct client access returns nothing) and redemption happens in
-- one SECURITY DEFINER function that takes the presented value as an argument,
-- compares hashes, enforces expiry and single use, and confirms auth.uid() is
-- the student who started the flow.
--
-- `state` itself is stored hashed: it travels through Google and therefore
-- through browser history and possibly a Referer header.
-- ============================================================================

begin;

create table if not exists timetable_oauth_states (
    id                  uuid primary key default gen_random_uuid(),
    owner_user_id       uuid not null references auth.users (id) on delete cascade,

    -- SHA-256 of the state string handed to Google. Raw value never stored.
    state_hash          text not null unique check (state_hash ~* '^[0-9a-f]{64}$'),
    -- PKCE verifier (RFC 7636, 43..128 chars of [A-Za-z0-9\-._~]).
    code_verifier       text not null check (char_length(code_verifier) between 43 and 128),
    -- Pinned so the token exchange must use the same redirect URI it authorised.
    redirect_uri        text not null check (char_length(redirect_uri) <= 500),

    expires_at          timestamptz not null,
    consumed_at         timestamptz,
    created_at          timestamptz not null default timezone('utc'::text, now()),

    constraint timetable_oauth_states_lifetime_sane
        check (expires_at > created_at - interval '1 minute')
);

comment on table timetable_oauth_states is
    'Single-use OAuth state + PKCE verifier store for the timetable Google connection.';
comment on column timetable_oauth_states.state_hash is
    'SHA-256 of the state value. The value appears in a URL, so it is not stored in the clear.';

create index if not exists idx_timetable_oauth_states_owner
    on timetable_oauth_states (owner_user_id, expires_at);

create index if not exists idx_timetable_oauth_states_expiry
    on timetable_oauth_states (expires_at)
    where consumed_at is null;

alter table timetable_oauth_states enable row level security;

-- No policies at all: with RLS on and nothing permissive, `authenticated` and
-- `anon` can neither see nor write. The server role is `authenticated` too, so
-- even it goes through the definer functions below.
revoke all on table timetable_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on table timetable_oauth_states to service_role;

-- ----------------------------------------------------------------------------
-- 1. Begin a flow: pin a state hash + verifier for this student.
--    Also sweeps rows that expired more than an hour ago, so the table cannot
--    grow without bound in the absence of a cron job (this app has none).
-- ----------------------------------------------------------------------------

create or replace function timetable_oauth_state_begin(
    p_owner uuid,
    p_state_hash text,
    p_code_verifier text,
    p_redirect_uri text,
    p_ttl_seconds integer default 600
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
    if auth.uid() is null or auth.uid() <> p_owner then
        return false;
    end if;
    if p_state_hash !~* '^[0-9a-f]{64}$'
        or char_length(coalesce(p_code_verifier, '')) not between 43 and 128
        or coalesce(p_redirect_uri, '') = ''
        or coalesce(p_ttl_seconds, 0) < 60
        or coalesce(p_ttl_seconds, 0) > 3600 then
        return false;
    end if;

    delete from timetable_oauth_states
    where expires_at < timezone('utc'::text, now()) - interval '1 hour';

    -- One live attempt per student: a second connect replaces the first, which
    -- also means an abandoned flow cannot be completed later by a stale link.
    delete from timetable_oauth_states
    where owner_user_id = p_owner and consumed_at is null;

    insert into timetable_oauth_states (
        owner_user_id, state_hash, code_verifier, redirect_uri, expires_at
    ) values (
        p_owner,
        lower(p_state_hash),
        p_code_verifier,
        p_redirect_uri,
        timezone('utc'::text, now()) + make_interval(secs => p_ttl_seconds)
    );
    return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Redeem a state on the callback.
--    Returns the verifier and redirect URI, or NULL for every rejection case:
--    unknown state, expired, already consumed, or a different student's session.
--    Consumption is a conditional UPDATE, so two concurrent callbacks with the
--    same state cannot both succeed.
-- ----------------------------------------------------------------------------

create or replace function timetable_oauth_state_redeem(p_state text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    v_hash text := encode(sha256(convert_to(coalesce(p_state, ''), 'UTF8')), 'hex');
    v_row record;
begin
    if auth.uid() is null then
        return null;
    end if;
    if coalesce(p_state, '') = '' then
        return null;
    end if;

    update timetable_oauth_states
        set consumed_at = timezone('utc'::text, now())
    where state_hash = v_hash
      and owner_user_id = auth.uid()
      and consumed_at is null
      and expires_at > timezone('utc'::text, now())
    returning code_verifier, redirect_uri, expires_at
    into v_row;

    if not found then
        return null;
    end if;

    return jsonb_build_object(
        'codeVerifier', v_row.code_verifier,
        'redirectUri', v_row.redirect_uri,
        'expiresAt', v_row.expires_at
    );
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Abandon a pending flow (disconnect, or the user backing out mid-consent).
-- ----------------------------------------------------------------------------

create or replace function timetable_oauth_state_cancel(p_owner uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    v_count integer;
begin
    if auth.uid() is null or auth.uid() <> p_owner then
        return 0;
    end if;

    delete from timetable_oauth_states where owner_user_id = p_owner;
    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Function privileges: `execute` defaults to PUBLIC, so revoke then grant to
--    the one role that needs it.
-- ----------------------------------------------------------------------------

revoke all on function timetable_oauth_state_begin(uuid, text, text, text, integer) from public, anon;
revoke all on function timetable_oauth_state_redeem(text) from public, anon;
revoke all on function timetable_oauth_state_cancel(uuid) from public, anon;

grant execute on function timetable_oauth_state_begin(uuid, text, text, text, integer) to authenticated;
grant execute on function timetable_oauth_state_redeem(text) to authenticated;
grant execute on function timetable_oauth_state_cancel(uuid) to authenticated;

commit;
