import { describe, it, expect } from "vitest";
import {
    canDispute,
    canWithdraw,
    isReturned,
    primaryAction,
    waitingOn,
} from "@/lib/lost-found/claim-state";
import { handoverDetail, handoverHeadline } from "@/lib/lost-found/display";
import type { HandoverView } from "@/lib/lost-found/types";

/**
 * The two-sided handover rule.
 *
 * This is the single most important property in the Lost & Found module: an
 * item must be unreachable as "returned" on one side's confirmation alone. The
 * source project got this wrong — only the finder could mark an item claimed,
 * so the person who lost it could never agree or object.
 *
 * The rule is enforced in four places and each one is checked separately:
 *   * the CHECK constraint on lf_claims (asserted in migrations.test.ts),
 *   * the SECURITY DEFINER RPCs (cannot be exercised here — no live database),
 *   * these predicates,
 *   * the panel, which renders only what these predicates allow.
 *
 * These tests import claim-state.ts, which imports nothing at all. It must stay
 * that way: importing the component instead would pull in the server actions,
 * reach lib/lost-found/db.ts, construct a Supabase client from absent env vars,
 * and fail at collection.
 */

const view = (over: Partial<HandoverView> = {}): HandoverView => ({
    claimStatus: "submitted",
    finderConfirmed: false,
    ownerConfirmed: false,
    ...over,
});

describe("isReturned — the rule", () => {
    it("is false when nobody has confirmed", () => {
        expect(isReturned(view())).toBe(false);
    });

    /**
     * THE REGRESSION. This is the bug the source project shipped. The finder
     * confirming a physical handover is a real fact, but it is only half of the
     * exchange — it says an object changed hands, not that the person who lost
     * it got it. Treating it as the end state is what let a finder declare an
     * item returned regardless of what the owner said.
     */
    it("is false when only the finder has confirmed", () => {
        expect(isReturned(view({ finderConfirmed: true }))).toBe(false);
    });

    it("is false when only the owner has confirmed", () => {
        expect(isReturned(view({ ownerConfirmed: true }))).toBe(false);
    });

    it("is true only when BOTH sides have confirmed", () => {
        expect(isReturned(view({ finderConfirmed: true, ownerConfirmed: true }))).toBe(true);
    });

    it("stays false when both confirmed but the claim was rejected", () => {
        expect(
            isReturned(
                view({ finderConfirmed: true, ownerConfirmed: true, claimStatus: "rejected" }),
            ),
        ).toBe(false);
    });

    it("stays false when both confirmed but the claim is disputed", () => {
        expect(
            isReturned(
                view({ finderConfirmed: true, ownerConfirmed: true, claimStatus: "disputed" }),
            ),
        ).toBe(false);
    });
});

describe("primaryAction — one action, and only for the side that has not acted", () => {
    it("offers nothing before the finder has confirmed", () => {
        // Otherwise the claimant supplies both halves and closes the item alone.
        expect(primaryAction(view())).toBeNull();
    });

    it("offers 'confirm receipt' once the finder has confirmed", () => {
        expect(primaryAction(view({ finderConfirmed: true }))).toBe("confirm_receipt");
    });

    it("offers nothing once receipt is confirmed — there is nothing left to do", () => {
        expect(primaryAction(view({ finderConfirmed: true, ownerConfirmed: true }))).toBeNull();
    });

    it("offers nothing on a settled claim", () => {
        expect(primaryAction(view({ claimStatus: "disputed" }))).toBeNull();
        expect(primaryAction(view({ claimStatus: "rejected" }))).toBeNull();
    });
});

describe("canWithdraw", () => {
    it("is allowed while nothing is confirmed", () => {
        expect(canWithdraw(view())).toBe(true);
    });

    /**
     * Withdrawing is refused once the finder has confirmed. That window is
     * exactly where the second confirmation is the only thing standing between
     * a disputed handover and a silent close, so the claimant must not be able
     * to pull out of it. lf_withdraw_claim() enforces the same refusal in SQL.
     */
    it("is refused once the finder has confirmed", () => {
        expect(canWithdraw(view({ finderConfirmed: true }))).toBe(false);
    });

    it("is refused on a settled claim", () => {
        expect(canWithdraw(view({ claimStatus: "disputed" }))).toBe(false);
    });
});

describe("canDispute", () => {
    it("is open on a live claim", () => {
        expect(canDispute(view())).toBe(true);
    });

    it("is closed once the item is returned", () => {
        expect(canDispute(view({ finderConfirmed: true, ownerConfirmed: true }))).toBe(false);
    });

    it("is closed on an already-disputed claim — disputing twice is not a thing", () => {
        expect(canDispute(view({ claimStatus: "disputed" }))).toBe(false);
    });
});

describe("waitingOn", () => {
    it("waits on the finder first", () => {
        expect(waitingOn(view())).toBe("finder");
    });

    it("waits on the owner after the finder", () => {
        expect(waitingOn(view({ finderConfirmed: true }))).toBe("owner");
    });

    it("waits on nobody once both have confirmed", () => {
        expect(waitingOn(view({ finderConfirmed: true, ownerConfirmed: true }))).toBeNull();
    });
});

describe("handover copy", () => {
    /**
     * The wording is a requirement, not decoration. A score or a state must
     * never be presented as proof, and every message has to say whose move it
     * is — "pending" leaves a reader unable to tell whether they are waiting or
     * being waited on.
     */
    it("never says the item is returned until both sides have confirmed", () => {
        expect(handoverHeadline(view({ finderConfirmed: true }))).not.toBe("Returned");
        expect(handoverHeadline(view({ ownerConfirmed: true }))).not.toBe("Returned");
        expect(handoverHeadline(view({ finderConfirmed: true, ownerConfirmed: true }))).toBe(
            "Returned",
        );
    });

    it("names whose move it is in every state", () => {
        expect(handoverHeadline(view({ finderConfirmed: true }))).toBe("Waiting on you");
        expect(handoverHeadline(view({ ownerConfirmed: true })).toLowerCase()).toContain("found");
    });

    it("does not use the word 'verified' anywhere", () => {
        const states = [
            view(),
            view({ finderConfirmed: true }),
            view({ ownerConfirmed: true }),
            view({ finderConfirmed: true, ownerConfirmed: true }),
            view({ claimStatus: "disputed" }),
            view({ claimStatus: "rejected" }),
        ];
        for (const state of states) {
            const text = `${handoverHeadline(state)} ${handoverDetail(state)}`.toLowerCase();
            expect(text).not.toContain("verified");
        }
    });
});
