"use server";

/**
 * The caution ledger's application layer.
 *
 * THREE RULES EVERY FUNCTION HERE OBEYS, because none of them is automatic.
 *
 * 1. NO AMOUNT EVER COMES FROM THIS FILE, AND NONE COMES FROM A FORM. There is no
 *    `holdAmount` argument on any call below, and there is no signature anywhere in
 *    0120-0123 that accepts one. The amount is computed inside
 *    `caution_hold_for()` (0121) from `lf_items.declared_value` read under the
 *    item's row lock, by `lf_open_claim()` (0122), in the same transaction that
 *    inserts the claim. Authorising a request-supplied number would be the shape of
 *    the bug 0102 §7 documents at length — RLS evaluates the ROW and cannot see the
 *    REQUEST, so anything a caller asserts has to be re-derived server-side, and
 *    the earlier iteration of this module leaked every claim token learning that
 *    the hard way.
 *
 * 2. SERVER ACTIONS AUTHORISE THEMSELVES. Middleware never runs for a server
 *    action: Next dispatches by action id, not by path, so a caller posting directly
 *    to /officer's adjudicate action bypasses the /officer gate entirely. Officer
 *    authority is therefore decided inside `caution_adjudicate_dispute()` and
 *    `caution_dispute_queue()`, which resolve auth.uid() against
 *    public.users.role in the database — the same arrangement as 0106's
 *    `officer_post_update`, and app/actions/officer-case.ts:14-27 states the reason.
 *    The checks below only ask politely first, to produce a readable message rather
 *    than an exception.
 *
 * 3. NOTHING HERE READS lf_claims OR caution_holds DIRECTLY. Both tables have every
 *    privilege revoked and no permissive policy, so the only reachable paths are the
 *    definer functions, and a client that tried `.from("caution_holds")` gets a
 *    permission error rather than rows. `console.error` carries the SQL message for
 *    the operator; the user gets a sentence.
 *
 * WHAT THIS IS NOT: a payment system. No provider, no UPI, no card, no cash, no
 * webhook. Every number here is campus credit on an internal ledger. See
 * lib/lost-found/caution-policy.ts's header for what real deposits would require.
 */

import { revalidatePath } from "next/cache";
import { getClient } from "@/lib/lost-found/db";
import type {
    CautionHold,
    CautionLedgerEntry,
    CautionSummary,
    DisputeOutcome,
    DisputeQueueRow,
    HoldBand,
    HoldQuote,
    HoldState,
    ItemKind,
    ItemStatus,
    LedgerAction,
    Result,
} from "@/lib/lost-found/types";
import { DISPUTE_OUTCOMES, HOLD_BANDS, HOLD_STATES, LEDGER_ACTIONS } from "@/lib/lost-found/types";

/** The quote shown BEFORE a claim is filed, so the cost is never discovered after. */
export type HoldPreview = HoldQuote & {
    /** The estimate the finder or reporter gave, if any. Null means unknown. */
    declaredValueInr: number | null;
    /** The caller's live claims, counted by the database that enforces the cap. */
    liveClaims: number;
    liveClaimLimit: number;
};

/** Refusal codes raised by 0123, mapped to sentences. */
const ADJUDICATION_ERRORS: Record<string, string> = {
    not_officer:
        "This session is not recognised as an officer account, so no decision was recorded. The campus directory has no officer rows yet.",
    bad_outcome: "That is not one of the two decisions this surface offers.",
    adjudication_needs_reason:
        "Write the reason first. A decision that takes somebody's credit has to say why, in your own words.",
    no_such_claim: "That claim no longer exists.",
    not_disputed: "That claim is no longer awaiting a decision.",
    settle_refused:
        "The decision could not be recorded, so nothing changed — the deposit was not moved.",
};

function asNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string | null {
    return typeof value === "string" ? value : null;
}

function asBand(value: unknown): HoldBand | null {
    return HOLD_BANDS.includes(value as HoldBand) ? (value as HoldBand) : null;
}

function asState(value: unknown): HoldState | null {
    return HOLD_STATES.includes(value as HoldState) ? (value as HoldState) : null;
}

function asAction(value: unknown): LedgerAction | null {
    return LEDGER_ACTIONS.includes(value as LedgerAction) ? (value as LedgerAction) : null;
}

