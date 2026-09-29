import { describe, it, expect } from "vitest";
import {
    CLAIMANT_ACTOR,
    FINDER_ACTOR,
    OFFICER_ACTOR,
    balanceFromLedger,
    balanceResidual,
    canRefund,
    canRelease,
    canForfeit,
    canTransition,
    claimantMoneyActions,
    forfeitedCredit,
    heldCredit,
    isSettled,
    settleHold,
} from "@/lib/lost-found/caution-state";
import type {
    CautionHold,
    CautionLedgerEntry,
    HandoverView,
    HoldState,
} from "@/lib/lost-found/types";

/**
 * THE HOLD STATE MACHINE, tested as pure code.
 *
 * The companion file (hold-policy.test.ts) explains why SQL cannot be exercised in
 * this repo — no credentials, no migration runner, so 0120-0123 are asserted as text
 * and text proves a policy is PRESENT AND NOT LEAKING, never that it is CORRECT.
 * These predicates are the other half: the specification the SQL is written
 * against, runnable, so "released is unreachable without both confirmations" is a
 * checked property rather than a paragraph.
 *
 * What is NOT provable here, stated plainly: that the release TRIGGER in 0122 fires
 * in the right transaction, that the advisory lock in `lf_open_claim()` actually
 * serialises two racing tabs, that `caution_settle_hold()` re-derives the officer
 * role from the session rather than trusting its caller, or that the ledger's
 * append-only guard rejects an UPDATE from a role that holds the privilege. All of
 * that needs a real Postgres. What these tests do is pin the rules so a change to
 * either copy has to be made deliberately in both.
 *
 * Everything is built from the fixture below, which is deliberately shaped like a
 * row the database would return — including a hold whose `claimId` is null the way a
 * withdrawn claim's is after the FK sets it null.
 */

const hold = (over: Partial<CautionHold> = {}): CautionHold => ({
    holdId: "hold-1",
    claimId: "claim-1",
    itemToken: "abcdef0123456789abcdef0123456789",
    itemType: "book",
    itemColor: "blue",
    itemBrand: null,
    amountInr: 36,
    declaredValueInr: 1200,
    band: "mid",
    state: "held",
    heldAt: "2026-09-01T09:00:00.000Z",
    settledAt: null,
    reason: null,
    decidedBy: null,
    ...over,
});

const view = (over: Partial<HandoverView> = {}): HandoverView => ({
    claimStatus: "submitted",
    finderConfirmed: false,
    ownerConfirmed: false,
    ...over,
});

const entry = (over: Partial<CautionLedgerEntry> = {}): CautionLedgerEntry => ({
    action: "hold",
    amountInr: -36,
    reason: "Caution hold taken when the claim was filed",
    enteredAt: "2026-09-01T09:00:00.000Z",
    itemToken: "abcdef0123456789abcdef0123456789",
    itemType: "book",
    runningBalanceInr: -36,
    ...over,
});

/* -------------------------------------------------------------------------- */
/* THE TRANSITION TABLE                                                        */
/* -------------------------------------------------------------------------- */

describe("the transition table", () => {
    it("leaves 'held' for each of the three settlements, and only those", () => {
        for (const to of ["released", "refunded", "forfeited"] as HoldState[]) {
            expect(canTransition("held", to)).toBe(true);
        }
        expect(canTransition("held", "held")).toBe(false);
    });

    /**
     * A settled state is terminal. There is deliberately NO path from 'forfeited'
     * back to 'refunded': an officer reversing their own decision is a real product
     * need, but it needs an appeal surface and an audit trail of its own, and a
     * second settle call that quietly moved a forfeit back to a refund would make
     * the ledger say two contradictory things about one hold. Inventing it here
     * would be the worse choice.
     */
    it("settles once, and never re-settles", () => {
        for (const from of ["released", "refunded", "forfeited"] as HoldState[]) {
            for (const to of ["held", "released", "refunded", "forfeited"] as HoldState[]) {
                expect(canTransition(from, to), `${from} -> ${to}`).toBe(false);
            }
            expect(isSettled(from)).toBe(true);
        }
        expect(isSettled("held")).toBe(false);
    });
});

/* -------------------------------------------------------------------------- */
/* THE RELEASE — the two-sided gate, applied to money                          */
/* -------------------------------------------------------------------------- */

