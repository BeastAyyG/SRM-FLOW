/**
 * The caution-hold state machine, as pure functions.
 *
 * WHY THIS FILE EXISTS, in the same shape as claim-state.ts.
 *
 * The rules "a hold is only released when BOTH sides have confirmed" and "a hold
 * is only forfeited when an officer adjudicates a disputed claim" are the whole
 * point of this feature, and they have to be testable. There are no Supabase
 * credentials in this repo and no migration runner, so 0121-0123 are only ever
 * asserted as TEXT — see tests/features/migrations.test.ts for exactly what text
 * assertions can and cannot prove. The predicates a database enforces cannot be
 * exercised from here; the predicates this file states can be, and they are the
 * specification the SQL is written against.
 *
 * The rule is therefore enforced over and over, each layer checkable separately:
 *
 *   1. the CHECK constraint on caution_holds in 0121 — a 'forfeited' row with no
 *      decided_by and no reason cannot exist, which is 0102's two-sided CHECK
 *      pattern carried over to money;
 *   2. `caution_settle_hold()` in 0122, which re-derives the actor's role from the
 *      session and re-tests the claim's confirmations, so it does not trust its
 *      caller;
 *   3. `caution_adjudicate_dispute()` in 0123, the only door to a forfeiture;
 *   4. these predicates;
 *   5. the components, which can only render an action these predicates allow.
 *
 * WHO CANNOT DO WHAT, stated once because it is the requirement most likely to be
 * quietly broken later: the claimant's own say-so cannot forfeit anything, and
 * neither can the finder's. This is the module's existing rule — whoever closes
 * something does not get to assert it closed — applied to money. A forfeit needs
 * an officer or admin session, a claim in 'disputed', and a typed reason.
 *
 * IMMUTABLE THROUGHOUT. `settleHold` returns a new hold and new entries and never
 * touches its inputs, per the repo's coding style, and because a ledger you can
 * mutate in place is the thing 0121 exists to make impossible. An in-memory
 * "reducer" that edited the array it was given would be a small version of exactly
 * the wrong design.
 *
 * Pure by construction: imports nothing but types, which are erased at runtime, so
 * it can never reach lib/lost-found/db.ts and a Supabase client. See the header of
 * claim-state.ts for why that constraint is load-bearing rather than tidy.
 */

import type {
    CautionHold,
    CautionLedgerEntry,
    HandoverView,
    HoldState,
    LedgerAction,
} from "./types";

/** The states a hold can leave. 'held' is the only one. */
const SETTLED_STATES: readonly HoldState[] = ["released", "refunded", "forfeited"];

/**
 * The transition table. Anything not listed here is not a transition, it is a bug.
 *
 * Note what is absent: there is no path back to 'held', no path between two
 * settled states, and no path from 'forfeited' to 'refunded'. An officer
 * reversing their own decision is a real product need and deliberately not
 * invented here — it needs an appeal surface and an audit trail of its own, and a
 * second settle call that quietly moved a forfeit back to a refund would make the
 * ledger say two contradictory things about one hold.
 */
const ALLOWED: Record<HoldState, readonly HoldState[]> = {
    held: SETTLED_STATES,
    released: [],
    refunded: [],
    forfeited: [],
};

/** The ledger action each settlement appends. Mirrors 0121's sign convention. */
const LEDGER_FOR: Record<Exclude<HoldState, "held">, LedgerAction> = {
    released: "release",
    refunded: "refund",
    forfeited: "forfeit",
};

/** Is this state a settled one, i.e. has the money already finished moving? */
export function isSettled(state: HoldState): boolean {
    return state !== "held";
}

/** Is a transition from → to in the table? Never throws; a caller can ask. */
export function canTransition(from: HoldState, to: HoldState): boolean {
    return ALLOWED[from].includes(to);
}

/* -------------------------------------------------------------------------- */
/* WHO MAY ACT                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * THE RELEASE RULE. A hold comes back only when the two-sided gate has already
 * produced its terminal fact: the claim is `approved`, which 0102's CHECK makes
 * reachable only with BOTH confirmation timestamps present.
 *
 * Why this is stated here instead of importing `isReturned` from claim-state.ts.
 * The two functions answer different questions and cannot be substituted for each
 * other: `isReturned(view)` reasons about the HANDOVER — are both halves in — from
 * two booleans, and it excludes 'rejected' and 'disputed'. This one reasons about
 * the MONEY and keys on the claim's own `approved` status, because the release is
 * triggered by that transition (0122) and a hold must not be released by a view
 * that merely has both timestamps set. In practice the two agree on every live
 * claim — which is exactly why the distinction is worth writing down rather than
 * collapsing into a shared helper: the day a third state appears, the money rule
 * should still be reading the thing the database guarantees.
 *
 * The asymmetry that matters: a claim whose finder and owner had both confirmed and
 * was THEN disputed is a real shape (an object handed over and argued about
 * afterwards). `isReturned` says false for it, and this says false, and neither will
 * release the deposit while an officer is deciding whether the claim was invented.
 */
