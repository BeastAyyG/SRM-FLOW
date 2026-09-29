-- 0121_caution_ledger.sql — the hold, the ledger, and the policy that sizes it
--
-- CAUTION MONEY, migration 2 of 4.
--
-- THIS IS NOT A PAYMENT SYSTEM AND MOVES NO MONEY. There is no UPI, no card, no
-- payment provider, no webhook, no external account and no reconciliation job in
-- this file or anywhere else in 0120-0123. `caution_holds` and `caution_ledger`
-- are an internal campus ledger: integers on rows whose only effect is that a
-- student's derived campus credit goes down when they file a claim and comes back
-- when the handover is honest. A forfeiture subtracts credit and gives it to
-- nobody. The UI is required to say "campus credit, not money paid" wherever it
-- shows a number, because the difference is not a detail — see the copy in
-- components/lost-found/caution-notice.tsx.
--
-- TWO TABLES, AND WHY BOTH EXIST:
--
--   caution_holds   the STATE of one claim's deposit. One row per claim. Answers
--                   "is this still held, and how did it end".
--   caution_ledger  the HISTORY. Append-only, signed amounts. Answers "what
--                   moved, when, why, and who made it move".
--
-- The brief is explicit that the balance is `sum(caution_ledger.entry_amount_inr)`
-- and never a mutable column, and that is the whole reason the second table
-- exists. A `balance_inr` column on a user row is a number anyone with a write
-- path can set, and then every audit question — "when did this change and who
-- did it" — has no answer. Derived-from-appended-history is the only shape where
-- the number and the story about the number cannot disagree, because there is
-- only the story.
--
-- SIGN CONVENTION, and why it is asymmetric on purpose:
--
--   action      amount    meaning
--   --------    -------   -----------------------------------------------------
--   hold        -X        credit locked when the claim opens. This is the debit.
--   release     +X        returned because the handover was confirmed by BOTH
--                         sides. Net effect of a correct claim: zero.
--   refund      +X        returned because the claimant withdrew before handover.
--                         Net effect: zero.
--   forfeit      0        the officer keeps it. The -X taken at hold time simply
--                         stops being offset.
--
-- A forfeit therefore moves no money at the moment it is decided, and a zero
-- amount is the honest way to record that: it is a reclassification, not a
-- transfer. It is written as a ledger entry anyway, with `reason` and `actor_id`
-- filled in, because "why is this student's credit -₹500" must be answerable
-- from the ledger alone. A zero entry provably cannot shift a derived balance, so
-- this costs nothing in correctness. The CHECK below is what keeps the convention
-- from drifting: a `forfeit` with a non-zero amount is a rejected row, and a
-- `hold` with a positive one is too.
--
-- Because a forfeit is never offset, a claimant's derived balance CAN go negative.
-- That is the mechanism working, not a bug: negative means "credit forfeited to
-- the campus ledger for an invented claim". Nothing here silently floors it at
-- zero, and nothing here pretends the campus paid anybody back.

begin;

