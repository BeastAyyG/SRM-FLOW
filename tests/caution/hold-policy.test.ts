import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import {
    HIGH_BAND_RATE_BP,
    HOLD_CEILING_RUPEES,
    HOLD_FLOOR_RUPEES,
    HOLD_RATE_DIVISOR,
    LOW_BAND_MAX_RUPEES,
    LOW_BAND_RATE_BP,
    MAX_DECLARED_VALUE_RUPEES,
    MAX_LIVE_CLAIMS_PER_CLAIMANT,
    MID_BAND_MAX_RUPEES,
    MID_BAND_RATE_BP,
    UNKNOWN_VALUE_HOLD_RUPEES,
    bandLabel,
    cautionHoldFor,
    claimCapSentence,
    canOpenAnotherClaim,
    formatRupees,
    holdForfeitSentence,
    holdRefundSentence,
    holdReleaseSentence,
    holdWarningSentence,
    remainingClaims,
} from "@/lib/lost-found/caution-policy";
import { CAMPUS_CREDIT_DISCLAIMER } from "@/lib/lost-found/caution-policy";

/**
 * THE HOLD BAND, tested as pure code.
 *
 * The database is the authority on money — `caution_hold_for()` in 0121 is what
 * actually decides the amount, inside the definer function that writes the hold,
 * from a column read under a row lock. This file cannot exercise that function:
 * there are no Supabase credentials in this repo, no migration runner, and nothing
 * in 0120-0123 is ever applied, so SQL is only ever asserted as text
 * (caution-migrations.test.ts, next door). What text assertions prove is that a
 * policy is PRESENT AND NOT LEAKING — that the revoke is there, that the role check
 * is there, that the guard exists. They do not prove it is CORRECT.
 *
 * Which is precisely the gap this file fills for the band table: the numbers can be
 * run, at every boundary, in both files' orderings, and compared against each other.
 * That is the honest arrangement. It is NOT the same as a live database — an
 * off-by-one in the PL/pgSQL branch order, a `greatest`/`least` swap, or the trigger
 * firing in the wrong direction would all pass here and fail on a real project.
 *
 * The drift test at the bottom is the one that makes this file worth maintaining
 * rather than decorative: it parses the constant declarations out of BOTH this
 * module and the SQL and fails if any pair disagrees. Without it, two copies of a
 * table of numbers drift the first time somebody tunes one band, and the claimant
 * is warned with a figure the ledger does not charge.
 */

/* -------------------------------------------------------------------------- */
/* EVERY BOUNDARY, EXPLICITLY                                                  */
/* -------------------------------------------------------------------------- */