export function canRelease(hold: CautionHold, view: HandoverView): boolean {
    if (hold.state !== "held") return false;
    return view.finderConfirmed && view.ownerConfirmed && view.claimStatus === "approved";
}

/**
 * THE REFUND RULE. Withdrawing a claim before handover returns the credit, and
 * the precondition is exactly lf_withdraw_claim's own: the finder has not
 * confirmed yet. Restating it here is what keeps the money path from ever being
 * weaker than the claim path beside it.
 */
export function canRefund(hold: CautionHold, view: HandoverView): boolean {
    if (hold.state !== "held") return false;
    if (view.finderConfirmed) return false;
    return view.claimStatus === "submitted" || view.claimStatus === "disputed";
}

/**
 * THE FORFEITURE RULE, as a predicate.
 *
 * Four things must be true at once: the claim is in 'disputed' (nobody's credit is
 * taken while a handover is still proceeding normally), the actor is an officer or
 * admin, a reason exists, and the hold is still held.
 *
 * `actor` is deliberately an object the CALLER has already resolved, and the
 * `isOfficer` field must come from the session — a role read from the database for
 * auth.uid(), the way 0106's officer_post_update and 0123's
 * caution_adjudicate_dispute resolve it. It must never come from a form field or a
 * query parameter. That distinction is the entire lesson of 0102 §7: RLS and this
 * predicate both evaluate data they are handed, and a request-supplied assertion of
 * privilege is the shape that leaked every claim token the first time this module
 * shipped. Here that is visible in the type: the reason has to be passed in, so a
 * blank one fails this predicate, and a forged officer flag fails only because
 * whoever built `actor` did not let anyone supply it.
 */
export function canForfeit(
    hold: CautionHold,
    view: HandoverView,
    actor: HoldActor,
    reason: string | null | undefined,
): boolean {
    if (hold.state !== "held") return false;
    if (!actor.isOfficer) return false;
    if (view.claimStatus !== "disputed") return false;
    return (reason ?? "").trim().length > 0;
}

/**
 * Who is asking, as the predicates see it. Only one field, because only one
 * distinction decides anything here: an officer adjudicates, and everybody else is
 * a party to the dispute and can move no money at all.
 */
export type HoldActor = { isOfficer: boolean };

/**
 * The three principals this feature knows about, as values, so a caller says who
 * is asking instead of asserting a privilege.
 *
 * A claimant or a finder cannot forfeit, spelled out because it is the rule the
 * brief singles out and the one most likely to be re-introduced later as a
 * convenience — "let the finder cancel a bogus claim and keep the deposit". Both
 * of those are PARTIES. Their actors carry `isOfficer: false` and canForfeit()
 * refuses them, which is this module's own rule carried onto money: whoever closes
 * something does not get to assert it closed.
 */
export const OFFICER_ACTOR: HoldActor = { isOfficer: true };
export const CLAIMANT_ACTOR: HoldActor = { isOfficer: false };
export const FINDER_ACTOR: HoldActor = { isOfficer: false };

/**
 * What a claimant may do to their own money: withdraw before handover, which is
 * the one obvious action and it visibly refunds. Nothing else, ever.
 */
export function claimantMoneyActions(
    hold: CautionHold,
    view: HandoverView,
): HoldState[] {
    return canRefund(hold, view) ? ["refunded"] : [];
}

/* -------------------------------------------------------------------------- */
/* THE TRANSITION                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Apply a settlement: returns a NEW hold and the ledger entries with the one new
 * movement appended, or null when the transition is not permitted.
 *
 * IDEMPOTENT BY CONSTRUCTION, and this is the property the brief asks to be
 * tested — "a deposit and a release cannot both be counted twice". Settling an
 * already-settled hold returns null, so nothing can be appended a second time, and
 * a UI that double-fires, a retried request or a trigger that fires twice on the
 * same UPDATE all end up here and all produce no new entry. 0121's
 * `unique (hold_id, action)` is the same rule enforced one layer below, so a bug
 * that got past this function hits a constraint instead of a student's balance.
 */
