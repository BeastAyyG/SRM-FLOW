-- 0123_caution_adjudication.sql — the officer's decision and the claimant's view
--
-- CAUTION MONEY, migration 4 of 4.
--
-- Two halves, and the reason they are in one file is that they are the same
-- transaction seen from two ends: an officer takes somebody's credit, and that
-- somebody is entitled to see why.
--
-- THE FORFEITURE RULE, restated where it is actually implemented.
--
--   The claimant's own say-so cannot forfeit anything. Neither can the finder's.
--   Only an officer or admin session, adjudicating a claim that is in 'disputed',
--   with a typed reason, can produce a 'forfeited' hold — and the check is made
--   twice over: once by caution_adjudicate_dispute() below (a role resolved from
--   the session against public.users), once by caution_settle_hold() in 0122
--   (which re-resolves the role itself and refuses a blank reason), and once by
--   the table CHECK in 0121 (a 'forfeited' row with no decided_by and no reason
--   cannot exist). This is the module's existing rule — whoever closes something
--   does not get to assert it closed — carried over to money.
--
-- WHAT CANNOT BE TESTED HERE. There are no Supabase credentials in this repo and
-- no migration runner, so none of this SQL is ever executed by the gate; it is
-- asserted as TEXT (tests/caution/caution-migrations.test.ts). Text assertions
-- prove a policy is PRESENT AND NOT LEAKING — that the revoke exists, that the
-- role check exists, that no policy is tautological. They do not prove the policy
-- is CORRECT: not that this function compiles, not that the role check rejects
-- the right sessions, not that the trigger fires in the order assumed. That half
-- needs a real project, and supabase/verify_lost_found.sql is where it is written.

begin;