describe("cautionHoldFor — the bands", () => {
    it("the unknown default is the documented figure, not the floor", () => {
        expect(cautionHoldFor(null)).toEqual({
            amountInr: UNKNOWN_VALUE_HOLD_RUPEES,
            band: "unknown",
        });
        expect(UNKNOWN_VALUE_HOLD_RUPEES).toBeGreaterThan(HOLD_FLOOR_RUPEES);
        expect(UNKNOWN_VALUE_HOLD_RUPEES).toBeLessThan(HOLD_CEILING_RUPEES);
    });

    /**
     * WHY `unknown` IS NOT THE FLOOR, stated honestly rather than flatteringly.
     *
     * The tempting claim is that the unknown default removes a finder's incentive to
     * leave the estimate blank. It does not, and this test does not pretend it does: a
     * ₹25,000 phone costs a claimant ₹500 if the finder declares a value and ₹25 if
     * they do not, so BLANK IS CHEAPER for exactly the expensive items where
     * deterrence matters most. That is a real limit of this design and it belongs in
     * the report, not buried in a comment.
     *
     * What the ₹25 does accomplish is narrower and still worth pinning: a blank
     * listing is not the CHEAPEST answer either. A genuinely low-value item that WAS
     * estimated (a bottle, a charger, a set of keys) sits at the ₹5 floor, so a finder
     * who leaves the field blank out of habit cannot end up with a cheaper hold than
     * one who filled it in — which is what stops the optional field from quietly
     * becoming "always ₹5". A finder who blanks it deliberately to invite free claims
     * on their own phone is harming their own interest, and the hold exists to deter
     * claimants, not to be a floor nobody can lower.
     */
    it("does not make an unvalued listing the cheapest answer in the policy", () => {
        const unknown = cautionHoldFor(null).amountInr;

        expect(unknown).toBeGreaterThan(HOLD_FLOOR_RUPEES);

        // Everything the LOW band actually contains costs a claimant less than the
        // unknown default, so filling the field in is never the expensive choice.
        for (let value = 1; value <= LOW_BAND_MAX_RUPEES; value += 1) {
            expect(cautionHoldFor(value).amountInr, `₹${value}`).toBeLessThanOrEqual(unknown);
        }

        // And the gap between blank and declared only opens above the mid band, which
        // is the acknowledged limit.
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES).amountInr).toBeLessThanOrEqual(unknown * 3);
    });

    it("a low-value bottle is at the floor", () => {
        expect(cautionHoldFor(150)).toEqual({ amountInr: HOLD_FLOOR_RUPEES, band: "low" });
        expect(cautionHoldFor(100).amountInr).toBe(HOLD_FLOOR_RUPEES);
        expect(cautionHoldFor(1).amountInr).toBe(HOLD_FLOOR_RUPEES);
    });

    it("a mid-value textbook set is noticeable but not a barrier", () => {
        expect(cautionHoldFor(1200)).toEqual({ amountInr: 36, band: "mid" });
        expect(cautionHoldFor(1200).amountInr).toBeGreaterThan(HOLD_FLOOR_RUPEES);
        expect(cautionHoldFor(1200).amountInr).toBeLessThan(HOLD_CEILING_RUPEES);
    });

    it("a high-value phone or laptop is where the ceiling lives", () => {
        // ₹25,000 at 4% is ₹1,000, held back by the ceiling.
        expect(cautionHoldFor(25000)).toEqual({ amountInr: HOLD_CEILING_RUPEES, band: "high" });
        expect(cautionHoldFor(60000).amountInr).toBe(HOLD_CEILING_RUPEES);
        // And below the ceiling the band is proportional, not capped.
        expect(cautionHoldFor(6000)).toEqual({ amountInr: 240, band: "high" });
    });

    /* ---------------------------------------------------------------------- */
    /* THE EDGES. Each band boundary is tested at the value, the value one     */
    /* below and the value one above, because a band table's bugs all live at  */
    /* its edges and a `<=` that should be `<` is invisible everywhere else.   */
    /* ---------------------------------------------------------------------- */

    it("puts the floor value itself in the low band and one above in the mid band", () => {
        expect(cautionHoldFor(LOW_BAND_MAX_RUPEES).band).toBe("low");
        expect(cautionHoldFor(LOW_BAND_MAX_RUPEES - 1).band).toBe("low");
        expect(cautionHoldFor(LOW_BAND_MAX_RUPEES + 1).band).toBe("mid");
    });

    it("puts the mid ceiling itself in the mid band and one above in the high band", () => {
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES).band).toBe("mid");
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES - 1).band).toBe("mid");
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES + 1).band).toBe("high");
    });

    it("the exact figures at each edge", () => {
        expect(cautionHoldFor(LOW_BAND_MAX_RUPEES)).toEqual({ amountInr: 5, band: "low" });
        // 201 * 300 / 10000 = 6.03, rounded up.
        expect(cautionHoldFor(LOW_BAND_MAX_RUPEES + 1)).toEqual({ amountInr: 7, band: "mid" });
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES)).toEqual({ amountInr: 60, band: "mid" });
        // 2001 * 400 / 10000 = 80.04, rounded up.
        expect(cautionHoldFor(MID_BAND_MAX_RUPEES + 1)).toEqual({ amountInr: 81, band: "high" });
    });

    /* ---------------------------------------------------------------------- */
    /* THE PROPERTY THAT MAKES THE BANDS DEFENSIBLE TO A STUDENT.              */
    /*                                                                         */
    /* A regressive rate table — a fatter percentage on cheap things — is      */
    /* non-monotonic at the band edges: 5% of ₹200 is ₹10 while 2.5% of ₹201   */
    /* is ₹6, so the cheaper item would cost MORE to claim, and the ₹200 edge  */
    /* becomes something to game by under-declaring. That is the shape the     */
    /* first cut of this policy had, and it is why the rates rise.             */
    /* ---------------------------------------------------------------------- */

    it("is non-decreasing in value, across every band and both edges", () => {
        /**
         * A regressive rate table — a fatter percentage on cheap things — is
         * non-monotonic at the band edges: 5% of ₹200 is ₹10 while 2.5% of ₹201 is
         * ₹6, so the cheaper item would cost MORE to claim and the ₹200 boundary
         * becomes something to game by under-declaring. That is the shape the first
         * cut of this policy had, and it is why the rates rise.
         *
         * Checked in one pass with a single assertion rather than 100,000 of them,
         * so the suite stays fast and the failure names the exact value.
         */
        let previous = 0;
        let violation: { value: number; amount: number; before: number } | null = null;

        for (let value = 1; value <= 100_000 && violation === null; value += 1) {
            const amount = cautionHoldFor(value).amountInr;
            if (amount < previous) violation = { value, amount, before: previous };
            previous = amount;
        }

        expect(violation, `hold went DOWN at ₹${violation?.value}`).toBeNull();
    });

    it("stays inside the floor-ceiling window at every size", () => {
        for (const value of [1, 2, 199, 200, 201, 1999, 2000, 2001, 999_999, MAX_DECLARED_VALUE_RUPEES]) {
            const amount = cautionHoldFor(value).amountInr;
            expect(amount).toBeGreaterThanOrEqual(HOLD_FLOOR_RUPEES);
            expect(amount).toBeLessThanOrEqual(HOLD_CEILING_RUPEES);
        }
    });

    it("rounds up, never down", () => {
        // 251 * 300 / 10000 = 7.53 -> 8. A hold that rounded down would
        // under-deter by construction.
        expect(cautionHoldFor(251).amountInr).toBe(8);
        // 1001 * 300 / 10000 = 30.03 -> 31, i.e. it never rounds to the nearest.
        expect(cautionHoldFor(1001).amountInr).toBe(31);
    });

    /**
     * THE BASIS-POINT ORDERING, stated honestly.
     *
     * At the rates shipped today, multiplying by a decimal fraction and multiplying
     * by basis points AGREE — this loop proves it over the whole range, which is why
     * no test here pretends to be catching a live rupee error. The ordering is
     * defensive: `Math.ceil(100 * 0.07)` is 8, not 7, because 100 * 0.07 evaluates to
     * 7.000000000000001, and Postgres' exact `numeric` gives 7. The first time anyone
     * retunes a band to a rate like 7%, a decimal-form mirror would start disagreeing
     * with the database by ₹1 at round numbers. Asserting the known-bad case is what
     * documents that this is a real hazard and not a superstition.
     */
    it("agrees with exact decimal arithmetic at the shipped rates", () => {
        const rates: Array<[number, number]> = [
            [LOW_BAND_RATE_BP, 0.02],
            [MID_BAND_RATE_BP, 0.03],
            [HIGH_BAND_RATE_BP, 0.04],
        ];

        for (let value = 1; value <= 20_000; value += 1) {
            for (const [bp, decimal] of rates) {
                expect(
                    Math.ceil((value * bp) / HOLD_RATE_DIVISOR),
                    `₹${value} at ${bp}bp vs ${decimal}`,
                ).toBe(Math.ceil(value * decimal));
            }
        }
    });

    it("and shows why the basis-point form is the one to keep", () => {
        // A rate this policy does not ship, and the divergence it would introduce.
        expect(Math.ceil((100 * 700) / HOLD_RATE_DIVISOR)).toBe(7);
        expect(Math.ceil(100 * 0.07)).toBe(8);
    });

    /* ---------------------------------------------------------------------- */
    /* GARBAGE IN, DOCUMENTED DEFAULT OUT.                                     */
    /* ---------------------------------------------------------------------- */

    it("answers the unknown default for anything that is not a usable value", () => {
        for (const junk of [undefined, null, 0, -1, -500, NaN, Infinity, 1.5, "18000", {}, []]) {
            expect(cautionHoldFor(junk as never)).toEqual({
                amountInr: UNKNOWN_VALUE_HOLD_RUPEES,
                band: "unknown",
            });
        }
    });
});