/**
 * What filing a claim on this listing is going to hold, according to the database.
 *
 * Asked of `caution_hold_preview()` rather than computed locally, even though the
 * pure policy in lib/lost-found/caution-policy.ts could produce the same number: a
 * figure the browser worked out is a figure the browser could be made to lie about,
 * and this one is the sentence a student relies on before spending credit they may
 * not get back. The TS policy is the explanation and the form-field preview; the SQL
 * answer is the charge.
 *
 * Returns ok:false for "no such listing", "signed out" and "the ledger migrations
 * are not applied on this project" alike, with distinct sentences only where the
 * caller can act on the difference. A claim form that cannot get a quote must not
 * offer a submit button — see components/lost-found/caution-notice.tsx.
 */
export async function getHoldPreview(
    itemToken: string,
): Promise<Result<HoldPreview>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to see what a claim would cost." };
    }

    const { data, error } = await supabase.rpc("caution_hold_preview", {
        p_item_token: itemToken,
    });

    if (error) {
        console.error("[caution] hold preview failed:", error.message);
        return {
            ok: false,
            error: isMissingFunction(error)
                ? "The caution ledger is not installed on this project yet."
                : "Could not work out what a claim would cost.",
        };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
        return { ok: false, error: "That listing no longer exists." };
    }

    const amountInr = asNumber(row.amount_inr, -1);
    if (amountInr <= 0) {
        // A quote that is not a positive number must never be rendered as "₹0",
        // because ₹0 is the one answer this policy is designed never to give.
        return { ok: false, error: "Could not work out what a claim would cost." };
    }

    return {
        ok: true,
        data: {
            amountInr,
            band: asBand(row.band) ?? "unknown",
            declaredValueInr:
                row.declared_value_inr === null || row.declared_value_inr === undefined
                    ? null
                    : asNumber(row.declared_value_inr),
            liveClaims: asNumber(row.live_claims),
            liveClaimLimit: asNumber(row.live_claim_limit, 3),
        },
    };
}

/**
 * The hold on the caller's own claim, addressed by the claim token.
 *
 * Null data (ok:true, hold:null) is the honest answer for a claim filed before
 * 0120-0123 was applied — the ledger has no row for it and this module does not
 * invent one. The claim panel then says so rather than showing ₹0.
 */
export async function getHoldForClaim(
    claimToken: string,
): Promise<Result<{ hold: CautionHold | null }>> {
    const supabase = getClient();

    const { data, error } = await supabase.rpc("caution_hold_for_claim", {
        p_claim_token: claimToken,
    });

    if (error) {
        console.error("[caution] hold read failed:", error.message);
        return { ok: false, error: "Could not load the deposit on this claim." };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: true, data: { hold: null } };

    const state = asState(row.state);
    if (!state) return { ok: true, data: { hold: null } };

    return {
        ok: true,
        data: {
            hold: {
                holdId: String(row.hold_id ?? ""),
                // Deliberately not read back from here: the claim reference is not
                // this caller's to be handed around, and the panel does not need it.
                claimId: null,
                itemToken: asString(row.item_token),
                // The item's identity is not on this door's return shape —
                // caution_hold_for_claim() answers one claim, and the panel already
                // knows what the listing is. Null, not a guess.
                itemType: null,
                itemColor: null,
                itemBrand: null,
                amountInr: asNumber(row.amount_inr),
                declaredValueInr:
                    row.declared_value_inr == null ? null : asNumber(row.declared_value_inr),
                band: asBand(row.band) ?? "unknown",
                state,
                heldAt: asString(row.held_at) ?? "",
                settledAt: asString(row.settled_at),
                reason: asString(row.reason),
                decidedBy: asString(row.decided_by_name),
            },
        },
    };
}

/**
 * The claimant's own summary: balance, credit out, credit forfeited.
 *
 * Signed-out callers get ok:false with a plain sentence, not a zero. A wallet page
 * that rendered "₹0 balance" for somebody it could not identify would be showing a
 * fact it does not have, and on a money screen that is worse than an error.
 */
export async function getMyCautionSummary(): Promise<Result<CautionSummary>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to see your campus credit." };
    }

    const { data, error } = await supabase.rpc("caution_my_summary");

    if (error) {
        console.error("[caution] summary failed:", error.message);
        return { ok: false, error: describeFailure(error) };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: false, error: "Sign in to see your campus credit." };

    return {
        ok: true,
        data: {
            balanceInr: asNumber(row.balance_inr),
            heldInr: asNumber(row.held_inr),
            forfeitedInr: asNumber(row.forfeited_inr),
            liveClaims: asNumber(row.live_claims),
            liveClaimLimit: asNumber(row.live_claim_limit, 3),
        },
    };
}