describe("canRelease", () => {
    /**
     * THE HEADLINE PROPERTY. `released` is unreachable without BOTH confirmations.
     *
     * This is 0102's two-sided rule restated for the deposit, and it is the property
     * the whole module was rebuilt around: the source project let the finder close an
     * item alone, so the person who lost it could never agree or object. The money
     * must not be more separable from that rule than the status was.
     */
    it("is unreachable without both confirmations", () => {
        expect(canRelease(hold(), view())).toBe(false);
        expect(canRelease(hold(), view({ finderConfirmed: true }))).toBe(false);
        expect(canRelease(hold(), view({ ownerConfirmed: true }))).toBe(false);
    });

    it("is allowed once both sides have confirmed and the claim is approved", () => {
        expect(
            canRelease(
                hold(),
                view({ claimStatus: "approved", finderConfirmed: true, ownerConfirmed: true }),
            ),
        ).toBe(true);
    });

    /**
     * The state the CHECK constraint in 0102 makes unreachable: `approved` with one
     * timestamp missing. Belt and braces — the database cannot store it, and this
     * predicate will not act on it if a row somehow says so.
     */
    it("will not release on an 'approved' claim that is missing a timestamp", () => {
        expect(
            canRelease(hold(), view({ claimStatus: "approved", finderConfirmed: true })),
        ).toBe(false);
        expect(
            canRelease(hold(), view({ claimStatus: "approved", ownerConfirmed: true })),
        ).toBe(false);
    });

    it("will not release a hold that has already settled", () => {
        const settled = hold({ state: "released" });
        expect(
            canRelease(settled, view({ claimStatus: "approved", finderConfirmed: true, ownerConfirmed: true })),
        ).toBe(false);
    });
});

/* -------------------------------------------------------------------------- */
/* THE REFUND — withdrawing must visibly give the credit back                   */
/* -------------------------------------------------------------------------- */

describe("canRefund", () => {
    it("refunds a claim withdrawn before the handover was confirmed", () => {
        expect(canRefund(hold(), view())).toBe(true);
    });

    /**
     * The same precondition as `lf_withdraw_claim()` in 0102 and 0122: once the
     * finder has confirmed they handed the object over, that window is exactly where
     * the claimant's confirmation is the only thing standing between a disputed
     * handover and a silent close, so the claimant does not get to pull out of it —
     * and the deposit does not get to come back out of it either.
     */
    it("refuses once the finder has confirmed", () => {
        expect(canRefund(hold(), view({ finderConfirmed: true }))).toBe(false);
        expect(
            canRefund(hold(), view({ finderConfirmed: true, ownerConfirmed: true })),
        ).toBe(false);
    });

    it("refuses on a settled claim, which is not the claimant's to withdraw", () => {
        expect(canRefund(hold(), view({ claimStatus: "approved" }))).toBe(false);
        expect(canRefund(hold(), view({ claimStatus: "rejected" }))).toBe(false);
    });

    it("refuses a hold that has already settled", () => {
        expect(canRefund(hold({ state: "forfeited" }), view())).toBe(false);
    });

    /**
     * A disputed claim still refunds on withdrawal, because 0102's withdraw does not
     * refuse one and the money path must not be stricter than the claim path beside
     * it — that asymmetry would strand a deposit with no way out.
     */
    it("refunds a disputed claim the claimant withdraws", () => {
        expect(canRefund(hold(), view({ claimStatus: "disputed" }))).toBe(true);
    });

    it("is the only money action a claimant has", () => {
        expect(claimantMoneyActions(hold(), view())).toEqual(["refunded"]);
        expect(claimantMoneyActions(hold(), view({ finderConfirmed: true }))).toEqual([]);
    });
});

/* -------------------------------------------------------------------------- */
/* THE FORFEITURE — officer only, never a party's word                          */
/* -------------------------------------------------------------------------- */