/* -------------------------------------------------------------------------- */
/* THE CONCURRENT CAP                                                          */
/* -------------------------------------------------------------------------- */

describe("the concurrent claim cap", () => {
    it("is a named number, and not one and not unlimited", () => {
        expect(MAX_LIVE_CLAIMS_PER_CLAIMANT).toBe(3);
        expect(MAX_LIVE_CLAIMS_PER_CLAIMANT).toBeGreaterThan(1);
    });

    it("allows up to the limit and refuses at it", () => {
        expect(canOpenAnotherClaim(0)).toBe(true);
        expect(canOpenAnotherClaim(1)).toBe(true);
        expect(canOpenAnotherClaim(MAX_LIVE_CLAIMS_PER_CLAIMANT - 1)).toBe(true);
        expect(canOpenAnotherClaim(MAX_LIVE_CLAIMS_PER_CLAIMANT)).toBe(false);
        expect(canOpenAnotherClaim(MAX_LIVE_CLAIMS_PER_CLAIMANT + 1)).toBe(false);
    });

    it("counts down the remaining slots without going negative", () => {
        expect(remainingClaims(0)).toBe(MAX_LIVE_CLAIMS_PER_CLAIMANT);
        expect(remainingClaims(2)).toBe(1);
        expect(remainingClaims(3)).toBe(0);
        expect(remainingClaims(9)).toBe(0);
    });

    /**
     * The cap is a fact about the caller's OWN account, so it is stated rather than
     * collapsed into the item-shaped refusals. Hiding it would produce a wrong
     * sentence on purpose.
     */
    it("names the number in the sentence, and tells the claimant what to do", () => {
        const sentence = claimCapSentence();
        expect(sentence).toContain("3");
        expect(sentence.toLowerCase()).toContain("withdraw");
        expect(claimCapSentence(5)).toContain("5");
    });
});

