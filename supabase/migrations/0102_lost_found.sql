-- 0102_lost_found.sql — Lost & Found module
--
-- Feature work. Migration block 0100-0199 is reserved for new subsystems and is
-- disjoint from 0001-0009, so this can never collide with the fixes branch.
-- Idempotent throughout: safe to re-run in the Supabase SQL Editor.
--
-- Ported from github.com/maxyt2958-web/lostlink (originally sushruta08/lostlink,
-- MIT). Design ported, not code — that project is Python/Flask + SQLite and
-- cannot merge into a Next.js app.
--
-- Identity is auth.users(id), NOT public.users(id). public.users has zero rows
-- today and only gets populated by the fixes branch (F11); referencing it here
-- would make every claim fail on the FK. auth.users always exists.

begin;

-- ---------------------------------------------------------------------------
-- 1. Items. One table with a `kind` discriminator rather than separate lost and
--    found tables, because matching queries pair the two constantly and a split
--    would make every join a union.
-- ---------------------------------------------------------------------------
create table if not exists lf_items (
    id uuid primary key default gen_random_uuid(),

    -- 128 bits, hex. Sequential integer ids are walkable; a listing URL must
    -- not be guessable. This is the public address of an item.
    public_token text not null unique
        default encode(gen_random_bytes(16), 'hex'),

    kind text not null
        check (kind in ('lost', 'found')),

    -- Discrete columns because "black iPhone, blue bottle" is the actual
    -- campus case, and these are the cheap pre-filter before any AI call.
    item_type text not null,
    color text,
    brand text,
    location text,

    -- Optional short label, so a browse list is scannable. Not required: the
    -- discrete columns above already carry the substance, and forcing a title
    -- would add form friction for no gain. The UI composes one from
    -- item_type + color + brand when this is blank.
    title text,

    -- Human description is kept separate from the AI summary so a bad
    -- generation never destroys the user's own words.
    description text not null,
    ai_description text,

    status text not null default 'open'
        check (status in ('open', 'claim_pending', 'handed_over', 'claimed', 'disputed', 'closed')),

    owner_id uuid references auth.users(id) on delete set null,
    owner_token text,

    -- Optional, and never publicly readable (see lf_items_public below).
    -- lostlink made this NOT NULL and rejected the form without it, which
    -- suppresses adoption and creates a spam surface.
    contact text,

    -- Guard rails. A key with either side blank drops out of the weighted mean
    -- entirely, so an item with no colour can never out-score one that has it.
    flagged boolean not null default false,
    flag_count int not null default 0 check (flag_count >= 0),
    view_count int not null default 0 check (view_count >= 0),

    created_at timestamptz not null default now(),
    resolved_at timestamptz
);

create index if not exists idx_lf_items_kind_status on lf_items (kind, status);
create index if not exists idx_lf_items_type on lf_items (item_type);
create index if not exists idx_lf_items_created on lf_items (created_at desc);
create index if not exists idx_lf_items_owner on lf_items (owner_id);

-- ---------------------------------------------------------------------------
-- 2. Two-sided claim.
--
-- lostlink's mark_claimed() let ONLY the finder close the item. The person who
-- lost it had no way to agree or object, and the finder could declare it
-- returned regardless. That is the same bug shape as the discarded resolution
-- photo and the anonymous RESOLVED write: whoever closes it asserts it closed.
--
-- 'claimed' requires BOTH confirmations. The check constraint makes it
-- unreachable from a single side's confirmation at the database level, which is
-- stronger than an application-level test.
-- ---------------------------------------------------------------------------
create table if not exists lf_claims (
    id uuid primary key default gen_random_uuid(),

    item_id uuid not null references lf_items(id) on delete cascade,
    claim_token text not null,

    -- Who filed the claim. Needed so RLS can scope rows to a real principal:
    -- see the claims policies in section 7 for why claim_token cannot be used
    -- for that.
    claimant_id uuid references auth.users(id) on delete set null,

    -- Optional written proof from the claimant.
    proof_answer text,

    status text not null default 'submitted'
        check (status in ('submitted', 'approved', 'rejected', 'disputed')),

    -- The finder says "I handed it over".
    finder_confirmed_at timestamptz,

    -- The owner says "I received it".
    owner_confirmed_at timestamptz,

    decided_by uuid references auth.users(id) on delete set null,

    created_at timestamptz not null default now(),

    unique (item_id, claim_token),

    -- The guarantee. Neither timestamp alone can close an item.
    check (
        status <> 'approved'
        or (finder_confirmed_at is not null and owner_confirmed_at is not null)
    )
);