-- ---------------------------------------------------------------------------
-- 1. THE ADJUDICATION.
--
-- p_outcome is a two-valued code, not a boolean, because "not a false claim" and
-- "the item is theirs" are different decisions and only one of them is this
-- function's to make. Nothing here can approve a claim: 0102's two-sided gate is
-- the only path to 'approved', and an officer deciding a dispute must not be able
-- to supply both confirmations — the reason lf_finder_claims() refuses to return
-- a claim token to the finder in the first place.
--
--   'false_claim' -> the hold is FORFEITED, the claim is rejected, the item goes
--                    back on the board.
--   'good_faith'  -> the hold is REFUNDED, the claim is rejected, the item goes
--                    back on the board. The claimant was wrong, not dishonest:
--                    somebody who genuinely believed a black bag was theirs and
--                    described the wrong scratch loses nothing for having tried.
--                    Refunding here is what makes the forfeiture mean "invented"
--                    rather than "mistaken", and a penalty that cannot tell those
--                    apart is a tax on honest error.
--
-- The reason is mandatory in SQL (non-blank) and this function raises rather than
-- returns false for it, because the caller is an officer at a console who needs
-- to be told what they failed to do, not shown a silent no. The UI additionally
-- requires a longer reason before the button is enabled (MIN_ADJUDICATION_REASON
-- _CHARACTERS in the arbitration component) — that stricter figure is a UX rule
-- about writing something legible, and it is deliberately NOT the same number as
-- the database's invariant, so it is stated rather than shared.
--
-- The item returns to 'open' only when no other claim is waiting on it, which is
-- 0102's own rule in lf_finder_reject and lf_withdraw_claim, copied here so a
-- dispute ending does not strand a listing in 'disputed' while a second claimant
-- is still live on it.
-- ---------------------------------------------------------------------------
create or replace function public.caution_adjudicate_dispute(
    p_claim_id uuid,
    p_outcome text,
    p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_officer  uuid;
    v_item_id  uuid;
    v_state    text;
    v_settled  boolean;
begin
    -- A real principal, resolved in the database from the session. 0106:57-67 is
    -- the precedent; server actions are dispatched by id and middleware never
    -- runs for them, so a UI gate on /officer is not an authorisation.
    select u.id into v_officer
      from users u
     where u.id = auth.uid()
       and u.role in ('official', 'admin');

    if v_officer is null then
        -- One message for "not signed in", "no users row" and "not an officer",
        -- as in 0106, so the surface cannot be probed for which roles exist.
        raise exception 'not_officer';
    end if;

    if p_outcome is null or p_outcome not in ('false_claim', 'good_faith') then
        raise exception 'bad_outcome';
    end if;

    if coalesce(btrim(p_reason), '') = '' then
        raise exception 'adjudication_needs_reason';
    end if;

    if p_claim_id is null then
        raise exception 'no_such_claim';
    end if;

    -- Lock the claim. Two officers on one dispute should not both be able to
    -- write a decision, and the second must see the claim is no longer disputed.
    select c.item_id, c.status
      into v_item_id, v_state
      from lf_claims c
     where c.id = p_claim_id
     for update;

    if v_item_id is null then
        raise exception 'no_such_claim';
    end if;
    if v_state <> 'disputed' then
        raise exception 'not_disputed';
    end if;

    -- THE MONEY. caution_settle_hold() re-checks the officer role, the 'disputed'
    -- state and the non-blank reason; it is not trusting this function to have
    -- done so.
    v_settled := public.caution_settle_hold(
        p_claim_id,
        case when p_outcome = 'false_claim' then 'forfeited' else 'refunded' end,
        btrim(p_reason)
    );

    if not v_settled then
        -- Refusing here rather than carrying on: a decision that rejected the
        -- claim but silently did not move the deposit would leave the claimant
        -- with no way to see which half happened.
        raise exception 'settle_refused';
    end if;

    update lf_claims
       set status = 'rejected', decided_by = v_officer
     where id = p_claim_id;

    update lf_items
       set status = 'open'
     where id = v_item_id
       and status = 'disputed'
       and not exists (
             select 1 from lf_claims c
              where c.item_id = v_item_id and c.status = 'submitted'
           );

    return true;
end;
$$;

revoke all on function public.caution_adjudicate_dispute(uuid, text, text) from public;
-- authenticated only; the role check inside is what decides, and anon has no
-- role to pass.
grant execute on function public.caution_adjudicate_dispute(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. THE OFFICER'S QUEUE: the evidence for a decision, in one read.
--
-- The brief's requirement is specific and is the reason this function exists as
-- one join instead of four: a decision that forfeits someone's credit must be
-- made with the item, the claimant's proof_answer, the declared value, the hold
-- at stake and the finder's side on ONE SCREEN. If the officer has to open three
-- pages to see the evidence, they will decide from one of them.
--
-- `claimant_forfeits` and `claimant_forfeit_total_inr` are here for the same
-- reason: a second false claim by the same person is a different decision from a
-- first one, and an officer cannot see that pattern without it. Counting the
-- claimant's own history and showing it about them is not a leak to a stranger —
-- this function is only callable by an officer session at all.
--
-- `proof_answer` is included, which no finder-facing door in this module does.
-- The finder must not hold the claimant's credential, and lf_finder_claims()
-- correctly withholds claim_token; but the PROOF is the thing the finder is
-- meant to read, and it is what an adjudicator has to weigh against the item.
-- claim_token remains absent from this shape for the same reason it is absent
-- from lf_finder_claims(): whoever can read the credential can perform the
-- confirmation, and an officer settling a dispute must still not be able to
-- supply both halves of a handover.
-- ---------------------------------------------------------------------------
create or replace function public.caution_dispute_queue()
returns table (
    claim_id uuid,
    item_id uuid,
    item_token text,
    item_kind text,
    item_type text,
    item_color text,
    item_brand text,
    item_title text,
    item_description text,
    item_status text,
    declared_value_inr integer,
    hold_amount_inr integer,
    hold_band text,
    hold_state text,
    hold_held_at timestamptz,
    proof_answer text,
    finder_name text,
    claimant_name text,
    claimant_forfeits integer,
    claimant_forfeit_total_inr integer,
    finder_confirmed_at timestamptz,
    owner_confirmed_at timestamptz,
    item_handed_over boolean,
    created_at timestamptz,
    previously_decided_by text,
    previous_decision_reason text
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_officer uuid;
begin
    select u.id into v_officer
      from users u
     where u.id = auth.uid()
       and u.role in ('official', 'admin');

    if v_officer is null then
        raise exception 'not_officer';
    end if;

    return query
    select c.id,
           i.id,
           i.public_token,
           i.kind,
           i.item_type,
           i.color,
           i.brand,
           i.title,
           i.description,
           i.status,
           i.declared_value,
           h.amount_inr,
           h.band,
           h.state,
           h.held_at,
           c.proof_answer,
           finder.name::text,
           claimant.name::text,
           (select count(*)::integer from caution_holds x
             where x.claimant_id = c.claimant_id and x.state = 'forfeited'),
           (select coalesce(sum(x.amount_inr), 0)::integer from caution_holds x
             where x.claimant_id = c.claimant_id and x.state = 'forfeited'),
           c.finder_confirmed_at,
           c.owner_confirmed_at,
           -- The finder's side of the picture, as two facts rather than one
           -- word: an object that has physically gone to the claimant is a
           -- materially different adjudication from one still in the finder's
           -- hands, and the officer cannot otherwise tell which they are deciding.
           (c.finder_confirmed_at is not null),
           c.created_at,
           decided.name::text,
           h.reason
      from lf_claims c
      join lf_items i on i.id = c.item_id
      left join caution_holds h on h.claim_id = c.id
      left join public.users finder on finder.id = i.owner_id
      left join public.users claimant on claimant.id = c.claimant_id
      left join public.users decided on decided.id = c.decided_by
     where c.status = 'disputed'
       and i.flagged = false
     order by h.amount_inr desc nulls last, c.created_at asc;
end;
$$;

revoke all on function public.caution_dispute_queue() from public;
grant execute on function public.caution_dispute_queue() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. WHAT AN OFFICER HAS ALREADY DECIDED, on one claim.
--
-- Re-opening a settled dispute is not on offer, but an adjudicator who arrives
-- second needs to see the first one's name and sentence rather than an empty
-- form. Read-only, officer-gated, one claim.
-- ---------------------------------------------------------------------------
create or replace function public.caution_dispute_history(p_claim_id uuid)
returns table (
    hold_state text,
    hold_amount_inr integer,
    settled_at timestamptz,
    reason text,
    decided_by_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_officer uuid;
begin
    select u.id into v_officer
      from users u
     where u.id = auth.uid()
       and u.role in ('official', 'admin');

    if v_officer is null then
        raise exception 'not_officer';
    end if;

    return query
    select h.state,
           h.amount_inr,
           h.settled_at,
           h.reason,
           u.name::text
      from caution_holds h
      left join public.users u on u.id = h.decided_by
     where h.claim_id = p_claim_id;
end;
$$;

revoke all on function public.caution_dispute_history(uuid) from public;
grant execute on function public.caution_dispute_history(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. THE CLAIMANT'S SUMMARY: balance, credit currently out, credit forfeited.
--
-- `balance_inr` is sum(caution_ledger.entry_amount_inr) and nothing else. There
-- is no stored balance to be wrong, which is the entire argument for the ledger
-- existing. A negative balance is the mechanism working: credit forfeited for an
-- invented claim, owed to nobody, subtracted from a person's standing.
--
-- Session-addressed — there is no anonymous version of "my account" — so this is
-- granted to authenticated alone, and it is what makes the /lost-found/caution
-- page require a session rather than a credential.
-- ---------------------------------------------------------------------------
create or replace function public.caution_my_summary()
returns table (
    balance_inr integer,
    held_inr integer,
    forfeited_inr integer,
    live_claims integer,
    live_claim_limit integer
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
    select
        (select coalesce(sum(l.entry_amount_inr), 0)::integer
           from caution_ledger l where l.account_id = v_caller),
        (select coalesce(sum(h.amount_inr), 0)::integer
           from caution_holds h where h.claimant_id = v_caller and h.state = 'held'),
        (select coalesce(sum(h.amount_inr), 0)::integer
           from caution_holds h where h.claimant_id = v_caller and h.state = 'forfeited'),
        (select count(*)::integer from lf_claims c
          where c.claimant_id = v_caller and c.status in ('submitted', 'disputed')),
        3::integer;
end;
$$;

revoke all on function public.caution_my_summary() from public;
grant execute on function public.caution_my_summary() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. EVERY HOLD THE CALLER EVER HAD, and what each one was for.
--
-- "Their balance, their holds, what each one is for, and why anything was
-- forfeited." The last two of those are the columns that stop this being a rule
-- somebody discovers after the fact: item_type/color/brand/location identify the
-- object (the claim's own item, which the claimant already knows about — this is
-- scoped to h.claimant_id = auth.uid(), so no other person's holds are reachable
-- from here), and `reason` carries the officer's own sentence verbatim.
--
-- The claim row may have been deleted by a withdrawal, in which case
-- caution_holds.claim_id was set null by the FK and the hold is still worth
-- showing — so the item is joined by h.item_id, not through the claim. That is
-- the difference between a history and a list of live rows.
-- ---------------------------------------------------------------------------
create or replace function public.caution_my_holds()
returns table (
    hold_id uuid,
    item_token text,
    item_kind text,
    item_type text,
    item_color text,
    item_brand text,
    item_location text,
    amount_inr integer,
    band text,
    declared_value_inr integer,
    state text,
    held_at timestamptz,
    settled_at timestamptz,
    reason text,
    decided_by_name text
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
    select h.id,
           i.public_token,
           i.kind,
           i.item_type,
           i.color,
           i.brand,
           i.location,
           h.amount_inr,
           h.band,
           h.declared_value_inr,
           h.state,
           h.held_at,
           h.settled_at,
           h.reason,
           u.name::text
      from caution_holds h
      left join lf_items i on i.id = h.item_id
      left join public.users u on u.id = h.decided_by
     where h.claimant_id = v_caller
     order by h.held_at desc;
end;
$$;

revoke all on function public.caution_my_holds() from public;
grant execute on function public.caution_my_holds() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. THE STATEMENT: the ledger rows behind the balance.
--
-- This is the artefact that makes "derive the balance from appended history"
-- visible to the person it is derived about. Every movement, signed, with the
-- reason and the date. A claimant who can see their own ledger can check the
-- arithmetic themselves, which is the only real answer to "why is this number
-- what it is".
--
-- Scoped to account_id = auth.uid() inside a definer function, so the row set is
-- the caller's own by construction rather than by a filter someone could forget.
-- ---------------------------------------------------------------------------
create or replace function public.caution_my_statement()
returns table (
    entered_at timestamptz,
    action text,
    amount_inr integer,
    reason text,
    item_token text,
    item_type text,
    running_balance_inr integer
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
    with rows as (
        select l.id,
               l.created_at,
               l.action,
               l.entry_amount_inr,
               l.reason,
               i.public_token,
               i.item_type
          from caution_ledger l
          left join caution_holds h on h.id = l.hold_id
          left join lf_items i on i.id = h.item_id
         where l.account_id = v_caller
    )
    select r.created_at,
           r.action,
           r.entry_amount_inr,
           r.reason,
           r.public_token,
           r.item_type,
           sum(r.entry_amount_inr) over (order by r.id)::integer
      from rows r
     order by r.id;
end;
$$;

revoke all on function public.caution_my_statement() from public;
grant execute on function public.caution_my_statement() to authenticated;

commit;
