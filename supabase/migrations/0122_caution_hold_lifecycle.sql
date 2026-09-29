-- 0122_caution_hold_lifecycle.sql — opening, releasing and refunding a hold
--
-- CAUTION MONEY, migration 3 of 4.
--
-- Everything in this file is a `security definer` function or a trigger, and the
-- reason is the same one 0102 §7 documents at length: RLS evaluates the ROW, not
-- the request, so any rule of the form "only the person holding this credential
-- may do this" or "only at this amount" has to be checked inside a function that
-- receives the credential and the amount and compares them against the row. The
-- first iteration of this module shipped that bug over claim tokens and leaked
-- every one of them. Nothing below takes an amount as an argument. There is no
-- signature in 0120-0123 where a client can name a number it wants held.
--
-- THE FOUR TRANSITIONS, and where each one is enforced:
--
--   open      -> 'held'       lf_open_claim() (replaced below). The hold is
--                             created in the SAME function that inserts the claim,
--                             so a claim cannot exist without its hold.
--   both sides-> 'released'   an AFTER UPDATE trigger on lf_claims, because
--                             'approved' is the state the two existing doors
--                             (lf_confirm_receipt, lf_finder_confirm) reach from
--                             opposite ends and neither of them is the right place
--                             to hang money on.
--   withdraw  -> 'refunded'   lf_withdraw_claim() (replaced below), settled
--                             BEFORE the claim row is deleted, because deleting it
--                             is what removes the only reference to the hold.
--   officer   -> 'forfeited'  0123's caution_adjudicate_dispute(), and only it.
--
-- WHY A TRIGGER FOR THE RELEASE RATHER THAN EDITING 0102's two confirm functions.
-- Both of them set 'approved', from opposite sides, and either can be the call
-- that completes the pair. Editing both means duplicating the release logic twice
-- in code this branch does not own, and any third path that ever sets 'approved'
-- — an officer tooling script, a migration backfill, a future merge — would
-- silently release nothing. One trigger on the state change means the money moves
-- exactly when the two-sided fact becomes true, no matter who made it true. The
-- trigger cannot make a release happen on one side's word, because 'approved' is
-- already unreachable that way: 0102's CHECK constraint
-- (`status <> 'approved' or (finder_confirmed_at is not null and owner_confirmed_at
-- is not null)`) is what permits the state at all, and caution_settle_hold() below
-- re-tests both timestamps anyway. The hold is layered on the existing gate, not
-- substituted for it.

begin;