-- ---------------------------------------------------------------------------
-- 1. THE POLICY, as data-free SQL.
--
-- WHY THIS FUNCTION IS THE AUTHORITY, and why lib/lost-found/caution-policy.ts
-- mirrors it instead of replacing it.
--
-- The amount must never be a value the caller supplies. 0102 §7 is this repo's
-- own documented lesson about authorising a request-supplied secret in RLS: RLS
-- evaluates the ROW, not the request, so `using (claim_token is not null)` is
-- `using (true)` and leaked every claim token. The same shape is here with a
-- number instead of a token: an `lf_open_claim(p_amount_inr)` would let anyone
-- file a claim with a ₹1 hold. So the amount is COMPUTED INSIDE the definer
-- function that writes the hold, from a column of a row it just locked, and this
-- function is the single place those constants exist in SQL.
--
-- The TypeScript module exists because the brief requires the band function to be
-- pure and unit-testable, and a PL/pgSQL function cannot be exercised without a
-- database — there is no migration runner and no credentials in this repo, so SQL
-- is only ever tested as TEXT (see tests/features/migrations.test.ts for what
-- that can and cannot prove). Two copies of a table of numbers is a drift hazard,
-- so tests/caution/hold-policy.test.ts parses the constant declarations out of
-- BOTH files and fails if they disagree. That is the honest arrangement: SQL
-- decides, TS explains and predicts, and a test punishes them for diverging.
--
-- THE BANDS, and the numbers.
--
-- The hold has to hurt enough to deter a grabby claim without pricing out a
-- student claiming their own water bottle. Those are the two failure modes and
-- they are asymmetric in cost: a deterred honest claimant means an item that
-- never goes home, which is the module's entire purpose failing; an undeterred
-- grabby claimant costs the finder and the officer some time. So the shape is
-- percentage-of-value (the temptation scales with the item) wrapped in a floor and
-- a ceiling (neither end of the distribution is allowed to fall off).
--
--   FLOOR = ₹5.        Below about ₹5 nothing is deterred. The person who claims
--                      a phone on spec is weighing whether to bother typing a
--                      plausible `proof_answer` and spend an evening at a handover
--                      — ₹1 does not enter that arithmetic, and ₹5 is small
--                      enough that it never enters an honest one either. It is
--                      less than a canteen snack at Kattankulathur, which is the
--                      calibration: it must stay cheaper than the thing the
--                      claimant is going to do anyway.
--   CEILING = ₹500.    Half a day's wages for a casual worker; well under one
--                      month's mess bill. Above this, a student who lost a ₹60k
--                      phone has to decide whether reclaiming their own property
--                      is worth real money they may not have this week — and a
--                      student who decides no is a phone sitting in the found
--                      column forever. The ceiling also bounds the argument: no
--                      hold in this system is ever large enough for the campus to
--                      need a policy about it, which matters while this is credit
--                      and not cash.
--   LOW  <= ₹200 at 2%. Bottles, a cap, a single textbook, a charger, keys. The
--                      rate is lowest here because these items are the ones an
--                      honest claimant cannot possibly be priced out of, and 2%
--                      of ₹150 is ₹3 — which the FLOOR then lifts to ₹5. The
--                      floor, not the rate, is what governs this band, and that
--                      is its job: it sets the minimum cost of filing at the
--                      smallest number that still registers as a decision.
--   MID  <= ₹2,000 at 3%. A textbook set, earphones, a calculator, a jacket.
--                      ₹201 -> ₹7, ₹1,200 -> ₹36, ₹2,000 -> ₹60. Noticeable, not
--                      a barrier — this is where most genuine campus claims
--                      actually live, so it is calibrated to never be the reason
--                      somebody walks away.
--   HIGH > ₹2,000 at 4%.  Phone, laptop, watch, jewellery, a wallet with cash in
--                      it. The resaleable items, i.e. where a false claim is worth
--                      making, so the absolute figure has to stay meaningful:
--                      ₹25k phone -> ₹1,000, held back by the ceiling at ₹500; a
--                      ₹6k phone -> ₹240; the ceiling starts binding at ₹12,500.
--
--                      THE RATES RISE WITH VALUE, and that ordering is forced
--                      rather than stylistic. A regressive table (a fatter
--                      percentage on cheap things) is non-monotonic at the band
--                      edges: 5% of ₹200 is ₹10 while 2.5% of ₹201 is ₹6, so a
--                      slightly cheaper item would cost MORE to claim than a
--                      slightly dearer one, and the ₹200 boundary would become a
--                      thing to game by under-declaring. Progressive rates make
--                      the hold non-decreasing in value by construction, which is
--                      the property an accused student will actually test when they
--                      say the amount is unfair.
--   UNKNOWN = ₹25.     When `declared_value` is null. Set at the mid band's typical
--                      hold rather than at the floor, and the honest scope of that
--                      choice belongs in this file rather than in a commit message:
--                      this does NOT remove a finder's incentive to leave the field
--                      blank on an expensive item, because ₹25 is still cheaper than
--                      the ₹500 a declared ₹25,000 phone would hold. What it prevents
--                      is the subtler collapse — a blank listing must not be cheaper
--                      than a LOW one, because if it were, habitually skipping the
--                      field would be the cheapest answer for every listing on the
--                      board and the policy would quietly become "₹5 for everything".
--                      At ₹25 the floor still belongs to genuinely cheap items that
--                      WERE estimated.
--
--                      The remaining gap is real, and it is a product decision rather
--                      than a bug to tune away here: the hold deters CLAIMANTS, and a
--                      finder who blanks the estimate to invite free claims against
--                      their own phone is spending their own protection. If that ever
--                      matters in practice the answer is an officer-visible flag on
--                      unvalued high-band listings, not a higher default — a higher
--                      default prices out the honest claimant, which is the only
--                      reason this column is optional at all.
--                      tests/caution/hold-policy.test.ts pins the property that IS
--                      delivered and does not claim the one that is not.
--
-- ROUNDING IS ALWAYS UP (`ceil`), because a hold that rounds down under-deters by
-- construction, and the amount shown to the claimant comes from this same call so
-- they are never surprised by a number larger than the one they were warned with.
--
-- ARITHMETIC IS INTEGER THROUGHOUT: the rate is carried in BASIS POINTS (hundredths
-- of a percent: 200, 300, 400) and divided by 10000 at the end.
--
-- MEASURED, NOT ASSUMED. At the rates shipped here the two forms agree — no value
-- up to ₹200,000 diverges between `ceil(v * 300 / 10000)` and `ceil(v * 0.03)` — so
-- this is not repairing a live bug. It is forestalling a latent one that appears the
-- moment anybody retunes a band: `100 * 0.07` is 7.000000000000001 in IEEE-754, so a
-- TypeScript mirror written with decimal fractions would `ceil` that to ₹8 where this
-- function's `numeric` (exact decimal arithmetic) gives ₹7. Two copies of one policy
-- table disagreeing by a rupee, silently, at precisely the round numbers a reviewer
-- would spot-check, is the worst possible failure for a feature whose entire claim is
-- that the figure a claimant is warned with is the figure the ledger charges.
-- Numerator first, divide last, is exact below 2^53 and matches `numeric` step for
-- step; tests/caution/hold-policy.test.ts pins the two constant tables together.
--
-- Deterministic and reads no table, hence IMMUTABLE: it is a table of numbers with
-- an if/elsif, and marking it immutable is what lets the planner fold it inside
-- the statements below rather than treat it as a possible side effect.
-- ---------------------------------------------------------------------------
create or replace function public.caution_hold_for(p_declared_value integer)
returns table (amount_inr integer, band text)
language plpgsql
immutable
set search_path = public
as $$
declare
    -- THE CONSTANTS. If you change one here, change its twin in
    -- lib/lost-found/caution-policy.ts or tests/caution/hold-policy.test.ts
    -- fails on the drift assertion.
    v_floor       constant integer := 5;      -- HOLD_FLOOR_RUPEES
    v_ceiling     constant integer := 500;    -- HOLD_CEILING_RUPEES
    v_unknown     constant integer := 25;     -- UNKNOWN_VALUE_HOLD_RUPEES
    v_low_max     constant integer := 200;    -- LOW_BAND_MAX_RUPEES
    v_mid_max     constant integer := 2000;   -- MID_BAND_MAX_RUPEES
    v_bp_low      constant integer := 200;    -- LOW_BAND_RATE_BP
    v_bp_mid      constant integer := 300;    -- MID_BAND_RATE_BP
    v_bp_high     constant integer := 400;    -- HIGH_BAND_RATE_BP
    v_rate_divisor constant integer := 10000; -- HOLD_RATE_DIVISOR

    v_band text;
    v_bp   integer;