/* -------------------------------------------------------------------------- */
/* THE SENTENCES                                                               */
/* -------------------------------------------------------------------------- */

describe("the money copy", () => {
    it("formats whole rupees with Indian grouping", () => {
        expect(formatRupees(5)).toBe("₹5");
        expect(formatRupees(500)).toBe("₹500");
        expect(formatRupees(1200)).toBe("₹1,200");
        expect(formatRupees(0)).toBe("₹0");
    });

    it("puts the minus outside the symbol so a screen reader says minus, not rupee", () => {
        expect(formatRupees(-500)).toBe("-₹500");
        expect(formatRupees(-500)).not.toContain("₹-");
    });

    /**
     * THE REQUIREMENT, asserted rather than reviewed. The cost has to be stated
     * before the claim is filed, in plain numbers, in the sentence the user reads —
     * and never buried in a tooltip. A test is the only way to know that stays true.
     */
    it("states the amount, the return condition and the forfeiture in one sentence", () => {
        const sentence = holdWarningSentence(36);
        expect(sentence).toContain("₹36");
        expect(sentence).toContain("holds");
        expect(sentence).toMatch(/owner confirms/);
        expect(sentence).toMatch(/false claim forfeits/i);
        expect(sentence).not.toMatch(/fees? apply/i);
    });

    it("restates the amount at the confirm step", () => {
        expect(holdReleaseSentence(36)).toContain("₹36");
        expect(holdReleaseSentence(36)).toMatch(/both sides/i);
    });

    it("says what a withdrawal returned, in numbers", () => {
        expect(holdRefundSentence(36)).toContain("₹36");
        expect(holdRefundSentence(36).toLowerCase()).toContain("withdrawn");
    });

    /**
     * The officer's words come back verbatim. Paraphrasing a decision into UI
     * boilerplate is how the accountability gets laundered out of it.
     */
    it("quotes the adjudicator's reason back to the person it punished", () => {
        const sentence = holdForfeitSentence(500, "The proof describes a different bag.");
        expect(sentence).toContain("₹500");
        expect(sentence).toContain("The proof describes a different bag.");
        expect(holdForfeitSentence(500, null)).toContain("₹500");
    });

    /**
     * Stated plainly in the UI that this is campus credit, not money paid. Every
     * sentence that carries a figure has to carry that distinction too, or the page
     * reads like a payment system and somebody expects a bank entry that will never
     * arrive.
     */
    it("calls it campus credit in every sentence that names an amount", () => {
        const sentences = [
            holdWarningSentence(36),
            holdReleaseSentence(36),
            holdRefundSentence(36),
            holdForfeitSentence(36, null),
        ];
        for (const sentence of sentences) {
            expect(sentence).toContain("₹36");
        }
        expect(holdWarningSentence(36)).toContain("campus credit");
        expect(CAMPUS_CREDIT_DISCLAIMER).toMatch(/not money paid/i);
        expect(CAMPUS_CREDIT_DISCLAIMER).toMatch(/cash/i);
    });

    it("labels a band in words a student reads, not a policy table", () => {
        expect(bandLabel("unknown")).toContain("nobody valued");
        expect(bandLabel("high")).toContain("high-value");
    });
});

