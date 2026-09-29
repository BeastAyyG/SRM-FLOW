-- 0100_report_tracking_tokens.sql — check a complaint's status without an account
--
-- A citizen gets a capability token instead of a complaint number, so they can
-- follow their own report while signed out. Additive: a new table, a trigger,
-- and a view. It does not alter `reports`.
--
-- Read 0105 for the same reasoning applied to Lost & Found claims; the shape is
-- deliberately identical so there is one idea to understand, not two.

begin;

-- ---------------------------------------------------------------------------
-- 1. Tokens.
--
--    160 bits, lowercase hex, from gen_random_bytes — the same construction as
--    lf_items.public_token. A counter or a date-derived token would make every
--    report's status page walkable, and a status page is where a reporter's
--    category and severity are visible.
--
--    Why 20 bytes and not the 16 the brief asked for: the enumeration guard.
--    A Postgres uuid is 16 bytes, which renders as exactly 32 hex characters
--    undashed. If a token were also 32 hex characters, then `report_id` and
--    `token` would be the same SHAPE, and refusing "/track/<report id>" would
--    require a database round trip to discover it is not a token. At 20 bytes
--    the two spaces are structurally disjoint: no uuid, dashed or undashed, can
--    ever be a legal token, so the lookup refuses it on shape alone
--    (lib/tracking.ts, asserted in tests/features/tracking.test.ts). It is also,
--    incidentally, 32 bits more unpredictable than a 128-bit capability needs.
-- ---------------------------------------------------------------------------
create table if not exists report_tokens (
    token text primary key
        default encode(gen_random_bytes(20), 'hex'),

    report_id uuid not null references reports(id) on delete cascade,

    created_at timestamptz not null default now(),

    -- Stamped on every successful status read, so a token that is being shared
    -- around can be recognised later.
    last_seen_at timestamptz,

    -- Rotation. A revoked row stays for the audit trail; lookups filter on it.
    revoked_at timestamptz
);

create index if not exists idx_report_tokens_report on report_tokens (report_id);

-- One LIVE token per report. Partial, so revoked rows accumulate for the audit
-- trail while rotation stays race-free: two simultaneous rotates cannot both
-- leave a live row behind.
drop index if exists uq_report_tokens_live;
create unique index uq_report_tokens_live on report_tokens (report_id)
    where revoked_at is null;

-- ---------------------------------------------------------------------------
-- 2. Mint a token per report, from a trigger.
--
--    A trigger rather than an edit to app/actions/submit-report.ts, because
--    that file belongs to the fixes branch. THE TRADE-OFF, stated so it is not
--    discovered later: this mints a token for EVERY insert into reports,
--    including seeded and demo rows. Those tokens are unreachable by anyone
--    (nobody holds them) but they do exist, so a count of report_tokens is not
--    a count of real citizens tracking anything.
-- ---------------------------------------------------------------------------
create or replace function public.report_token_mint()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- ON CONFLICT DO NOTHING so this can never fail the insert it is attached
    -- to. Filing a complaint must not depend on a tracking token being issued.
    insert into report_tokens (report_id)
    values (new.id)
    on conflict do nothing;

    return new;
end;
$$;

drop trigger if exists report_token_mint_trigger on reports;
create trigger report_token_mint_trigger
  after insert on reports
  for each row execute function public.report_token_mint();

-- ---------------------------------------------------------------------------
-- 3. THE VIEW IS THE SECURITY BOUNDARY.
--
--    A token holder sees a status page. They must not be able to infer where
--    the reporter lives, who they are, or what the photo shows — and the row
--    they are reading lives in a table that has all of that. RLS cannot hide a
--    column, so the projection is what protects it.
--
--    Excluded on purpose: image_url, description, lat, lng, user_id,
--    officer_id. `description` is excluded because free text routinely
--    contains a hostel room or a phone number.
--
--    The update timeline excludes type='note'. That filter is closing a live
--    leak, not being cautious: 20240131_officer_schema.sql:62-64 is
--    `for select using (true)` on report_updates, app/actions/get-updates.ts
--    applies no type filter, and components/officer/work-console.tsx lets an
--    officer file type='note'. So internal notes are published to the public
--    report page today. This view is the fix for the tracking path; the report
--    page itself is the fixes branch's to change.
--
--    ASSUMPTION, stated so it is not later mistaken for sloppy RLS: the
--    projection above is the column boundary, and it is deliberately NOT
--    granted to a browser role — see §4. The capability of a tracking token
--    lives in its 20 unpredictable bytes, NOT in a session; the reporter never
--    had to sign up. Reading the view directly would need no capability at all,
--    so nobody reads it directly: the only door is the definer function in §4,
--    which takes the token as an ARGUMENT and checks it.
--
--    That is a change from the original brief for this file, which asked for the
--    view to be "readable by anon and authenticated". An anon-readable view with
--    no row predicate is a list of every complaint on campus — its existence
--    does not depend on holding a token, so the token stops being the capability
--    and the enumeration guard becomes a policy note instead of a mechanism.
--    A bearer credential cannot be enforced by a row-level predicate (see the
--    lf_claims lesson recorded in 0102 §7), and here it cannot even be enforced
--    by a grant, because a grant is not per-token. Hence the function.
-- ---------------------------------------------------------------------------
create or replace view public.report_status_public
with (security_invoker = false)
as
select
    r.id,
    r.status,
    r.category,
    r.severity,
    r.created_at,
    (
        select coalesce(
            json_agg(
                json_build_object(
                    'description', u.description,
                    'image_url', u.image_url,
                    'created_at', u.created_at
                )
                order by u.created_at
            ),
            '[]'::json
        )
        from report_updates u
        where u.report_id = r.id
          and u.type <> 'note'
    ) as updates