/** Every hold the caller ever had, and what each one was for. */
export async function getMyCautionHolds(): Promise<Result<CautionHold[]>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to see your campus credit." };
    }

    const { data, error } = await supabase.rpc("caution_my_holds");

    if (error) {
        console.error("[caution] holds failed:", error.message);
        return { ok: false, error: describeFailure(error) };
    }

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const holds: CautionHold[] = [];

    for (const row of rows) {
        const state = asState(row.state);
        // An unrecognised state is dropped rather than guessed at. Rendering a hold
        // whose state the app cannot name would put a wrong word against a real
        // number on a money screen.
        if (!state) continue;

        holds.push({
            holdId: String(row.hold_id ?? ""),
            claimId: null,
            itemToken: asString(row.item_token),
            itemType: asString(row.item_type),
            itemColor: asString(row.item_color),
            itemBrand: asString(row.item_brand),
            amountInr: asNumber(row.amount_inr),
            declaredValueInr:
                row.declared_value_inr == null ? null : asNumber(row.declared_value_inr),
            band: asBand(row.band) ?? "unknown",
            state,
            heldAt: asString(row.held_at) ?? "",
            settledAt: asString(row.settled_at),
            reason: asString(row.reason),
            decidedBy: asString(row.decided_by_name),
        });
    }

    return { ok: true, data: holds };
}

/** The ledger rows behind the balance, oldest first, with the database's running sum. */
export async function getMyCautionStatement(): Promise<Result<CautionLedgerEntry[]>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to see your campus credit." };
    }

    const { data, error } = await supabase.rpc("caution_my_statement");

    if (error) {
        console.error("[caution] statement failed:", error.message);
        return { ok: false, error: describeFailure(error) };
    }

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const entries: CautionLedgerEntry[] = [];

    for (const row of rows) {
        const action = asAction(row.action);
        if (!action) continue;

        entries.push({
            action,
            amountInr: asNumber(row.amount_inr),
            reason: asString(row.reason) ?? "",
            enteredAt: asString(row.entered_at) ?? "",
            itemToken: asString(row.item_token),
            itemType: asString(row.item_type),
            runningBalanceInr:
                row.running_balance_inr == null ? null : asNumber(row.running_balance_inr),
        });
    }

    return { ok: true, data: entries };
}

/**
 * The officer's adjudication queue: one row per disputed claim, with the evidence
 * that makes a forfeiture a decision rather than a guess.
 *
 * Item, the claimant's `proof_answer`, the declared value, the hold at stake, the
 * finder's side, and how many times this claimant has already forfeited — all of it
 * on one row, because 0123's header says why: an officer who has to open three
 * screens to see the evidence will decide from one of them.
 */
export async function getDisputeQueue(): Promise<Result<DisputeQueueRow[]>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in as an officer to see the dispute queue." };
    }

    const { data, error } = await supabase.rpc("caution_dispute_queue");

    if (error) {
        console.error("[caution] dispute queue failed:", error.message);
        return { ok: false, error: describeFailure(error) };
    }

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const queue: DisputeQueueRow[] = [];

    for (const row of rows) {
        const itemToken = asString(row.item_token);
        if (!itemToken) continue;

        queue.push({
            claimId: String(row.claim_id ?? ""),
            itemToken,
            itemKind: (asString(row.item_kind) ?? "found") as ItemKind,
            itemType: asString(row.item_type) ?? "item",
            itemColor: asString(row.item_color),
            itemBrand: asString(row.item_brand),
            itemTitle: asString(row.item_title),
            itemDescription: asString(row.item_description) ?? "",
            itemStatus: (asString(row.item_status) ?? "disputed") as ItemStatus,
            declaredValueInr:
                row.declared_value_inr == null ? null : asNumber(row.declared_value_inr),
            holdAmountInr:
                row.hold_amount_inr == null ? null : asNumber(row.hold_amount_inr),
            holdBand: asBand(row.hold_band),
            holdState: asState(row.hold_state),
            proofAnswer: asString(row.proof_answer),
            finderName: asString(row.finder_name),
            claimantName: asString(row.claimant_name),
            claimantForfeits: asNumber(row.claimant_forfeits),
            claimantForfeitTotalInr: asNumber(row.claimant_forfeit_total_inr),
            finderConfirmed: Boolean(row.item_handed_over),
            ownerConfirmed: row.owner_confirmed_at != null,
            claimCreatedAt: asString(row.created_at) ?? "",
        });
    }

    return { ok: true, data: queue };
}

