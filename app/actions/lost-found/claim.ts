"use server";

/**
 * Open a claim on a found item.
 *
 * THE TWO-SIDED CLAIM IS THE POINT OF THIS MODULE.
 *
 * lostlink's mark_claimed() let ONLY the finder close an item. The person who
 * lost it — who had just matched it — had no way to agree or object, and the
 * finder could declare the item returned regardless. That is the same bug shape
 * as the discarded resolution photo in work-console.tsx and the anonymous
 * RESOLVED write in update-report.ts: whoever closes it asserts that it closed.
 *
 * So closing is split. This action is only the FIRST half — the claimant states
 * a case and the item moves to claim_pending. Nothing is closed here. The other
 * half is in confirm.ts.
 *
 * A match is not proof and is not treated as proof anywhere in this file. The
 * cascade in search.ts produces candidates; this produces a claim; a human on
 * each side decides.
 *
 * Every write goes through lf_open_claim() in 0102, which is SECURITY DEFINER.
 * Direct access to lf_claims is revoked: the only way to authorise "this claim
 * is mine" is to compare a credential against the row, and RLS cannot see a
 * value the caller supplied. See the comment block above lf_claim_status() in
 * the migration.
 */

import { revalidatePath } from "next/cache";
import { randomBytes } from "crypto";
import { getClient, PUBLIC_ITEMS_VIEW } from "@/lib/lost-found/db";
import { claimCapSentence } from "@/lib/lost-found/caution-policy";
import type { Result } from "@/lib/lost-found/types";

/** Minimum length. Below this a claim is not distinguishable from a guess. */
const MIN_PROOF_LENGTH = 15;

export type OpenClaimInput = {
    /** Public token of the item being claimed. */
    itemToken: string;
    /**
     * What the claimant knows that the listing does not. Free text, and
     * optional — the point of the two-sided flow is that this is a starting
     * point for a conversation, not a password.
     */
    proofAnswer?: string;
};

/**
 * What the claimant gets back. Deliberately narrow.
 *
 * It does NOT include the claim row: SELECT on lf_claims is revoked, so there
 * is nothing to return, and assembling a "claim" object here would mean
 * inventing fields the database never confirmed.
 */
export type OpenClaimResult = {
    /** The new claim's id. An identifier, not a credential. */
    claimId: string;
    /**
     * The claimant's ONLY credential for the second half of the handover.
     * Shown exactly once, on a page that is never re-rendered from a URL the
     * server can be made to re-serve, and never emailed or logged. Anyone
     * holding this path can confirm receipt.
     */
    claimPath: string;
    /**
     * What was actually held, read back from the ledger row the same RPC just
     * wrote. Null means the hold could not be read — which happens when the
     * caution migrations are not applied on this project, and is reported as
     * "unknown" rather than as ₹0. A money screen that guesses is worse than one
     * that admits it cannot see.
     *
     * Read back rather than computed here: this file never numbers the deposit,
     * because the number that gets charged is the database's, not the caller's.
     */
    holdAmountInr: number | null;
};

/**
 * A claim as the FINDER sees it, for the in-claims list on their own item.
 *
 * claim_token is absent by construction — lf_finder_claims() does not select
 * it. The finder must never hold the claimant's confirmation credential.
 */
export type FinderClaim = {
    claimId: string;
    status: string;
    proofAnswer: string | null;
    finderConfirmed: boolean;
    ownerConfirmed: boolean;
    createdAt: string;
};

/**
 * Open a claim.
 *
 * Requires a session. lf_open_claim() authorises against auth.uid(): opening a
 * claim is an act taken against somebody else's listing, so it needs a real
 * principal behind it. (Confirming receipt is different and is token-only — see
 * confirm.ts.) The item's ownership check lives in the RPC, not here, because
 * `owner_id` is deliberately not a column of the public view.
 */
