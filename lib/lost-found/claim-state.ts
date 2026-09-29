/**
 * The two-sided handover rule, as pure functions.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM THE COMPONENT.
 *
 * The rule "an item is only returned when BOTH sides have confirmed" is the
 * point of the whole module, so it has to be testable. A test cannot import
 * claim-panel.tsx: that is a client component which imports server actions,
 * which reach lib/lost-found/db.ts, which constructs a Supabase client — and
 * lib/supabase.ts throws at module import when env vars are absent. tests/setup.ts
 * has no env stubs, so merely collecting the test file would fail.
 *
 * So the decision logic lives here, with no imports at all, and the component
 * becomes a thin renderer over it. The rule is then enforced four times over
 * and each layer can be checked on its own:
 *
 *   1. the CHECK constraint on lf_claims in 0102,
 *   2. the SECURITY DEFINER RPCs, which never set 'approved' one-sided,
 *   3. these predicates,
 *   4. the panel, which can only render an action these predicates allow.
 *
 * Pure by construction: this file imports nothing, so it can never transitively
 * reach a Supabase client.
 */

import type { HandoverView } from "./types";

/** 'rejected' and 'disputed' are terminal — nothing reopens them in the app. */
function isSettled(view: HandoverView): boolean {
    return view.claimStatus === "rejected" || view.claimStatus === "disputed";
}

/**
 * THE RULE. An item is returned only when both halves are in.
 *
 * `finderConfirmed` alone puts the item in 'handed_over' — an honest
 * intermediate state that says the object changed hands but the person who lost
 * it has not said so. It is deliberately NOT the end state.
 */
export function isReturned(view: HandoverView): boolean {
    return view.finderConfirmed && view.ownerConfirmed && !isSettled(view);
}

/** The claimant may confirm receipt until they have, and not after. */
export function canConfirmReceipt(view: HandoverView): boolean {
    return !view.ownerConfirmed && !isSettled(view);
}

/**
 * Withdrawing is refused once the finder has confirmed.
 *
 * That window is exactly where the second confirmation is the only thing
 * standing between "handed over" and "silently closed", so the claimant does
 * not get to pull out of it. lf_withdraw_claim() enforces the same rule in SQL;
 * this only decides whether the button is offered.
 */
export function canWithdraw(view: HandoverView): boolean {
    return !view.finderConfirmed && !view.ownerConfirmed && !isSettled(view);
}

/** Either side may dispute. Terminal, and the officer's problem after that. */
export function canDispute(view: HandoverView): boolean {
    return !isReturned(view) && !isSettled(view);
}

/**
 * The ONE primary action, or null.
 *
 * A panel with two primary buttons is a panel where a reader cannot tell what
 * they are meant to do, and in a two-sided flow the wrong primary is how one
 * side ends up doing both halves. There is exactly one action that advances the
 * handover at any moment, and it is the one belonging to whoever has not acted
 * yet — which is why it is "confirm receipt" only after the finder has.
 */
export function primaryAction(view: HandoverView): "confirm_receipt" | null {
    if (!canConfirmReceipt(view)) return null;
    // Only after the finder's half. Before that, confirming receipt would be
    // one person supplying both confirmations.
    return view.finderConfirmed ? "confirm_receipt" : null;
}

/** Which step of the handover is outstanding, for the stepper. */
export function waitingOn(view: HandoverView): "finder" | "owner" | null {
    if (isReturned(view) || isSettled(view)) return null;
    if (!view.finderConfirmed) return "finder";
    if (!view.ownerConfirmed) return "owner";
    return null;
}