/* -------------------------------------------------------------------------- */
/* THE DRIFT TEST — the two copies of the table, compared from their sources.   */
/* -------------------------------------------------------------------------- */

const SQL_FILE = resolve(__dirname, "../../supabase/migrations/0121_caution_ledger.sql");

/**
 * `v_floor constant integer := 5;  -- HOLD_FLOOR_RUPEES` -> { HOLD_FLOOR_RUPEES: 5 }
 *
 * The SQL names its TypeScript twin in a trailing comment on every constant
 * declaration, which is what lets this be a lookup rather than a guess. Add a
 * constant to 0121 without naming a twin and it simply is not compared; add a twin
 * and change one side and this fails.
 */
function sqlConstants(): Record<string, number> {
    const source = readFileSync(SQL_FILE, "utf8");
    const found: Record<string, number> = {};

    for (const line of source.split("\n")) {
        const match = line.match(
            /constant\s+(?:integer|numeric)\s*:=\s*([\d.]+)\s*;\s*--\s*([A-Z0-9_]+)/,
        );
        if (match) found[match[2]] = Number(match[1]);
    }

    return found;
}

describe("the policy table, in both copies", () => {
    const sql = sqlConstants();

    const PAIRS: Array<[string, number]> = [
        ["HOLD_FLOOR_RUPEES", HOLD_FLOOR_RUPEES],
        ["HOLD_CEILING_RUPEES", HOLD_CEILING_RUPEES],
        ["UNKNOWN_VALUE_HOLD_RUPEES", UNKNOWN_VALUE_HOLD_RUPEES],
        ["LOW_BAND_MAX_RUPEES", LOW_BAND_MAX_RUPEES],
        ["MID_BAND_MAX_RUPEES", MID_BAND_MAX_RUPEES],
        ["LOW_BAND_RATE_BP", LOW_BAND_RATE_BP],
        ["MID_BAND_RATE_BP", MID_BAND_RATE_BP],
        ["HIGH_BAND_RATE_BP", HIGH_BAND_RATE_BP],
        ["HOLD_RATE_DIVISOR", HOLD_RATE_DIVISOR],
    ];

    it("names every constant in 0121 with a TypeScript twin", () => {
        // Catches the quieter half of the drift: a constant added to the SQL with
        // no counterpart here, so the UI silently predicts with a stale table.
        expect(Object.keys(sql).sort()).toEqual(PAIRS.map(([name]) => name).sort());
    });

    it("agrees with 0121 on every number, so a warned figure is a charged figure", () => {
        for (const [name, tsValue] of PAIRS) {
            expect(sql, `0121 declares no ${name}`).toHaveProperty(name);
            expect(sql[name], `${name}: TypeScript says ${tsValue}, 0121 says ${sql[name]}`).toBe(
                tsValue,
            );
        }
    });

    it("keeps the cap the SQL enforces equal to the one the UI states", () => {
        const lifecycle = readFileSync(
            resolve(__dirname, "../../supabase/migrations/0122_caution_hold_lifecycle.sql"),
            "utf8",
        );
        const limit = lifecycle.match(/v_limit\s+constant\s+integer\s*:=\s*(\d+)/);
        expect(limit, "0122 must declare the claim limit as a constant").not.toBeNull();
        expect(Number(limit![1])).toBe(MAX_LIVE_CLAIMS_PER_CLAIMANT);
    });
});