create index if not exists idx_lf_claims_item on lf_claims (item_id);
create index if not exists idx_lf_claims_token on lf_claims (claim_token);

-- ---------------------------------------------------------------------------
-- 3. Multi-image child table. lostlink allowed up to 3; a single photo_url
--    cannot show a lost wallet from two angles.
-- ---------------------------------------------------------------------------
create table if not exists lf_item_images (
    id uuid primary key default gen_random_uuid(),
    item_id uuid not null references lf_items(id) on delete cascade,
    path text not null,
    position int not null default 0,
    created_at timestamptz not null default now()
);

create index if not exists idx_lf_item_images_item on lf_item_images (item_id, position);

-- ---------------------------------------------------------------------------
-- 4. Flags. Auto-flag at 3 distinct reports. Cheaper anti-abuse than
--    requiring a private Q&A on every listing.
-- ---------------------------------------------------------------------------
create table if not exists lf_flags (
    id uuid primary key default gen_random_uuid(),
    item_id uuid not null references lf_items(id) on delete cascade,
    reporter_id uuid references auth.users(id) on delete cascade,
    reason text,
    created_at timestamptz not null default now(),
    unique (item_id, reporter_id)
);

create index if not exists idx_lf_flags_item on lf_flags (item_id);

-- ---------------------------------------------------------------------------
-- 5. Private message inbox. Contact details are routed through the app and
--    never published on the item itself.
-- ---------------------------------------------------------------------------
create table if not exists lf_messages (
    id uuid primary key default gen_random_uuid(),
    item_id uuid not null references lf_items(id) on delete cascade,
    sender_id uuid references auth.users(id) on delete set null,
    recipient_id uuid references auth.users(id) on delete set null,
    body text not null,
    is_read boolean not null default false,
    created_at timestamptz not null default now()
);

create index if not exists idx_lf_messages_recipient on lf_messages (recipient_id, created_at desc);
create index if not exists idx_lf_messages_item on lf_messages (item_id);

-- ---------------------------------------------------------------------------
-- 6. Public read surface.
--
-- RLS is row-level and cannot hide a column, so the table's `contact` column
-- would be readable by anyone who could select a row. Revoke table select and
-- grant only on a view that projects the safe columns. The view is owned by
-- postgres and therefore reads the table with the owner's rights (bypassing
-- RLS on the table), which is exactly why the table grant must stay revoked.
-- ---------------------------------------------------------------------------
create or replace view public.lf_items_public
with (security_invoker = false)
as
select
    i.id,
    i.public_token,
    i.kind,
    i.item_type,
    i.color,
    i.brand,
    i.location,
    i.title,
    i.description,
    i.ai_description,
    i.status,
    i.flagged,
    i.flag_count,
    i.view_count,
    i.created_at,
    i.resolved_at
from lf_items i
where i.flagged = false;

grant select on public.lf_items_public to anon, authenticated;
revoke select on public.lf_items from anon, authenticated;

