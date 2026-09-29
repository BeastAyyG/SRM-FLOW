-- 0105_lost_found_claim_lookup.sql — resolving a claim from its token alone
--
-- WHY THIS MIGRATION EXISTS, because it is a gap the brief did not anticipate.
--
-- 0102 exposes lf_claim_status(p_item_token, p_claim_token), which needs BOTH
-- tokens. The claimant's own page is /lost-found/claim/<token>, addressed by the
-- claim token alone: that single token is what they were handed, it is the only
-- thing they can realistically keep safe, and it is the whole point of not
-- requiring an account. A page that can only be reached with one token needs a
-- door that accepts one token.
--
-- SECURITY — this is not a widening, and it is worth being precise about why:
--
--   * the caller must PRESENT a 128-bit claim_token, which is exactly the
--     credential lf_confirm_receipt() already accepts;
--   * the function returns only the row that token matches, so holding one
--     token tells you nothing about any other claim;
--   * claim_token is not in the return shape, so this cannot be used to mint a
--     second credential from a first one;
--   * knowing an ITEM token does not let you call this - there is no item-token
--     only variant, deliberately, because that is the direction that would
--     expose other people's claims.
--
-- It is granted to anon as well as authenticated. The claimant is very often
-- signed out — that is the entire reason the claim path is token-addressed
-- rather than session-addressed. The capability lives in the token's 128 bits of
-- unpredictability, not in a session, and it is stated here explicitly so it is
-- not later mistaken for sloppy RLS.
--
-- item_status is included because it is already public: lf_items_public exposes
-- it to anyone holding the item token.

begin;

create or replace function public.lf_claim_by_token(p_claim_token text)
returns table (
    claim_id uuid,
    item_token text,
    item_status text,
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
    -- No rows for a wrong token, same as every other door in this module: a
    -- caller must not be able to distinguish "no such claim" from "wrong
    -- claim".
    return query
    select c.id,
           i.public_token,
           i.status,
           c.status,
           c.proof_answer,
           c.finder_confirmed_at,
           c.owner_confirmed_at,
           c.created_at
      from lf_claims c
      join lf_items i on i.id = c.item_id
     where c.claim_token = p_claim_token
       and i.flagged = false;
end;
$$;

revoke all on function public.lf_claim_by_token(text) from public;
grant execute on function public.lf_claim_by_token(text) to anon, authenticated;

commit;