-- ---------------------------------------------------------------------------
-- 1. THE STATE MACHINE, in one function.
--
-- Every settlement in this module goes through here, so there is one place that
-- decides whether a transition is permitted and one place that writes the ledger.
-- That is the point: four callers, one rule.
--
-- IT DERIVES ITS AUTHORITY, IT DOES NOT RECEIVE IT. The signature takes a claim,
-- a target state and a reason. It does NOT take `p_is_officer boolean` or
-- `p_amount integer`, because a caller-supplied assertion of privilege is the
-- request-supplied-value mistake this module exists to avoid. The actor is
-- auth.uid(), re-resolved against public.users.role inside this function, so a
-- caller cannot grant itself a role by passing one — and the CHECK on
-- caution_holds refuses a 'forfeited' row without decided_by and a reason anyway.
--
-- IT RE-CHECKS THE FACTS RATHER THAN TRUSTING THE CALLER'S REASONING:
--   'released'  requires the claim to be 'approved' with BOTH confirmation
--               timestamps present. A caller that somehow reaches this with one
--               side's word gets false, not a refund.
--   'refunded'  requires the finder NOT to have confirmed and the claim not to be
--               settled. That is exactly lf_withdraw_claim's own precondition,
--               restated here so the money path cannot be weaker than the claim
--               path it sits beside.
--   'forfeited' requires an officer session, a claim in 'disputed' (the adjudicated
--               state — nobody's credit is taken while a handover is still
--               proceeding normally), and a non-blank reason.
--
-- IDEMPOTENT, and that word is doing real work. It locks the hold and returns
-- false unless the current state is 'held', so a trigger that fires twice, a
-- double-clicked button, or a retry after a network error produces one settlement
-- and one ledger row. The UNIQUE (hold_id, action) constraint in 0121 is the
-- backstop for the case this function somehow misses. Together they are the
-- property "a deposit and a release cannot both be counted twice" that
-- tests/caution/hold-state.test.ts asserts against the TypeScript mirror.
-- ---------------------------------------------------------------------------
create or replace function public.caution_settle_hold(
    p_claim_id uuid,
    p_state text,
    p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_hold_id     uuid;
    v_hold_state  text;
    v_amount      integer;
    v_account     uuid;
    v_actor       uuid := auth.uid();
    v_officer     uuid;
    v_claim_state text;
    v_finder      timestamptz;
    v_owner       timestamptz;
    v_action      text;
    v_ledger      integer;
begin
    if p_claim_id is null then
        return false;
    end if;

    -- 'held' is not a settlement. Opening a hold is lf_open_claim's job, because
    -- the claim and the hold must be born in one transaction; nothing settles
    -- INTO that state.
    if p_state = 'held' or p_state is null then
        return false;
    end if;

    -- Lock the hold, not the claim: the contended resource is the deposit, and
    -- two racing settlements of one hold is the exact double-count to prevent.
    select h.id, h.state, h.amount_inr, h.claimant_id
      into v_hold_id, v_hold_state, v_amount, v_account
      from caution_holds h
     where h.claim_id = p_claim_id
     for update;

    if v_hold_id is null then
        return false;
    end if;
    if v_hold_state <> 'held' then
        -- Already settled. Not an error to the caller's caller — the money is in
        -- the right place — but nothing further moves and nothing is appended.
        return false;
    end if;
    if v_account is null then
        -- No account to write against. A ledger entry with a null account would
        -- be a movement of nobody's credit, which is not a thing this system has.
        return false;
    end if;

    -- The claim's facts, re-read here. lf_claims has no SELECT grant for any
    -- client role, so this read is only possible from inside a definer function —
    -- which is the reason the rule lives at this layer.
    select c.status, c.finder_confirmed_at, c.owner_confirmed_at
      into v_claim_state, v_finder, v_owner
      from lf_claims c
     where c.id = p_claim_id;

    if v_claim_state is null then
        return false;
    end if;

    if p_state = 'released' then
        if v_claim_state <> 'approved' or v_finder is null or v_owner is null then
            return false;
        end if;
        v_action := 'release';
        v_ledger := v_amount;
    elsif p_state = 'refunded' then
        if v_finder is not null then
            return false;
        end if;
        if v_claim_state not in ('submitted', 'disputed') then
            return false;
        end if;
        v_action := 'refund';
        v_ledger := v_amount;
    elsif p_state = 'forfeited' then
        -- THE OFFICER GATE. Same shape as 0106's officer_post_update: a real
        -- principal resolved against public.users.role, in the database, from the
        -- session — not a flag in the request, and not a filter in the UI.
        select u.id into v_officer
          from users u
         where u.id = v_actor
           and u.role in ('official', 'admin');

        if v_officer is null then
            return false;
        end if;
        if v_claim_state <> 'disputed' then
            return false;
        end if;
        if coalesce(btrim(p_reason), '') = '' then
            return false;
        end if;
        v_action := 'forfeit';
        -- Zero, on purpose. The debit was taken when the hold opened; a forfeit
        -- stops that debit ever being offset, so it moves nothing at this instant.
        -- See the sign convention at the top of 0121.
        v_ledger := 0;
    else
        return false;
    end if;

    update caution_holds
       set state = p_state,
           settled_at = now(),
           reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), reason),
           decided_by = case when p_state = 'forfeited' then v_actor else decided_by end
     where id = v_hold_id;

    insert into caution_ledger
            (account_id, hold_id, action, entry_amount_inr, reason, actor_id)
    values  (v_account, v_hold_id, v_action, v_ledger,
             coalesce(nullif(btrim(coalesce(p_reason, '')), ''), v_action),
             v_actor);

    return true;
end;
$$;

