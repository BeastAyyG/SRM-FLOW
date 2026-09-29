"use server";

import { revalidatePath } from "next/cache";
import { getClient } from "@/lib/lost-found/db";
import type { ItemStatus, Result } from "@/lib/lost-found/types";

/**
 * The two-sided handover.
 *
 * Every write in this file goes through a SECURITY DEFINER function in
 * 0102, not through a table update. That is not a style choice - direct
 * UPDATE on lf_claims is revoked, because the only way to authorise "this is
 * my claim" is to compare the caller's token against the row, and RLS cannot
 * see a value the caller supplied. See the comment block above
 * lf_claim_status() in the migration.
 *
 * The division of authority is deliberate:
 *
 *   finder confirms handover  -> session, because only the finder can know
 *                                they physically gave the object over
 *   owner confirms receipt    -> claim_token, because the person who lost an
 *                                item often never made an account
 *   reject                    -> session, finder only
 *   dispute                   -> either credential
 *
 * `claimed` is reachable only when both confirmations are present, and that is
 * enforced by a CHECK constraint in the database rather than by the order of
 * these calls.
 */

export type ConfirmationOutcome = {
    itemStatus: ItemStatus;
    itemToken: string;
    /** True only when this call is what closed it. */
    justCompleted: boolean;
};

/** A claim as the claimant is allowed to see it. */
export type ClaimProgress = {
    /**
     * The item's public token, resolved server-side from the claim token.
     *
     * It is returned so the claim page can drive the two-token RPCs without the
     * claimant having to keep two secrets. It is not a credential on its own —
     * it is the address of a public listing, already known to anyone who found
     * the item.
     */
    itemToken: string;
    /** The item's own status, which is what the handover actually moves. */
    itemStatus: ItemStatus;
    status: string;
    proofAnswer: string | null;
    finderConfirmed: boolean;
    ownerConfirmed: boolean;
    createdAt: string;
};

const NOT_FOUND = "That item could not be found.";

/**
 * The FINDER says "I handed it over". Authorised by session ownership.
 *
 * Takes the claim ID, not the claim token. The finder never holds the
 * claimant's token — lf_finder_claims() does not return it — and the SQL
 * signature is (text, uuid). Handing the finder the token would let one person
 * perform both halves of the handover and close the item alone.
 */
export async function finderConfirmsHandover(
    itemToken: string,
    claimId: string,
): Promise<Result<ConfirmationOutcome>> {
    return run("lf_finder_confirm", itemToken, {
        kind: "claim_id",
        value: claimId,
        signedOutMessage: "Sign in to confirm a handover.",
    });
}

/**
 * The OWNER says "I got it". This is the only path to `claimed`.
 *
 * Token-only by design: requiring a login here would exclude precisely the
 * people who lost an item and did not want to make an account, and they are
 * the half of the confirmation that matters most.
 */
export async function ownerConfirmsReceipt(
    itemToken: string,
    claimToken: string,
): Promise<Result<ConfirmationOutcome>> {
    return run("lf_confirm_receipt", itemToken, { kind: "claim_token", value: claimToken });
}

/**
 * Withdraw your own claim. Refused once the finder has confirmed, because that
 * is exactly the window where the second confirmation is the only thing
 * preventing a disputed handover from being closed silently.
 */
export async function withdrawClaim(
    itemToken: string,
    claimToken: string,
): Promise<Result<{ withdrawn: true }>> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("lf_withdraw_claim", {
        p_item_token: itemToken,
        p_claim_token: claimToken,
    });

    if (error) {
        console.error("[lost-found] withdraw failed:", error.message);
        return { ok: false, error: "Could not withdraw this claim." };
    }
    if (data !== true) {
        return {
            ok: false,
            error: "This claim can no longer be withdrawn — the handover is already confirmed.",
        };
    }

    revalidatePath(`/lost-found/${itemToken}`);
    revalidatePath(`/lost-found/claim/${itemToken}`);
    return { ok: true, data: { withdrawn: true } };
}

/**
 * The FINDER rejects a claim: it is not their item.
 *
 * Returns the item to open rather than closing it, because a rejected claim
 * says nothing about whether the listing is still wanted or is spam. A finder
 * rejecting one claimant must not be able to take the listing down.
 */
export async function finderRejectsClaim(
    itemToken: string,
    claimId: string,
): Promise<Result<ConfirmationOutcome>> {
    return run("lf_finder_reject", itemToken, {
        kind: "claim_id",
        value: claimId,
        signedOutMessage: "Sign in to respond to a claim.",
    });
}