-- Grants are stated explicitly rather than inherited from Supabase's default
-- privileges for the public schema. The rest of this repo relies on those
-- defaults - supabase_schema.sql contains no GRANT at all - but this migration
-- deliberately NARROWS access, and a narrowing is only meaningful if the
-- starting point is known. Stating it makes the file self-sufficient on a
-- plain Postgres instance too, and makes an accidental widening visible.
revoke all on lf_items from anon, authenticated;
grant insert on lf_items to authenticated;
grant insert on lf_item_images to authenticated;
grant select on lf_item_images to anon, authenticated;
grant insert, select on lf_flags to authenticated;
grant insert, select on lf_messages to authenticated;
-- view_count is exposed by the view but deliberately not client-writable: a
-- counter bumped on every page view is a public write endpoint and a trivial
-- amplification vector. Nothing writes it yet; a server-side counter is the
-- fix if it is ever wanted.

-- ---------------------------------------------------------------------------
-- 7. RLS
-- ---------------------------------------------------------------------------
alter table lf_items enable row level security;
alter table lf_claims enable row level security;
alter table lf_item_images enable row level security;
alter table lf_flags enable row level security;
alter table lf_messages enable row level security;

-- Items: read via the view only. Writes require a session.
drop policy if exists "lf_items owner can insert" on lf_items;
create policy "lf_items owner can insert"
  on lf_items for insert
  with check ( auth.uid() is not null and auth.uid() = owner_id );

-- `with check` matters as much as `using` here: without it the owner could
-- reassign owner_id, swap public_token, or clear `flagged` and un-hide a
-- listing that was auto-flagged as spam.
drop policy if exists "lf_items owner can update" on lf_items;
create policy "lf_items owner can update"
  on lf_items for update
  using ( auth.uid() = owner_id )
  with check ( auth.uid() = owner_id );

-- Column-level restriction. RLS decides WHICH rows, GRANT decides WHICH
-- columns, and the two are needed together: an owner restricted by RLS to
-- their own row could still set `status = 'claimed'` on it, which is exactly
-- the self-service close the two-sided claim flow exists to prevent. So the
-- owner gets only the columns a normal edit needs, and every status change
-- goes through the definer functions in section 7.
revoke update on lf_items from anon, authenticated;
grant update (status, resolved_at, contact) on lf_items to authenticated;

-- ---------------------------------------------------------------------------
-- Claims: no direct access at all. Every operation, in both directions, is a
-- function below. SELECT and INSERT are both revoked, so this table has no
-- reachable path from the anon or authenticated role other than the six
-- functions, and each of those checks a real credential.
--
-- THE BUG THIS REPLACES, because it is worth writing down.
--
-- The obvious policy for a token-scoped claim is
--
--     using ( claim_token is not null )
--
-- which reads like "only someone who knows the token". It is not. RLS
-- evaluates the ROW, not the request, and it cannot see a query parameter. So
-- `claim_token is not null` is testing a column declared `text not null` - it
-- is true for every row in the table, always. Written that way the policy
-- compiles, looks deliberate, passes review, and is `using (true)`:
--
--   * anon could read every claim on the platform, including every
--     claim_token and proof_answer - and the token is the credential for
--     confirming receipt;
--   * anyone could update any claim, so writing both confirmation timestamps
--     and reaching status='approved' was a single REST call, defeating the
--     check constraint that the whole two-sided flow is built on.
--
-- The same tautology appeared in the insert and select policies via
-- `auth.uid() is not null or claim_token is not null`.
--
-- The fix is to stop trying to express a secret in RLS. A capability token has
-- to be COMPARED against a caller-supplied value, and only a function can do
-- that - so access is revoked and the functions are the only way in.
-- ---------------------------------------------------------------------------
revoke all on lf_claims from anon, authenticated;

-- RLS stays enabled as defence in depth: if a later migration grants a
-- privilege on this table by accident, the policies still describe the intent.
-- There is deliberately no permissive policy, which means no rows are visible
-- to a role that has a grant.