describe("canForfeit", () => {
    const disputed = view({ claimStatus: "disputed" });
    const reason = "The proof describes a different bag than the one listed.";

    it("needs all four: a held deposit, a disputed claim, an officer, a reason", () => {
        expect(canForfeit(hold(), disputed, OFFICER_ACTOR, reason)).toBe(true);
    });

    /**
     * THE REQUIREMENT, in both of its halves. The claimant's own say-so cannot
     * forfeit their deposit and the finder's cannot forfeit anyone's — matching the
     * module's existing rule that whoever closes something does not get to assert it
     * closed. A party to the dispute is not the adjudicator of it.
     */
    it("is unreachable for either party to the dispute", () => {
        expect(canForfeit(hold(), disputed, CLAIMANT_ACTOR, reason)).toBe(false);
        expect(canForfeit(hold(), disputed, FINDER_ACTOR, reason)).toBe(false);
    });

    it("is unreachable while the handover is still proceeding normally", () => {
        // Nobody's credit is taken on a claim that has not been disputed. This is
        // the difference between adjudicating and being overruled mid-flow.
        expect(canForfeit(hold(), view(), OFFICER_ACTOR, reason)).toBe(false);
        expect(
            canForfeit(hold(), view({ claimStatus: "approved" }), OFFICER_ACTOR, reason),
        ).toBe(false);
        expect(
            canForfeit(hold(), view({ claimStatus: "rejected" }), OFFICER_ACTOR, reason),
        ).toBe(false);
    });

    /**
     * "The officer must type a reason, not just click reject." The whitespace case is
     * the one a form forgets: a field filled with spaces is not blank to a `?? ""`
     * check and would otherwise let a nameless forfeit through.
     */
    it("is unreachable without a reason the claimant can read", () => {
        expect(canForfeit(hold(), disputed, OFFICER_ACTOR, "")).toBe(false);
        expect(canForfeit(hold(), disputed, OFFICER_ACTOR, "   ")).toBe(false);
        expect(canForfeit(hold(), disputed, OFFICER_ACTOR, null)).toBe(false);
        expect(canForfeit(hold(), disputed, OFFICER_ACTOR, undefined)).toBe(false);
    });

    it("is unreachable on a deposit that has already settled", () => {
        expect(canForfeit(hold({ state: "refunded" }), disputed, OFFICER_ACTOR, reason)).toBe(
            false,
        );
    });
});

/* -------------------------------------------------------------------------- */
/* THE SETTLE, AND THE LEDGER ARITHMETIC                                       */
/* -------------------------------------------------------------------------- */

describe("settleHold", () => {
    it("returns a NEW hold and never touches the one it was given", () => {
        const original = hold();
        const result = settleHold(original, "released", [], { reason: "both confirmed" });

        expect(original.state).toBe("held");
        expect(original.settledAt).toBeNull();
        expect(result?.hold.state).toBe("released");
    });

    it("appends one entry and leaves the input array alone", () => {
        const entries = [entry()];
        const result = settleHold(hold(), "released", entries, { reason: "both confirmed" });

        expect(entries).toHaveLength(1);
        expect(result?.entries).toHaveLength(2);
        expect(result?.entries[1].action).toBe("release");
    });

    it("refuses a transition that is not in the table", () => {
        expect(settleHold(hold({ state: "refunded" }), "released", [], { reason: "x" })).toBeNull();
        expect(settleHold(hold(), "held", [], { reason: "x" })).toBeNull();
    });

    /**
     * THE DOUBLE-COUNT PROPERTY the brief asks for: "a deposit and a release cannot
     * both be counted twice". Settling an already-settled hold returns null, so
     * nothing can be appended a second time — which is what a double-clicked button,
     * a retried request, or a trigger that fires twice on the same UPDATE all end up
     * as. 0121's `unique (hold_id, action)` is the same rule one layer lower.
     */
    it("cannot be applied twice to the same hold", () => {
        const first = settleHold(hold(), "released", [entry()], { reason: "both confirmed" });
        expect(first).not.toBeNull();

        const second = settleHold(first!.hold, "released", first!.entries, {
            reason: "both confirmed",
        });

        expect(second).toBeNull();
        expect(balanceFromLedger(first!.entries)).toBe(0);
    });

    it("records a forfeiture against the officer who decided it", () => {
        const result = settleHold(hold(), "forfeited", [entry()], {
            reason: "The proof describes a different bag.",
            actorId: "officer-1",
        });

        expect(result?.hold.decidedBy).toBe("officer-1");
        expect(result?.hold.reason).toBe("The proof describes a different bag.");
    });

    it("does not blame an actor for a refund that no session performed", () => {
        // A signed-out token holder withdrew. The ledger row's actor is null, and
        // `decidedBy` stays null — nobody "decided" a refund.
        const result = settleHold(hold(), "refunded", [entry()], { reason: "withdrew" });

        expect(result?.hold.decidedBy).toBeNull();
        expect(result?.hold.state).toBe("refunded");
    });
});