revoke all on function public.caution_settle_hold(uuid, text, text) from public;
-- Deliberately granted to NO role. Callers are definer functions and definer
-- triggers running as the table's owning role; a client that could call this
-- directly could choose which of its own holds to refund. The one forfeit caller
-- is 0123's caution_adjudicate_dispute(), which is itself gated.
-- (Revoke + grant-to-nobody is only safe because Postgres lets a function owned by
-- the table owner write the owner's tables without an ACL round trip.)

-- ---------------------------------------------------------------------------
-- 2. THE RELEASE. A trigger on the state the two-sided gate already produces.
--
-- AFTER UPDATE, no column list: both 0102 doors (`lf_confirm_receipt`,
-- `lf_finder_confirm`) write status in a statement of their own, and restricting
-- the trigger to `of status` would couple it to that detail. The body tests
-- old/new status so it fires once, and caution_settle_hold() then tests the
-- timestamps and the hold's own state, so a spurious firing is a no-op.
--
-- The reason text is written here and lands in the claimant's ledger: "Handover
-- confirmed by both sides" is the sentence that explains why the credit came
-- back, and it is the same sentence the UI shows.
-- ---------------------------------------------------------------------------
create or replace function public.caution_release_on_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.status = 'approved' and old.status is distinct from 'approved' then
        perform public.caution_settle_hold(new.id, 'released',
            'Handover confirmed by both sides');
    end if;

    return new;
end;
$$;

revoke all on function public.caution_release_on_approval() from public;

drop trigger if exists caution_release_on_approval on lf_claims;
create trigger caution_release_on_approval
  after update on lf_claims
  for each row execute function public.caution_release_on_approval();

-- ---------------------------------------------------------------------------
-- 3. OPENING A CLAIM, now with the hold — atomically.
--
-- SAME SIGNATURE AND SAME RETURN TYPE as 0102 §8, on purpose: `create or replace`
-- with an identical signature keeps every existing caller working (the Postgres
-- function cache is keyed on it, and PostgREST resolves by it), so app code does
-- not change to gain the deposit. Everything 0102 established still holds and is
-- re-stated below rather than subtly altered:
--
--   * the caller does not own the item   (`owner_id is distinct from v_caller`)
--   * the item is still 'open', tested inside the INSERT ... SELECT that writes
--   * one live claim per item, also tested inside that statement
--   * claimant_id is auth.uid(), never a supplied value
--   * the item row is locked with FOR UPDATE, so the second concurrent claimant
--     blocks and then re-evaluates
--   * null is returned for every item-shaped refusal, so a caller cannot probe
--     which one applied
--
-- THREE ADDITIONS:
--
-- (a) THE HOLD, in this same function. A claim with no hold is the hole the brief
--     names: "a claim can never exist without its hold". Inserting the hold after
--     the claim in a *separate* RPC is check-then-act across two transactions —
--     the window between them is where a claim with no deposit lives. Here the
--     three inserts (claim, hold, ledger) share one function body and therefore
--     one transaction, and any failure aborts all of them. The amount comes from
--     `declared_value` read under the item's FOR UPDATE lock and passed through
--     caution_hold_for(), which is why no caller can name it.
--
-- (b) THE CONCURRENT CAP, MAX_LIVE_CLAIMS_PER_CLAIMANT = 3 (the SQL copy of the
--     constant lives below, and the TypeScript twin in lib/lost-found/
--     caution-policy.ts is kept equal by a drift assertion in tests).
--
--     WHY 3. A student can plausibly have two things out of order at once — a
--     wallet and the ID card that was in it are one evening's bad luck, and a
--     genuine claimant should never meet the ceiling. Three is one more than
--     that, and far short of a sweep: the point of the cap is the person who
--     works down the found column claiming phones they have never seen, and each
--     of those already costs them a hold. Lower (1-2) would refuse honest
--     multi-item losses and produce support requests the campus cannot settle;
--     higher (5+) stops being a cap and becomes a speed bump, because the hold
--     itself is the deterrent and the cap only bounds how much of it can be spent
--     at once. 3 is the number where both failure modes are far away.
--
--     WHY IT IS LOCKED, not counted. 0102's own comment says the row lock "is
--     what turns 'checked' into 'guaranteed'; without it the check is advisory".
--     Two concurrent claims by the SAME caller lock two DIFFERENT item rows, so
--     they do not serialise against each other and both could pass a bare count.
--     An advisory transaction lock keyed on the claimant's uuid serialises exactly
--     the right thing and nothing else: two different students never contend, and
--     one student's two tabs do.
--
--     WHY THIS ONE REFUSAL IS AN EXCEPTION AND THE ITEM-SHAPED ONES ARE NOT.
--     Collapsing refusals into a null is there to stop a caller probing somebody
--     ELSE's listing state. The cap is a fact about the caller's own account, and
--     hiding it would only produce a lie — "this item is no longer open to
--     claims" when the truth is "you already have three open". The student needs
--     the true sentence to act on it, so this raises and the action maps it.
--
-- (c) THE LEDGER ENTRY, written immediately after the hold, so the debit and the
--     hold row are born in the same statement sequence. The account is the claim's
--     own claimant_id — which is auth.uid() — never a parameter.
-- ---------------------------------------------------------------------------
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
    v_caller         uuid := auth.uid();
    v_item_id        uuid;
    v_declared       integer;
    v_claim_id       uuid;
    v_hold_id        uuid;
    v_amount         integer;
    v_band           text;
    v_live           integer;
    v_limit          constant integer := 3;  -- MAX_LIVE_CLAIMS_PER_CLAIMANT
begin
    if v_caller is null then
        return null;
    end if;

    -- One live claim per item is 0102's rule. One claimant may hold at most
    -- v_limit claims at a time, which bounds how much caution credit can be out
    -- at once and so bounds what a sweep of the board can cost them.
    perform pg_advisory_xact_lock(hashtextextended(v_caller::text, 0));

    select count(*)
      into v_live
      from lf_claims c
     where c.claimant_id = v_caller
       -- 'submitted' is held, 'disputed' is an unresolved disagreement with the
       -- deposit still out; 'approved' has released and 'rejected' is closed.
       and c.status in ('submitted', 'disputed');

    if v_live >= v_limit then
        raise exception 'too_many_live_claims';
    end if;

    -- Lock the ITEM. Declared value is read under that same lock, so a finder
    -- editing the estimate concurrently cannot move it out from under the
    -- computation.
    select i.id, i.declared_value
      into v_item_id, v_declared
      from lf_items i
     where i.public_token = p_item_token
       and i.flagged = false
       for update;

    if v_item_id is null then
        return null;
    end if;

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

    -- THE HOLD. Sized from the locked row, never from the request.
    select h.amount_inr, h.band
      into v_amount, v_band
      from public.caution_hold_for(v_declared) h;

    if v_amount is null or v_amount <= 0 then
        -- Unreachable through caution_hold_for(), which floors at 5. Kept as an
        -- explicit refusal because a hold whose amount is unknown must not be
        -- filed as one whose amount is zero.
        return null;
    end if;

    insert into caution_holds
            (claim_id, item_id, claimant_id, amount_inr, declared_value_inr, band, state)
    values  (v_claim_id, v_item_id, v_caller, v_amount, v_declared, v_band, 'held')
    returning id into v_hold_id;

    insert into caution_ledger
            (account_id, hold_id, action, entry_amount_inr, reason, actor_id)
    values  (v_caller, v_hold_id, 'hold', -v_amount,
             'Caution hold taken when the claim was filed', v_caller);

    -- Still guarded on 'open', exactly as 0102 does it: this must not resurrect
    -- an item that moved on while we were inserting.
    update lf_items
       set status = 'claim_pending'
     where id = v_item_id and status = 'open';

    return v_claim_id;
end;
$$;

revoke all on function public.lf_open_claim(text, text, text) from public;
-- Session-only, as in 0102: opening a claim is an act against somebody else's
-- listing and needs a real principal.
grant execute on function public.lf_open_claim(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. WITHDRAWING, now with the refund.
--
-- Same signature, same return, same two refusals as 0102 (no such claim; the
-- finder has already confirmed). The addition is the settle call BEFORE the
-- DELETE, and that ordering is the whole point: deleting the claim row nulls
-- caution_holds.claim_id (`on delete set null`), and after that the hold is no
-- longer addressable by the claim id this function has. Settling first means the
-- refund is written while the reference still exists; the cascade then leaves the
-- hold as a permanent, dated record with its item_id intact, which is what the
-- claimant's wallet shows them afterwards.
--
-- A withdrawal that cannot be refunded is still a withdrawal. caution_settle_hold
-- returning false (already settled, or a state this function misjudged) does not
-- block the delete, because refusing to let someone retract a claim would be a
-- worse outcome than an inconsistent ledger — and the inconsistency it would
-- produce is a stuck 'held' row, which is visible in the officer's queue rather
-- than invisible. Stated here so the next reader does not "fix" it by raising.
-- ---------------------------------------------------------------------------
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

    perform public.caution_settle_hold(v_claim.id, 'refunded',
        'You withdrew the claim before the handover was confirmed');

    delete from lf_claims where id = v_claim.id;

    if not exists (
        select 1 from lf_claims
         where item_id = v_claim.item_id and status = 'submitted'
    ) then
        update lf_items set status = 'open' where id = v_claim.item_id;
    end if;

    return true;
end;
$$;

revoke all on function public.lf_withdraw_claim(text, text) from public;
-- anon as well as authenticated, unchanged from 0102: the person who lost
-- something may never have made an account, and the claim token is their
-- credential. Their refund ledger row then carries a null actor_id, which is
-- honest — no session performed it.
grant execute on function public.lf_withdraw_claim(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. WHAT A CLAIM IS GOING TO COST, before the claim is filed.
--
-- The brief makes this an ethical requirement: state the cost before the claim is
-- filed, in plain numbers, in the sentence the user reads. That means the claim
-- form needs the number, and it must be the number the database will actually
-- charge — so the claim form asks the database, rather than computing it in a
-- browser where a modified figure would be a lie told to the claimant.
--
-- `live_claims` and `live_claim_limit` come back on the same call so the form can
-- say "you have 2 of 3 claims open" from the authority that enforces the cap.
-- Duplicating that number in the UI is how a limit starts being wrong on screen.
--
-- Reads nothing a caller could not already see except `declared_value`, which is
-- returned deliberately to the person about to be charged against it: they are
-- owed the estimate the finder typed, and it is not in lf_items_public (0120).
-- Session-only, because a caller who is not going to file a claim does not need
-- the quote, and anon has no way to open one.
-- ---------------------------------------------------------------------------
create or replace function public.caution_hold_preview(p_item_token text)
returns table (
    amount_inr integer,
    band text,
    declared_value_inr integer,
    live_claims integer,
    live_claim_limit integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller   uuid := auth.uid();
    v_declared integer;
    v_found    boolean;
begin
    if v_caller is null then
        return;
    end if;

    select true, i.declared_value into v_found, v_declared
      from lf_items i
     where i.public_token = p_item_token
       and i.flagged = false;

    if not coalesce(v_found, false) then
        return;
    end if;

    return query
    select h.amount_inr,
           h.band,
           v_declared,
           (select count(*)::integer from lf_claims c
             where c.claimant_id = v_caller and c.status in ('submitted', 'disputed')),
           3::integer;
      from public.caution_hold_for(v_declared) h;
end;
$$;

revoke all on function public.caution_hold_preview(text) from public;
grant execute on function public.caution_hold_preview(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. THE HOLD ON SOMEBODY'S OWN CLAIM, addressed by the claim token.
--
-- The claim panel has to show the cost again at the confirm step, and that page
-- is addressed by the claimant's single credential and is very often viewed
-- signed out (0105 is the precedent and states the reasoning). So this is granted
-- to anon as well, and the capability is the token's 128 bits, not a session.
--
-- WHAT IT LEAKS, checked honestly: the amount, the band, the state, the refund or
-- forfeit reason, and the listing's public token. All of it is either already
-- public (the item token is the address of a public listing, and 0120 kept
-- declared_value out of the view but the *hold* it produced is what the claim
-- form already shows to any signed-in caller) or is the claimant's own fact.
-- claim_token is NOT in the return shape — the same rule 0102 applies to
-- lf_finder_claims and 0105 applies to lf_claim_by_token: a door must not mint a
-- credential for a caller who is only allowed to spend one.
-- ---------------------------------------------------------------------------
create or replace function public.caution_hold_for_claim(p_claim_token text)
returns table (
    hold_id uuid,
    amount_inr integer,
    band text,
    state text,
    declared_value_inr integer,
    held_at timestamptz,
    settled_at timestamptz,
    reason text,
    item_token text,
    decided_by_name text
)
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_claim_token is null or btrim(p_claim_token) = '' then
        return;
    end if;

    return query
    select h.id,
           h.amount_inr,
           h.band,
           h.state,
           h.declared_value_inr,
           h.held_at,
           h.settled_at,
           h.reason,
           i.public_token,
           u.name::text
      from caution_holds h
      join lf_claims c on c.id = h.claim_id
      join lf_items i on i.id = c.item_id
      left join public.users u on u.id = h.decided_by
     where c.claim_token = p_claim_token
       and i.flagged = false;
end;
$$;

revoke all on function public.caution_hold_for_claim(text) from public;
grant execute on function public.caution_hold_for_claim(text) to anon, authenticated;

commit;