export async function openClaim(
    input: OpenClaimInput,
): Promise<Result<OpenClaimResult>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to claim this item." };
    }

    const proof = input.proofAnswer?.trim() ?? "";
    if (proof.length < MIN_PROOF_LENGTH) {
        return {
            ok: false,
            error: "Describe the item as you remember it — a sentence about what it looks like is enough.",
        };
    }

    // UX only. lf_open_claim() re-checks everything this reads, so a stale or
    // racing value here cannot widen what the caller is allowed to do — it only
    // chooses which sentence the user sees. owner_id is read nowhere: adding it
    // to the view to do this check in JS would leak identity into a shape that
    // is public by design.
    const { data: item, error: itemError } = await supabase
        .from(PUBLIC_ITEMS_VIEW)
        .select("id, status")
        .eq("public_token", input.itemToken)
        .maybeSingle();

    if (itemError) {
        console.error("[lost-found] claim item read failed:", itemError.message);
        return { ok: false, error: "Could not load that item." };
    }
    if (!item) {
        return { ok: false, error: "That item no longer exists." };
    }
    if (item.status !== "open") {
        return {
            ok: false,
            error:
                item.status === "claim_pending"
                    ? "Someone has already claimed this item. Check your messages."
                    : "This item is no longer open to claims.",
        };
    }

    // The claim_token is the claimant's credential for confirming receipt, so it
    // is 128 bits of CSPRNG. It is NOT derived from the item id, and it is not a
    // counter — a guessable claim token would let anyone close somebody else's
    // handover.
    const claimToken = randomBytes(16).toString("hex");

    // One call, not check-then-insert. The RPC takes the item lock and enforces
    // "still open", "one live claim" and "not your own item" inside the same
    // statement that writes, which is what removes the TOCTOU race.
    //
    // Since 0122 that same statement also creates the caution hold and appends the
    // ledger debit, from `declared_value` read under the item lock — see
    // getHoldPreview() in caution.ts for why no amount is passed here.
    const { data: claimId, error: claimError } = await supabase.rpc("lf_open_claim", {
        p_item_token: input.itemToken,
        p_claim_token: claimToken,
        p_proof_answer: proof,
    });

    if (claimError) {
        console.error("[lost-found] open claim failed:", claimError.message);
        // The concurrency cap is the one refusal 0122 raises rather than returns as
        // null, and it is the one the caller can act on. Collapsing refusals into an
        // indistinguishable null exists to stop somebody probing the state of
        // ANOTHER person's listing; how many claims you yourself have open is a fact
        // about your own account, and hiding it would just produce a wrong sentence.
        if (claimError.message.includes("too_many_live_claims")) {
            return { ok: false, error: claimCapSentence() };
        }
        return { ok: false, error: "Could not submit the claim. Please try again." };
    }

    // null is returned for every refusal — not open, already claimed, your own
    // item, gone. The RPC collapses them on purpose so a caller cannot probe
    // which applied, so this message does too.
    if (!claimId) {
        return { ok: false, error: "This item is no longer open to claims." };
    }

    revalidatePath(`/lost-found/${input.itemToken}`);

    // Read back what the same RPC just held, so the claimant is told the real
    // number rather than the number the form predicted. Never computed here.
    const { data: holdRow } = await supabase.rpc("caution_hold_for_claim", {
        p_claim_token: claimToken,
    });
    const held = Array.isArray(holdRow) ? holdRow[0] : holdRow;
    const holdAmountInr =
        typeof held?.amount_inr === "number" && Number.isFinite(held.amount_inr)
            ? held.amount_inr
            : null;

    // Returned exactly once. Not logged, not emailed: an email is a copy in
    // somebody else's system, and this is a bearer credential.
    return {
        ok: true,
        data: {
            claimId: claimId as string,
            claimPath: `/lost-found/claim/${claimToken}`,
            holdAmountInr,
        },
    };
}

/**
 * The claims on the CALLER's OWN item, so the finder can confirm or reject
 * them.
 *
 * Authorised by ownership inside lf_finder_claims(), not by the public token:
 * knowing a token is what lets you view a listing, and it must not also be what
 * lets you act as its owner.
 *
 * `claim_token` is not in the payload. See FinderClaim.
 */
export async function getFinderClaims(
    itemToken: string,
): Promise<Result<FinderClaim[]>> {
    const supabase = getClient();

    const { data, error } = await supabase.rpc("lf_finder_claims", {
        p_item_token: itemToken,
    });

    if (error) {
        console.error("[lost-found] finder claims failed:", error.message);
        return { ok: false, error: "Could not load the claims on this item." };
    }

    const rows = (data ?? []) as Array<{
        claim_id: string;
        status: string;
        proof_answer: string | null;
        finder_confirmed_at: string | null;
        owner_confirmed_at: string | null;
        created_at: string;
    }>;

    // An empty list covers "no claims", "not your item" and "signed out" alike.
    // The UI renders the same empty state for all three, so this is not a
    // distinguishable probe.
    return {
        ok: true,
        data: rows.map((row) => ({
            claimId: row.claim_id,
            status: row.status,
            proofAnswer: row.proof_answer ?? null,
            finderConfirmed: Boolean(row.finder_confirmed_at),
            ownerConfirmed: Boolean(row.owner_confirmed_at),
            createdAt: row.created_at,
        })),
    };
}