export type AdjudicateInput = {
    claimId: string;
    /** Which of the two decisions the officer made. Never a free-form string. */
    outcome: DisputeOutcome;
    /** Typed by the officer. Required; the button is disabled without it. */
    reason: string;
};

export type AdjudicateResult = {
    outcome: DisputeOutcome;
    /** What happened to the money, so the confirmation says the truth. */
    moneyMoved: "forfeited" | "refunded";
};

/**
 * Record an officer's decision on a disputed claim.
 *
 * The only route to a forfeiture in this application, and it holds no power: the
 * role check runs again inside `caution_adjudicate_dispute()`, and again inside
 * `caution_settle_hold()` in 0122, and a 'forfeited' row without `decided_by` and a
 * reason is refused by the table's own CHECK. Three layers, because a single check
 * in a server action is the thing that gets forgotten during a refactor.
 *
 * This function checks nothing about permissions itself beyond a signed-in test —
 * it does not even look up the role, because a role read here would be a second
 * authority disagreeing with the database's.
 */
export async function adjudicateDispute(
    input: AdjudicateInput,
): Promise<Result<AdjudicateResult>> {
    const outcome = DISPUTE_OUTCOMES.includes(input.outcome) ? input.outcome : null;
    if (!outcome) return { ok: false, error: ADJUDICATION_ERRORS.bad_outcome };

    const reason = (input.reason ?? "").trim();
    if (!reason) {
        return { ok: false, error: ADJUDICATION_ERRORS.adjudication_needs_reason };
    }

    if (!isUuid(input.claimId)) {
        return { ok: false, error: ADJUDICATION_ERRORS.no_such_claim };
    }

    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in as an officer to decide a dispute." };
    }

    const { data, error } = await supabase.rpc("caution_adjudicate_dispute", {
        p_claim_id: input.claimId,
        p_outcome: outcome,
        p_reason: reason,
    });

    if (error) {
        console.error("[caution] adjudication failed:", error.message);
        return { ok: false, error: explainAdjudicationFailure(error.message) };
    }
    if (data !== true) {
        return {
            ok: false,
            error: "Nothing was recorded. The claim is unchanged and the deposit still stands.",
        };
    }

    revalidatePath("/officer/disputes");
    revalidatePath("/lost-found/caution");

    return {
        ok: true,
        data: {
            outcome,
            moneyMoved: outcome === "false_claim" ? "forfeited" : "refunded",
        },
    };
}

/** SQL exception text → a sentence an officer can act on. Same table style as officer-case.ts. */
function explainAdjudicationFailure(message: string): string {
    for (const [code, sentence] of Object.entries(ADJUDICATION_ERRORS)) {
        if (message.includes(code)) return sentence;
    }
    if (/ledger_append_only/.test(message)) {
        return "The ledger refused the write. Nothing has changed — report this, because a decision that cannot be recorded is not a decision.";
    }
    return "The decision could not be saved. Nothing has changed — try again.";
}

/**
 * Two different failures, and the officer has to be able to tell them apart: a
 * schema that is not installed is a task, and a session that is not an officer is a
 * fact about the person. Collapsing them into "could not load" is how a half-applied
 * migration is debugged for a day.
 */
function describeFailure(error: { message?: string; code?: string }): string {
    if (isMissingFunction(error)) {
        return "The caution ledger is not installed on this project. Apply supabase/migrations/0120-0123.";
    }
    if (/not_officer/.test(error.message ?? "")) {
        return ADJUDICATION_ERRORS.not_officer;
    }
    return "This could not be loaded from the ledger.";
}

function isMissingFunction(error: { message?: string; code?: string }): boolean {
    return error.code === "PGRST202" || /does not exist/i.test(error.message ?? "");
}

/** Postgres `uuid`, canonical 8-4-4-4-12 text form only. As in officer-case.ts. */
function isUuid(value: unknown): value is string {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    );
}