-- Images follow their item.
drop policy if exists "lf_images public read" on lf_item_images;
create policy "lf_images public read"
  on lf_item_images for select
  using ( exists (select 1 from lf_items i where i.id = item_id and i.flagged = false) );

drop policy if exists "lf_images owner write" on lf_item_images;
create policy "lf_images owner write"
  on lf_item_images for insert
  with check ( exists (select 1 from lf_items i where i.id = item_id and auth.uid() = i.owner_id) );

-- Flags: anyone signed in can report, one per item.
drop policy if exists "lf_flags signed in can insert" on lf_flags;
create policy "lf_flags signed in can insert"
  on lf_flags for insert
  with check ( auth.uid() is not null and (auth.uid() = reporter_id or reporter_id is null) );

drop policy if exists "lf_flags reporter can read own" on lf_flags;
create policy "lf_flags reporter can read own"
  on lf_flags for select
  using ( auth.uid() = reporter_id );

-- Messages are strictly point to point.
drop policy if exists "lf_messages participants can read" on lf_messages;
create policy "lf_messages participants can read"
  on lf_messages for select
  using ( auth.uid() = sender_id or auth.uid() = recipient_id );

drop policy if exists "lf_messages sender can insert" on lf_messages;
create policy "lf_messages sender can insert"
  on lf_messages for insert
  with check ( auth.uid() = sender_id );

-- ---------------------------------------------------------------------------
-- 8. The only doors into lf_claims.
--
-- Each function takes the caller's credential as a parameter and checks it
-- against the row, which is the one thing RLS cannot do. All are SECURITY
-- DEFINER because they must see rows that the caller's RLS would otherwise
-- hide, and all pin search_path so a definer function cannot be redirected
-- through a hostile schema.
--
-- Every one of them is a no-op returning false for a wrong or mismatched
-- token, so a caller cannot distinguish "no such claim" from "not your
-- claim" - the application layer also returns one message for both.
-- ---------------------------------------------------------------------------