export function settleHold(
    hold: CautionHold,
    to: HoldState,
    entries: readonly CautionLedgerEntry[],
    opts: { reason: string; actorId?: string | null; at?: string },
): { hold: CautionHold; entries: CautionLedgerEntry[] } | null {
    if (!canTransition(hold.state, to)) return null;
    if (to === "held") return null;

    const action = LEDGER_FOR[to as Exclude<HoldState, "held">];
    const at = opts.at ?? new Date().toISOString();

    const next: CautionHold = {
        ...hold,
        state: to,
        settledAt: at,
        reason: opts.reason.trim() || hold.reason,
        decidedBy: to === "forfeited" ? (opts.actorId ?? null) : hold.decidedBy,
    };

    const entry: CautionLedgerEntry = {
        action,
        // The sign convention, in code, from 0121's header: a forfeit moves
        // nothing because the debit was taken when the hold opened.
        amountInr: action === "forfeit" ? 0 : hold.amountInr,
        reason: opts.reason.trim() || action,
        enteredAt: at,
        itemToken: hold.itemToken,
        // The item's type is not on a hold; a statement row carries it for the
        // reader, and here the honest answer is "unknown from this shape".
        itemType: null,
        runningBalanceInr: null,
    };

    return { hold: next, entries: [...entries, entry] };
}

/* -------------------------------------------------------------------------- */
/* THE DERIVED NUMBERS                                                         */
/* -------------------------------------------------------------------------- */

/**
 * THE BALANCE. sum(entry_amount_inr), and nothing else.
 *
 * There is no stored balance anywhere in this feature, which is the reason
 * caution_ledger exists at all: a column someone can UPDATE is a number whose
 * history cannot be audited and whose correctness cannot be argued about.
 *
 * Can be negative, and that is the mechanism working rather than a defect: a
 * forfeited hold is a debit that never got offset. Nothing here clamps it to zero,
 * because clamping would hide the only consequence a false claim has.
 */
export function balanceFromLedger(entries: readonly CautionLedgerEntry[]): number {
    return entries.reduce((total, entry) => total + entry.amountInr, 0);
}

/** Credit currently locked by live holds. A held row is a debit that may come back. */
export function heldCredit(holds: readonly CautionHold[]): number {
    return holds
        .filter((hold) => hold.state === "held")
        .reduce((total, hold) => total + hold.amountInr, 0);
}

/** Credit permanently lost, and how many times. The officer's queue shows this back. */
export function forfeitedCredit(holds: readonly CautionHold[]): {
    totalInr: number;
    count: number;
} {
    const forfeits = holds.filter((hold) => hold.state === "forfeited");
    return {
        totalInr: forfeits.reduce((total, hold) => total + hold.amountInr, 0),
        count: forfeits.length,
    };
}

/** Every movement against one hold, oldest first. */
export function statementForHold(
    entries: readonly CautionLedgerEntry[],
    itemToken: string | null,
): CautionLedgerEntry[] {
    return entries.filter((entry) => entry.itemToken === itemToken);
}

/**
 * The arithmetic the claimant is entitled to check for themselves.
 *
 * A hold that is still `held`, or one that was `forfeited`, leaves exactly one debit
 * outstanding. A `released` or `refunded` hold leaves nothing. So the ledger's sum
 * SHOULD equal the negative of those amounts, and any difference is a double-count,
 * a missing settlement, or a row that was edited after it was appended.
 *
 * DEFINED AGAINST THE HOLDS, NOT AGAINST THE ENTRIES, and that is the whole point of
 * the function. The obvious version — total debits minus total credits — compares
 * the ledger with itself, so a release counted twice shifts both sides and
 * reconciles perfectly. The only reason to compute a residual at all is to catch
 * that, which means one side of the comparison has to come from somewhere else. It
 * comes from the state machine, which in production is a different table read through
 * a different function.
 *
 * A non-zero residual is a bug in the SQL, and showing it rather than swallowing it
 * is what stops a ledger drift becoming invisible.
 */
export function balanceResidual(
    entries: readonly CautionLedgerEntry[],
    holds: readonly CautionHold[],
): number {
    const outstanding = holds
        .filter((hold) => hold.state === "held" || hold.state === "forfeited")
        .reduce((total, hold) => total - hold.amountInr, 0);

    return balanceFromLedger(entries) - outstanding;
}