describe("balanceFromLedger", () => {
    it("is the sum, and nothing else", () => {
        expect(balanceFromLedger([])).toBe(0);
        expect(balanceFromLedger([entry({ amountInr: -36 }), entry({ amountInr: 36 })])).toBe(0);
    });

    /**
     * THE HONEST CYCLE. File a claim, both sides confirm: the credit goes out and
     * comes back, and the balance is exactly where it started. This is the property
     * that distinguishes a hold from a fee.
     */
    it("nets to zero across a correct claim", () => {
        const opened = [entry({ action: "hold", amountInr: -36 })];
        const settled = [...opened, entry({ action: "release", amountInr: 36 })];

        expect(balanceFromLedger(opened)).toBe(-36);
        expect(balanceFromLedger(settled)).toBe(0);
    });

    it("nets to zero across a withdrawn claim", () => {
        expect(
            balanceFromLedger([
                entry({ action: "hold", amountInr: -36 }),
                entry({ action: "refund", amountInr: 36 }),
            ]),
        ).toBe(0);
    });

    /**
     * THE PUNISHMENT. A forfeit moves no money at the moment it is decided — the
     * debit was taken when the hold opened — so its entry is 0 and the negative
     * stands. A balance that goes below zero is the mechanism working, not a defect,
     * and nothing here clamps it, because clamping would hide the only consequence a
     * false claim has.
     */
    it("leaves the debit standing when a claim is forfeited", () => {
        const forfeited = [
            entry({ action: "hold", amountInr: -500 }),
            entry({ action: "forfeit", amountInr: 0 }),
        ];

        expect(balanceFromLedger(forfeited)).toBe(-500);
    });

    it("accumulates across repeat offenders rather than resetting", () => {
        expect(
            balanceFromLedger([
                entry({ action: "hold", amountInr: -500, itemToken: "a" }),
                entry({ action: "forfeit", amountInr: 0, itemToken: "a" }),
                entry({ action: "hold", amountInr: -500, itemToken: "b" }),
                entry({ action: "forfeit", amountInr: 0, itemToken: "b" }),
            ]),
        ).toBe(-1000);
    });

    it("cannot be moved by a second release the state machine refused", () => {
        const opened = [entry({ action: "hold", amountInr: -36 })];
        const once = settleHold(hold(), "released", opened, { reason: "confirmed" })!;
        const twice = settleHold(once.hold, "released", once.entries, { reason: "confirmed" });

        expect(twice).toBeNull();
        expect(balanceFromLedger(once.entries)).toBe(0);
    });
});

describe("heldCredit and forfeitedCredit", () => {
    it("separates what is at risk from what is gone", () => {
        const holds = [
            hold({ holdId: "1", state: "held", amountInr: 36 }),
            hold({ holdId: "2", state: "released", amountInr: 60 }),
            hold({ holdId: "3", state: "forfeited", amountInr: 500 }),
            hold({ holdId: "4", state: "refunded", amountInr: 5 }),
        ];

        expect(heldCredit(holds)).toBe(36);
        expect(forfeitedCredit(holds)).toEqual({ totalInr: 500, count: 1 });
    });

    it("counts nothing at all for somebody who has never claimed", () => {
        expect(heldCredit([])).toBe(0);
        expect(forfeitedCredit([])).toEqual({ totalInr: 0, count: 0 });
    });

    it("does not report a returned deposit as still held", () => {
        const released = hold({ state: "released" });
        expect(heldCredit([released])).toBe(0);
        expect(forfeitedCredit([released]).totalInr).toBe(0);
    });
});

/**
 * The reconciliation the claimant is owed: every hold debits once, every settlement
 * that returns money credits once, and the ledger's sum should agree. A non-zero
 * residual is a bug in the SQL — and showing it rather than swallowing it is what
 * stops ledger drift becoming invisible.
 */
describe("balanceResidual", () => {
    it("is zero for a correctly balanced account", () => {
        const entries = [
            entry({ action: "hold", amountInr: -36, itemToken: "a" }),
            entry({ action: "release", amountInr: 36, itemToken: "a" }),
            entry({ action: "hold", amountInr: -5, itemToken: "b" }),
        ];
        const holds = [
            hold({ amountInr: 36, state: "released" }),
            hold({ amountInr: 5, state: "held" }),
        ];

        expect(balanceResidual(entries, holds)).toBe(0);
    });

    it("is non-zero when a release was counted twice", () => {
        const entries = [
            entry({ action: "hold", amountInr: -36 }),
            entry({ action: "release", amountInr: 36 }),
            entry({ action: "release", amountInr: 36 }),
        ];

        expect(balanceResidual(entries, [hold({ amountInr: 36, state: "released" })])).toBe(36);
    });
});