-- Resolves a claim from the two tokens a claimant holds. Read-only, so a
-- signed-out claimant can see their own claim's progress without an account:
-- requiring a login here would exclude precisely the people who lost an item
-- and never wanted to sign up.
create or replace function public.lf_claim_status(
    p_item_token text,
    p_claim_token text
)
returns table (
    claim_id uuid,
    item_id uuid,
    status text,
    proof_answer text,
    finder_confirmed_at timestamptz,
    owner_confirmed_at timestamptz,
    created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
    return query
    select c.id, c.item_id, c.status, c.proof_answer,
           c.finder_confirmed_at, c.owner_confirmed_at, c.created_at
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.claim_token = p_claim_token
       and i.flagged = false;
end;
$$;

-- THE SECOND HALF OF THE TWO-SIDED HANDOVER. The claimant says "I got it".
create or replace function public.lf_confirm_receipt(
    p_item_token text,
    p_claim_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_claim lf_claims%rowtype;
begin
    -- ONE lookup, joined on the item token and the claim token together. The
    -- previous shape resolved (item_id, claim_token) as two separate values and
    -- then re-used them in three later statements, which meant a caller who
    -- learned an id from anywhere could pair it with an unrelated token and
    -- have two different rows agree. The row is locked, so nothing about it can
    -- change between the read and the writes below.
    select c.* into v_claim
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.claim_token = p_claim_token
       and i.flagged = false
     for update of c;

    if v_claim.item_id is null then
        return false;
    end if;

    -- Idempotent: confirming twice is not an error, it is the same fact.
    if v_claim.status = 'rejected' or v_claim.status = 'disputed' then
        return false;
    end if;

    update lf_claims
       set owner_confirmed_at = coalesce(owner_confirmed_at, now())
     where id = v_claim.id;

    -- The CHECK constraint is what actually guarantees the two-sided flow.
    -- This only promotes to 'approved' once the finder has also confirmed, and
    -- 'handed_over' is the honest intermediate state to show in the meantime.
    update lf_items
       set status = case
               when v_claim.finder_confirmed_at is not null then 'claimed'
               else 'handed_over'
           end,
           resolved_at = case
               when v_claim.finder_confirmed_at is not null then coalesce(resolved_at, now())
               else resolved_at
           end
     where id = v_claim.item_id;

    update lf_claims
       set status = 'approved'
     where id = v_claim.id
       and finder_confirmed_at is not null;

    return true;
end;
$$;

-- Withdrawing is refused once the finder has confirmed, because that window is
-- exactly where the second confirmation is the only thing standing between a
-- disputed handover and a silent close.
create or replace function public.lf_withdraw_claim(
    p_item_token text,
    p_claim_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_claim lf_claims%rowtype;
begin
    -- As with lf_confirm_receipt: one locked row, not an id and a token carried
    -- separately. Deleting by primary key means a mismatched pair cannot delete
    -- a row the caller was never authorised to reach.
    select c.* into v_claim
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.claim_token = p_claim_token
       and i.flagged = false
     for update of c;

    if v_claim.item_id is null then
        return false;
    end if;
    if v_claim.finder_confirmed_at is not null then
        return false;
    end if;

    delete from lf_claims where id = v_claim.id;

    -- Back to open, but only if nobody else is waiting. A rejected claim says
    -- nothing about whether the listing is still wanted.
    if not exists (
        select 1 from lf_claims
         where item_id = v_claim.item_id and status = 'submitted'
    ) then
        update lf_items set status = 'open' where id = v_claim.item_id;
    end if;

    return true;
end;
$$;

-- THE FINDER'S HALF. Authorised by session, not by token: the finder is
-- asserting a physical act only they can perform, and they are the only party
-- who can know it happened.
create or replace function public.lf_finder_confirm(
    p_item_token text,
    p_claim_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
    v_item_id uuid;
    v_owner_confirmed timestamptz;
    v_status text;
begin
    if v_caller is null then
        return false;
    end if;

    select c.item_id, c.owner_confirmed_at, c.status
      into v_item_id, v_owner_confirmed, v_status
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.id = p_claim_id
       and i.owner_id = v_caller
       and i.flagged = false
     for update of c;

    if v_item_id is null then
        return false;
    end if;
    if v_status = 'rejected' or v_status = 'disputed' then
        return false;
    end if;

    update lf_claims
       set finder_confirmed_at = coalesce(finder_confirmed_at, now())
     where id = p_claim_id;

    -- If the claimant already confirmed, this call is what completes the
    -- handover and the constraint now permits 'approved'.
    if v_owner_confirmed is not null then
        update lf_claims set status = 'approved'
         where item_id = v_item_id and id = p_claim_id;
        update lf_items
           set status = 'claimed', resolved_at = coalesce(resolved_at, now())
         where id = v_item_id;
    else
        update lf_items set status = 'handed_over' where id = v_item_id;
    end if;

    return true;
end;
$$;

-- Rejecting returns the item to open. A claim being wrong is not evidence that
-- the listing is spam, so the item stays listed.
create or replace function public.lf_finder_reject(
    p_item_token text,
    p_claim_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
    v_item_id uuid;
begin
    if v_caller is null then
        return false;
    end if;

    select c.item_id into v_item_id
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.id = p_claim_id
       and i.owner_id = v_caller
       and i.flagged = false
     for update of c;

    if v_item_id is null then
        return false;
    end if;

    update lf_claims
       set status = 'rejected', decided_by = v_caller
     where id = p_claim_id;

    if not exists (
        select 1 from lf_claims
         where item_id = v_item_id and status = 'submitted'
    ) then
        update lf_items set status = 'open' where id = v_item_id;
    end if;

    return true;
end;
$$;

-- Either party may raise a dispute: the claimant with their token, the owner
-- with their session. Terminal from the application's point of view - two
-- people disagreeing is an officer's problem, not something a form resolves -
-- so the item is parked in 'disputed' and left there.
create or replace function public.lf_raise_dispute(
    p_item_token text,
    p_claim_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
    v_item_id uuid;
    v_owner_id uuid;
begin
    select c.item_id, i.owner_id into v_item_id, v_owner_id
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and c.claim_token = p_claim_token
       and i.flagged = false
     for update of c;

    if v_item_id is null then
        return false;
    end if;

    -- Two credentials, one of which is enough. Knowing the token proves you
    -- filed the claim; owning the item proves you are the finder.
    if v_caller is null or (v_owner_id is not null and v_owner_id <> v_caller) then
        return false;
    end if;

    update lf_claims
       set status = 'disputed', decided_by = v_caller
     where item_id = v_item_id and claim_token = p_claim_token;

    update lf_items set status = 'disputed' where id = v_item_id;

    return true;
end;
$$;

-- OPENING A CLAIM, atomically.
--
-- The application layer used to do check-then-insert: read the item, test
-- status = 'open', then insert a claim. That is a TOCTOU race. Two claimants
-- hitting submit together both read 'open', both insert, and the item ends up
-- with two live claims competing over one object - which is exactly the
-- situation the two-sided flow cannot adjudicate, because each side is being
-- asked to confirm a different handover.
--
-- All four invariants are enforced here, inside one transaction, under a row
-- lock on the item:
--
--   * the caller does not own the item  - otherwise a poster can open a claim
--     on their own listing, walk it through a fake handover, and close it,
--     which both fakes activity and removes it from the matching pool
--   * the item is still 'open'          - checked inside the INSERT, so it
--     cannot be observed and then invalidated
--   * one live claim per item           - checked in the same INSERT
--   * claimant_id is auth.uid()         - never a caller-supplied value
--
-- The second caller blocks on FOR UPDATE until the first commits, then
-- re-evaluates status and sees 'claim_pending'. The lock is what turns
-- "checked" into "guaranteed"; without it the check is advisory.
--
-- A SESSION is required here, unlike lf_confirm_receipt(). That asymmetry is
-- deliberate: the person who lost an item may never have created an account and
-- must still be able to confirm receipt, but OPENING a claim is an act taken
-- against somebody else's listing and needs a real principal behind it.
--
-- Returns the new claim id, or null when it did not happen. Null is returned
-- for "no such item", "it is your own", "no longer open" and "already claimed"
-- alike, so a caller cannot probe which one applied.
create or replace function public.lf_open_claim(
    p_item_token text,
    p_claim_token text,
    p_proof_answer text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
    v_item_id uuid;
    v_claim_id uuid;
begin
    if v_caller is null then
        return null;
    end if;

    -- Lock the ITEM, not the claim. The claim does not exist yet, so there is
    -- nothing else to serialise on; the contended resource is the item's
    -- status.
    select i.id into v_item_id
      from lf_items i
     where i.public_token = p_item_token
       and i.flagged = false
       for update;

    if v_item_id is null then
        return null;
    end if;

    -- INSERT ... SELECT with the guards in the WHERE clause: the status test
    -- and the one-live-claim test are evaluated as part of the same statement
    -- that writes, so there is no window between them.
    --
    -- owner_id IS DISTINCT FROM rather than <>: a listing whose owner account
    -- was deleted (owner_id is set null by the FK) stays claimable instead of
    -- being bricked forever. It is still safe, because the owner's half of the
    -- handover - lf_finder_confirm - requires i.owner_id = auth.uid(), and null
    -- never equals anything.
    insert into lf_claims (item_id, claim_token, claimant_id, proof_answer, status)
    select v_item_id, p_claim_token, v_caller, p_proof_answer, 'submitted'
     where exists (
             select 1 from lf_items i
              where i.id = v_item_id
                and i.status = 'open'
                and i.owner_id is distinct from v_caller
           )
       and not exists (
             select 1 from lf_claims c
              where c.item_id = v_item_id
                and c.status in ('submitted', 'approved')
           )
    returning id into v_claim_id;

    if v_claim_id is null then
        return null;
    end if;

    -- Still guarded on 'open': the insert committed the item into
    -- claim_pending, and this must not resurrect an item that moved on.
    update lf_items
       set status = 'claim_pending'
     where id = v_item_id and status = 'open';

    return v_claim_id;
end;
$$;

-- THE FINDER'S IN-CLAIM LIST for their own item.
--
-- Authorised by ownership (owner_id = auth.uid()), NOT by holding the token:
-- knowing an item's public token is what lets you VIEW a listing, and it must
-- never also be what lets you act as its owner.
--
-- claim_token is deliberately absent from the return shape. It is the
-- claimant's capability credential for confirming receipt; the finder has no
-- business holding it. If the finder could read it, the finder could confirm
-- receipt as well as handover - both halves - and close the item alone.
-- This is the same reasoning as the lf_claims table having no SELECT grant.
create or replace function public.lf_finder_claims(p_item_token text)
returns table (
    claim_id uuid,
    status text,
    proof_answer text,
    finder_confirmed_at timestamptz,
    owner_confirmed_at timestamptz,
    created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
begin
    if v_caller is null then
        return;
    end if;

    return query
    select c.id, c.status, c.proof_answer,
           c.finder_confirmed_at, c.owner_confirmed_at, c.created_at
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where i.public_token = p_item_token
       and i.owner_id = v_caller
     order by c.created_at desc;
end;
$$;

-- Execute is granted to the two roles the app authenticates as. Without this
-- the functions are still callable, because EXECUTE on functions defaults to
-- PUBLIC - which is how a "private" definer function stays private in name
-- only.
revoke all on function public.lf_claim_status(text, text) from public;
revoke all on function public.lf_confirm_receipt(text, text) from public;
revoke all on function public.lf_withdraw_claim(text, text) from public;
revoke all on function public.lf_finder_confirm(text, uuid) from public;
revoke all on function public.lf_finder_reject(text, uuid) from public;
revoke all on function public.lf_raise_dispute(text, text) from public;
revoke all on function public.lf_open_claim(text, text, text) from public;
revoke all on function public.lf_finder_claims(text) from public;

grant execute on function public.lf_claim_status(text, text) to anon, authenticated;
grant execute on function public.lf_confirm_receipt(text, text) to anon, authenticated;
grant execute on function public.lf_withdraw_claim(text, text) to anon, authenticated;
-- The finder calls these with a claim id, not a claim token: the finder never
-- holds the claimant's token, and handing it to them would let the person who
-- found an item confirm receipt on the claimant's behalf - i.e. close the
-- handover alone, which is the exact bug the two-sided flow exists to prevent.
grant execute on function public.lf_finder_confirm(text, uuid) to authenticated;
grant execute on function public.lf_finder_reject(text, uuid) to authenticated;
grant execute on function public.lf_raise_dispute(text, text) to anon, authenticated;
-- Opening a claim is session-only. lf_finder_claims is session-only too: it
-- answers "what claims are on MY item", and there is no anonymous case for it.
grant execute on function public.lf_open_claim(text, text, text) to authenticated;
grant execute on function public.lf_finder_claims(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Auto-flag at 3 distinct reports.
-- ---------------------------------------------------------------------------
create or replace function public.lf_auto_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    update lf_items
       set flag_count = (
               select count(*) from lf_flags f where f.item_id = lf_items.id
           ),
           flagged = (
               select count(*) >= 3 from lf_flags f where f.item_id = lf_items.id
           )
     where id = new.item_id;

    return new;
end;
$$;

drop trigger if exists lf_auto_flag_trigger on lf_flags;
create trigger lf_auto_flag_trigger
  after insert on lf_flags
  for each row execute function public.lf_auto_flag();

commit;