/**
 * Either side disputes. The item goes to `disputed` and stops there.
 *
 * Terminal from the application's point of view: once two people disagree
 * about who owns an object, a self-service form is the wrong instrument. The
 * single campus officer is the escalation.
 */
export async function disputeClaim(
    itemToken: string,
    claimToken: string,
): Promise<Result<ConfirmationOutcome>> {
    return run("lf_raise_dispute", itemToken, { kind: "claim_token", value: claimToken });
}

/**
 * Read a claim from the claim token alone, so a signed-out claimant can follow
 * their own handover without an account.
 *
 * One argument, not two. The claimant holds exactly one credential and the page
 * is addressed by it; asking them for an item token as well would mean the
 * "you only need this link" promise was not true. lf_claim_by_token() resolves
 * the item side server-side.
 */
export async function getClaimProgress(
    claimToken: string,
): Promise<Result<ClaimProgress>> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("lf_claim_by_token", {
        p_claim_token: claimToken,
    });

    if (error) {
        console.error("[lost-found] claim status failed:", error.message);
        return { ok: false, error: "Could not load this claim." };
    }

    // The function is set-returning, so a mismatched token comes back as an
    // empty array rather than null.
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
        return { ok: false, error: NOT_FOUND };
    }

    return {
        ok: true,
        data: {
            itemToken: row.item_token,
            itemStatus: row.item_status as ItemStatus,
            status: row.status,
            proofAnswer: row.proof_answer ?? null,
            finderConfirmed: Boolean(row.finder_confirmed_at),
            ownerConfirmed: Boolean(row.owner_confirmed_at),
            createdAt: row.created_at,
        },
    };
}

/**
 * Which credential a given door takes.
 *
 * The finder's two functions are keyed by claim ID and by session; the
 * claimant's two are keyed by claim token. Passing the wrong one is a Postgres
 * "function does not exist" error rather than a no-op, so this is not
 * cosmetic — and it is the reason the finder never receives a claim token.
 */
type Credential =
    | { kind: "claim_id"; value: string; signedOutMessage: string }
    | { kind: "claim_token"; value: string; signedOutMessage?: string };

/**
 * Calls one of the definer functions and reports the resulting item status.
 *
 * The function returns a boolean with no detail, which is deliberate: a
 * caller must not be able to tell "no such claim" from "not your claim" from
 * the error. The item's status is therefore re-read from the public view
 * afterwards so the UI shows the truth rather than an assumption.
 */
async function run(
    fn: "lf_finder_confirm" | "lf_confirm_receipt" | "lf_finder_reject" | "lf_raise_dispute",
    itemToken: string,
    credential: Credential,
): Promise<Result<ConfirmationOutcome>> {
    const supabase = getClient();

    if (credential.signedOutMessage) {
        const { data: authData } = await supabase.auth.getUser();
        if (!authData?.user) {
            return { ok: false, error: credential.signedOutMessage };
        }
    }

    const { data, error } = await supabase.rpc(
        fn,
        credential.kind === "claim_id"
            ? { p_item_token: itemToken, p_claim_id: credential.value }
            : { p_item_token: itemToken, p_claim_token: credential.value },
    );

    if (error) {
        console.error(`[lost-found] ${fn} failed:`, error.message);
        return { ok: false, error: "That could not be completed. Please try again." };
    }
    if (data !== true) {
        return { ok: false, error: NOT_FOUND };
    }

    const status = await readItemStatus(itemToken);
    if (!status) {
        return { ok: false, error: NOT_FOUND };
    }

    revalidatePath(`/lost-found/${itemToken}`);
    revalidatePath(`/lost-found/claim/${itemToken}`);

    return {
        ok: true,
        data: {
            itemStatus: status,
            itemToken,
            // The item is only 'claimed' when both sides have confirmed, so this
            // is false whenever the other half is still outstanding.
            justCompleted: status === "claimed",
        },
    };
}

/**
 * Re-read the item through the public view. Never through lf_items: SELECT on
 * that table is revoked, and reading the view is also what guarantees the
 * response is assembled from the safe column list rather than a stray select *.
 */
async function readItemStatus(itemToken: string): Promise<ItemStatus | null> {
    const supabase = getClient();
    const { data, error } = await supabase
        .from("lf_items_public")
        .select("status")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (error || !data) return null;
    return data.status as ItemStatus;
}