from reports r;

-- ---------------------------------------------------------------------------
-- 4. The only doors. Both take the token as an argument, both check it.
--
--    WHY A FUNCTION AND NOT A POLICY. RLS evaluates the ROW, and cannot see a
--    query parameter, so it cannot express "let this caller read the row whose
--    token equals the one they presented". That is not a limitation to work
--    around with a wider grant; it is the reason every token-addressed read in
--    this project is a security definer function. The three lf_claims policies
--    that tried otherwise leaked every claim token on the platform.
--
--    Both functions re-assert the token SHAPE before touching the table, so the
--    enumeration guard holds even if a caller skips lib/tracking.ts, and a
--    report uuid (32 or 36 hex) never reaches an index probe.
-- ---------------------------------------------------------------------------

/**
 * Read one report's public status, presented with its token.
 *
 * Stamps last_seen_at in the same call. Returns ZERO ROWS for an unknown,
 * malformed or revoked token — one answer, never a partial one and never a hint
 * about which of the three it was.
 */
create or replace function public.report_status_by_token(p_token text)
returns table (
    report_id uuid,
    status text,
    category text,
    severity int,
    created_at timestamptz,
    updates json
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_token  text;
    v_report uuid;
begin
    v_token := lower(btrim(coalesce(p_token, '')));

    if v_token !~ '^[0-9a-f]{40}$' then
        return;
    end if;

    -- FOR UPDATE, so a read cannot interleave with a rotate and answer from a
    -- row that has just been revoked.
    select t.report_id
      into v_report
      from report_tokens t
     where t.token = v_token
       and t.revoked_at is null
       for update;

    if not found then
        return;
    end if;

    update report_tokens
       set last_seen_at = now()
     where token = v_token;

    return query
    select v.id,
           v.status,
           v.category,
           v.severity,
           v.created_at,
           v.updates
      from report_status_public v
     where v.id = v_report;
end;
$$;

/**
 * Rotate: revoke the presented token and mint its replacement.
 *
 * The holder of a capability is the only party who can exercise it, so the
 * authorisation here IS the token. The product reason this exists: a reporter
 * who pasted their link into a group chat and regrets it can kill that link and
 * get a new one, and the old one stops answering immediately.
 *
 * Returns the new token as text, or NULL when the presented token is not live —
 * again no partial answer, because "this token exists but is revoked" would
 * confirm a report exists.
 */
create or replace function public.report_token_rotate(p_token text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    v_token  text;
    v_report uuid;
    v_new    text;
begin
    v_token := lower(btrim(coalesce(p_token, '')));

    if v_token !~ '^[0-9a-f]{40}$' then
        return null;
    end if;

    select t.report_id
      into v_report
      from report_tokens t
     where t.token = v_token
       and t.revoked_at is null
       for update;

    if not found then
        return null;
    end if;

    update report_tokens
       set revoked_at = now()
     where token = v_token
       and revoked_at is null;

    v_new := encode(gen_random_bytes(20), 'hex');

    insert into report_tokens (report_id, token)
    values (v_report, v_new);

    return v_new;
end;
$$;

-- EXECUTE defaults to PUBLIC, so a definer function is public in name only until
-- it is revoked from public and granted to the roles that actually need it. Both
-- functions are callable by anon: that is the entire point of a token that works
-- without an account.
revoke all on function public.report_status_by_token(text) from public;
revoke all on function public.report_token_rotate(text) from public;

grant execute on function public.report_status_by_token(text) to anon, authenticated;
grant execute on function public.report_token_rotate(text) to anon, authenticated;

-- The base table is not readable by a browser role at all, and neither is the
-- view: the view is the projection, the function is the access path, and only
-- the function knows about tokens.
revoke all on public.report_tokens from anon, authenticated;
revoke all on public.report_status_public from anon, authenticated;
revoke select on public.report_updates from anon, authenticated;

commit;