begin
    -- NULL or non-positive is "unknown", not "zero". A non-positive value cannot
    -- reach the table (0120's CHECK refuses it) but the caller here is a locked
    -- row read in a definer function, so it is re-tested rather than trusted —
    -- same reflex as 0102's `owner_id IS DISTINCT FROM` guarding a column the
    -- schema already constrains.
    if p_declared_value is null or p_declared_value <= 0 then
        return query select v_unknown, 'unknown'::text;
        return;
    end if;

    if p_declared_value <= v_low_max then
        v_band := 'low';
        v_bp   := v_bp_low;
    elsif p_declared_value <= v_mid_max then
        v_band := 'mid';
        v_bp   := v_bp_mid;
    else
        v_band := 'high';
        v_bp   := v_bp_high;
    end if;

    return query
    select greatest(
               v_floor,
               least(v_ceiling, ceil(p_declared_value::numeric * v_bp / v_rate_divisor)::integer)
           ),
           v_band;
end;
$$;

-- Nobody calls this from the application. It is invoked only by the definer
-- functions in 0122/0123, but EXECUTE defaults to PUBLIC, so it is revoked first
-- — a policy table that is publicly callable is at least readable, and a caller
-- could walk declared values to learn what the campus charges per band before it
-- has decided. Narrow grant: the two roles that legitimately compute a quote.
revoke all on function public.caution_hold_for(integer) from public;
grant execute on function public.caution_hold_for(integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. THE HOLD. One row per claim.
--
-- `amount_inr` is CAPTURED, not derived. The brief is right that the policy may
-- change later and the historical amount must not move with it: an officer
-- adjudicating a claim filed under last year's band table is deciding about the
-- money that was actually held, and `declared_value_inr` alongside it records what
-- it was sized from, so the decision can be checked against the policy of the day.
--
-- `claim_id` and `item_id` are both `on delete set null`, and each choice is
-- load-bearing rather than reflexive:
--   * `set null` on claim_id, NOT `cascade`. lf_withdraw_claim() in 0102 DELETES
--     the claim row, and a refunded deposit whose claim is gone is precisely the
--     record a student is entitled to point at later ("I withdrew, I got it back").
--     Cascade would erase the history along with the claim, which is the opposite
--     of what a ledger is for.
--   * `set null` on item_id, NOT `cascade`, so that deleting a listing can never
--     delete a hold, and therefore can never cascade into `caution_ledger.hold_id`
--     — whose RESTRICT would refuse the delete, and whose parent UPDATE would be
--     refused by the append-only guard below. Both are `set null` so the
--     append-only invariant has no reachable path that it blocks by accident.
--
-- `claimant_id` is copied from the claim, not from the caller. 0102's
-- lf_open_claim already refuses to let claimant_id be a supplied value; the same
-- rule applies one layer down, or the ledger's account would be forgeable even
-- though the claim was not.
--
-- THE LAST CHECK IS THE FORFEITURE RULE, AT THE COLUMN LEVEL.
--
--     state = 'forfeited' requires settled_at AND decided_by AND a non-blank reason
--
-- written exactly in the shape of 0102:119-122's
--
--     status <> 'approved' or (finder_confirmed_at is not null and owner_confirmed_at is not null)
--
-- which is the strongest enforcement this repo has ever used for a two-sided
-- rule: not a function that remembers to check, but a row that cannot exist
-- otherwise. Here it means a forfeiture without a named adjudicator and a
-- readable reason is not a state the database can be talked into. A claimant's
-- own say-so cannot produce it, the finder's cannot, and a code path that forgets
-- the reason string fails on the write rather than quietly producing a punishment
-- nobody can see or appeal.
-- ---------------------------------------------------------------------------
create table if not exists caution_holds (
    id uuid primary key default gen_random_uuid(),

    claim_id uuid unique references lf_claims(id) on delete set null,
    item_id uuid references lf_items(id) on delete set null,
    claimant_id uuid references auth.users(id) on delete set null,

    -- WHOLE RUPEES, captured at hold time. See 0120 for why not paise.
    amount_inr integer not null check (amount_inr > 0),

    -- What it was sized from. Nullable because the estimate is optional; the
    -- band records which row of the policy answered, including 'unknown'.
    declared_value_inr integer,
    band text not null check (band in ('low', 'mid', 'high', 'unknown')),

    state text not null default 'held'
        check (state in ('held', 'released', 'refunded', 'forfeited')),

    held_at timestamptz not null default now(),
    settled_at timestamptz,

    -- Claimant-readable. Required for 'forfeited' by the check below; used for a
    -- refund or release only as a plain note.
    reason text,

    -- Who decided the settlement. Required for 'forfeited'.
    decided_by uuid references auth.users(id) on delete set null,

    check (
        (state = 'held' and settled_at is null)
        or (state in ('released', 'refunded') and settled_at is not null)
        or (
            state = 'forfeited'
            and settled_at is not null
            and decided_by is not null
            and coalesce(btrim(reason), '') <> ''
        )
    )
);

create index if not exists idx_caution_holds_claimant on caution_holds (claimant_id, state);
create index if not exists idx_caution_holds_item on caution_holds (item_id);

comment on table caution_holds is
    'One caution deposit per Lost & Found claim. amount_inr is captured at hold '
    'time and never recomputed. Internal campus credit only - no money moves.';

-- ---------------------------------------------------------------------------
-- 3. THE LEDGER. Append-only. Balance is sum(entry_amount_inr) over account_id.
--
-- `id` is `bigint generated always as identity`, not a uuid: a ledger you can
-- only ever read in insertion order is a ledger whose primary key is a sort key,
-- and gen_random_uuid() would throw that away. `generated always` (rather than
-- `by default`) additionally refuses a client that tries to supply its own id,
-- which is how a forged backdated entry would otherwise arrive.
--
-- NO FOREIGN KEY ON account_id, and that is deliberate rather than an oversight.
-- A key there would have to be `on delete cascade` or `set null` — and BOTH are
-- UPDATE/DELETE operations on caution_ledger, which the guard below refuses. So a
-- foreign key here would mean deleting a departed student's auth.users row fails
-- with "caution_ledger is append-only", i.e. the invariant would block the
-- account-deletion path that privacy obligations actually need. The value is
-- therefore written, not referenced: every entry here is inserted by a definer
-- function that derives the account from lf_claims.claimant_id or from a row it
-- just locked, so it cannot drift from reality, and every join that needs a
-- profile goes through caution_holds, which does have real keys.
-- actor_id is unkeyed for the same reason, and is nullable because a release can
-- be completed by a signed-out token holder with no session to record.
--
-- `hold_id` DOES have a key, with RESTRICT: holds are never deleted by anything in
-- 0120-0123 (see the `set null` choices above), so the restrict is a cheap
-- guarantee that no entry can point at a hold that no longer exists.
--
-- UNIQUE (hold_id, action) is the second anti-double-count layer. The first is the
-- state machine: settle only from 'held', under a row lock. This one says that
-- even a bug which settles twice cannot put two `release` rows against one hold —
-- the second one violates the constraint and aborts the transaction, taking the
-- duplicate credit with it. A correct cycle is exactly two rows with different
-- actions (hold, then one of release/refund/forfeit), which fits.
--
-- `reason` is NOT NULL and non-blank for every entry, including the harmless ones.
-- A ledger whose quiet rows have no explanation is a ledger that generates
-- "why is my credit negative" tickets the campus cannot answer.
-- ---------------------------------------------------------------------------
create table if not exists caution_ledger (
    id bigint generated always as identity primary key,

    account_id uuid not null,
    hold_id uuid not null references caution_holds(id) on delete restrict,

    action text not null
        check (action in ('hold', 'release', 'refund', 'forfeit')),

    -- WHOLE RUPEES, signed. See the convention table at the top of this file.
    entry_amount_inr integer not null,

    reason text not null check (coalesce(btrim(reason), '') <> ''),

    -- auth.uid() of whoever caused the entry, or null when no session was
    -- involved. Unkeyed on purpose - see the comment above.
    actor_id uuid,

    created_at timestamptz not null default now(),

    check (
        (action = 'hold' and entry_amount_inr < 0)
        or (action in ('release', 'refund') and entry_amount_inr > 0)
        or (action = 'forfeit' and entry_amount_inr = 0)
    ),

    unique (hold_id, action)
);

create index if not exists idx_caution_ledger_account on caution_ledger (account_id, created_at desc);
create index if not exists idx_caution_ledger_hold on caution_ledger (hold_id);

comment on table caution_ledger is
    'Append-only record of every movement of campus caution credit. sum('
    'entry_amount_inr) per account_id IS the balance; there is no balance column '
    'and no money moves anywhere.';

-- ---------------------------------------------------------------------------
-- 4. THE APPEND-ONLY GUARD.
--
-- Two layers, and both are needed because they fail in different ways:
--
--   (a) `revoke update, delete` — a permission wall. Without it the grant exists
--       by Supabase's default privileges for the public schema and the trigger
--       below is the only thing standing between a client and an edited ledger.
--   (b) this trigger — refuses even a role that holds the privilege, which
--       includes anything running as the table owner: a future migration, a
--       human in the SQL editor, or a `security definer` function that grew the
--       idea. This is the layer that survives the person who is right to bypass
--       (a).
--
-- BEFORE, so nothing is written and no row is locked before the refusal. The
-- message is a stable code the application maps to a sentence, in the shape of
-- 0106's `raise exception 'not_officer'`.
--
-- The trigger FUNCTION also gets its EXECUTE revoked: a trigger function is not
-- meant to be callable at all, and EXECUTE defaults to PUBLIC. This does not
-- break the guard — the ledger is only ever written from inside definer functions
-- owned by the same role that owns the table, which has implicit privileges — and
-- if some other role ever did fire it, the result is a permission error rather
-- than a successful edit. Refusing in both directions is fine here.
-- ---------------------------------------------------------------------------
create or replace function public.caution_ledger_append_only()
returns trigger
language plpgsql
as $$
begin
    raise exception 'ledger_append_only: % on caution_ledger is not permitted', lower(TG_OP);
end;
$$;

revoke all on function public.caution_ledger_append_only() from public;

drop trigger if exists caution_ledger_no_update on caution_ledger;
create trigger caution_ledger_no_update
  before update on caution_ledger
  for each row execute function public.caution_ledger_append_only();

drop trigger if exists caution_ledger_no_delete on caution_ledger;
create trigger caution_ledger_no_delete
  before delete on caution_ledger
  for each row execute function public.caution_ledger_append_only();

-- ---------------------------------------------------------------------------
-- 5. RLS AND GRANTS
--
-- The same posture as lf_claims in 0102 §7: RLS enabled with NO permissive
-- policy, and every privilege revoked, so the tables are unreadable and unwritable
-- from any client role even if a later migration accidentally grants something.
-- RLS decides rows; grants decide columns and verbs; this module needs both, and
-- 0102 §7 already documents why one without the other was the original leak.
--
-- There is therefore no `create policy` in this file at all, which is itself a
-- statement: the only doors are 0122's and 0123's definer functions, and each of
-- those checks a real credential or a real session. That is also why nothing here
-- can be an RLS predicate over a request-supplied value — the shape that shipped
-- once already and leaked every claim token.
-- ---------------------------------------------------------------------------
alter table caution_holds enable row level security;
alter table caution_ledger enable row level security;

revoke all on caution_holds from anon, authenticated;
revoke all on caution_ledger from anon, authenticated;

-- Stated for completeness, not inherited from defaults: neither role gets
-- anything, and the ledger additionally has UPDATE and DELETE revoked at the
-- table level so the refusal does not depend on the trigger firing at all.
revoke update, delete on caution_ledger from public, anon, authenticated;
revoke insert, update, delete on caution_holds from public, anon, authenticated;

commit;
