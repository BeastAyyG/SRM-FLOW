-- 0120_caution_declared_value.sql — what the item is said to be worth
--
-- CAUTION MONEY, migration 1 of 4. Block 0120-0129 belongs to this feature:
-- 0001-0011 is the schema layer, 0100-0109 the merged Lost & Found and officer
-- modules, 0110-0119 routing, 02xx timetable.
--
-- THIS IS NOT A PAYMENT SYSTEM. Nothing here moves money. There is no UPI, no
-- card, no provider, no webhook and no external account. `declared_value` and
-- the holds sized from it are entries in an internal campus ledger: a number on
-- a row that the app uses to make a false claim cost the claimant something.
-- See 0121 for the ledger itself.
--
-- WHY A HOLD AT ALL. Today a false claim is free. You can claim somebody's
-- found phone on a whim, waste the finder's time, force a handover round-trip,
-- and lose nothing. The owner's decision is that a claim must cost the claimant
-- something. The hold is that cost: it is sized from what the item is said to
-- be worth, taken when the claim opens, returned when both sides confirm the
-- handover or the claimant withdraws before handover, and kept only when an
-- officer adjudicates the claim as invented.
--
-- WHY `declared_value` IS OPTIONAL, in the same shape as `contact`:
-- every required field on this module's forms is a listing that never gets
-- posted. 0102:57-60 made exactly that argument for `contact` after lostlink
-- made it NOT NULL and rejected the form without it. A value estimate is worse
-- than a phone number in that respect — plenty of honest finders genuinely do
-- not know what a second-hand water bottle is worth, and a required field would
-- force them to invent a number, which is worse than no number. So the field is
-- optional and the policy in 0121 has a documented default for the unknown case.
--
-- THE UNIT IS WHOLE RUPEES, NOT PAISE, and that is a decision, not an accident:
--   * a student estimating a value types "18000", not "1800000". Paise would
--     invite a 100x error in the one direction that hurts — an inflated hold
--     prices a genuine owner out of claiming their own phone;
--   * every band in 0121 is denominated in tens and hundreds of rupees, so
--     sub-rupee precision would never change a hold amount;
--   * the ledger is an internal abstraction, not cash, so it needs no
--     subdivision. If real money is ever deposited, THIS COLUMN HAS TO BE
--     REDONE IN PAISE along with a legal and finance review — that is stated in
--     the column comment so nobody discovers it during a payments project.
-- Every amount column in this feature is therefore `integer` rupees. There is
-- no float anywhere: a ledger that rounds is a ledger that does not balance.
--
-- WHAT THIS COLUMN IS *ONLY* FOR: sizing the hold. It is not a valuation, not
-- an offer, not a compensation figure and not a promise that the campus will
-- make anybody whole. Nothing in 0121-0123 pays an owner anything. It is stated
-- in the UI copy for the same reason.
--
-- NOT IN `lf_items_public`. 0102 §6 built that view to keep `contact` out of a
-- browser's hands, and it enumerates its columns. `declared_value` is withheld
-- from it too, on the same reasoning and for a new reason: the claimant does not
-- need the raw estimate to be warned, they need the HOLD, and 0122's
-- caution_hold_preview() returns exactly that one number computed inside the
-- database. Widening a public view to display a figure is how a figure starts
-- being read as a valuation.

begin;

-- ---------------------------------------------------------------------------
-- The estimate. Nullable, and a null is a first-class answer rather than a gap.
--
-- The CHECK bounds both ends:
--   * `> 0` — "worth ₹0" is not an estimate, it is a way of writing "no hold",
--     and a claimant would learn to type it. Anything that suppresses the hold
--     entirely has to be impossible at the column, not merely discouraged in a
--     form. 0121's floor still applies on top of this.
--   * `<= 10_000_000` (one crore) — a typo guard, not a valuation ceiling. The
--     item types this module actually sees (ITEM_TYPE_SLUGS in
--     lib/lost-found/types.ts) top out well below that, and the hold is capped
--     independently at ₹500 in 0121, so an absurd value costs a claimant
--     nothing extra. What it does do is make a row look like a data-entry
--     failure in the officer's queue, and an adjudicator reading a screen that
--     says "declared worth ₹9,999,999,999" cannot tell whether the finder is
--     wrong or the form is broken.
--
-- The `is null or` shape is deliberate: a plain `check (declared_value > 0)`
-- evaluates to NULL for a NULL column, and CHECK constraints pass on NULL, so
-- it would work by accident. Written out, the intent survives someone later
-- adding `not null` to it.
-- ---------------------------------------------------------------------------
alter table lf_items
    add column if not exists declared_value integer
        check (declared_value is null
               or (declared_value > 0 and declared_value <= 10000000));

comment on column lf_items.declared_value is
    'What the poster says the item is worth, in WHOLE RUPEES (not paise). '
    'Optional; NULL means unknown and is a normal answer. Used ONLY to size the '
    'caution hold in 0121 - it is not a valuation, an offer, or a compensation '
    'figure, and nothing in this schema pays anyone. If real money is ever moved, '
    'this column must be re-cut in paise under a legal and finance review.';

-- NOTE: no `create index` here and no new policy. The estimate is read only on
-- paths that already fetch the item row by its primary key or its unique
-- public_token, so an index on it would be written for every listing and used by
-- nothing. The ledger's own indexes belong to 0121, which creates those tables.

-- ---------------------------------------------------------------------------
-- The owner may fill the estimate in after posting.
--
-- 0102:256-257 revoked table-wide UPDATE and granted exactly
-- (status, resolved_at, contact), because a column the owner can write is a
-- column they can use to close their own listing. Column grants are cumulative
-- in Postgres, so widening is a grant, not a revoke-then-regrant — and a
-- revoke-then-regrant in a single transaction on a live project is a window.
--
-- Is `declared_value` owner-writable after the fact? Yes, and it is safe for one
-- specific reason: 0121 captures the amount at hold time, on the hold row. A
-- finder who lists a phone and later edits the estimate downward cannot shrink a
-- hold that already exists, and cannot shrink the hold of a claim filed before
-- the edit. They can only make future claims cheaper. Since the hold deters the
-- CLAIMANT and is returned to them either way, a finder lowering the estimate
-- buys themselves nothing that the existing flow does not already give them for
-- free — they could complete the same two-sided handover without touching this
-- column at all. Raising it to deter an honest claimant is the closer worry, and
-- it is answered by the ceiling plus the fact that the claimant sees the number
-- before they file (0122's preview, rendered by the claim form).
-- ---------------------------------------------------------------------------
grant update (declared_value) on lf_items to authenticated;

-- ---------------------------------------------------------------------------
-- One index, one purpose: the officer's queue and the claimant's wallet both
-- resolve holds through an item, and `declared_value` is read on that path. A
-- partial index on the unknown rows would be premature; the table is a listings
-- table, not a fact table, and 0102 already indexes (kind, status), type,
-- created and owner. Nothing here needs a new index for the ledger itself —
-- those indexes belong to the files that create those tables.
-- ---------------------------------------------------------------------------

commit;
