/**
 * The caution-hold policy, as pure code.
 *
 * WHAT THIS FILE IS FOR, and what it is not.
 *
 * The database is the authority on money. `caution_hold_for()` in
 * supabase/migrations/0121_caution_ledger.sql computes the hold inside the
 * `security definer` function that writes the hold, from a column of a row it has
 * locked, and no signature anywhere in 0120–0123 accepts an amount from a caller.
 * That is deliberate and it is this repo's own documented lesson: 0102 §7 explains
 * at length that RLS evaluates the ROW and cannot see the REQUEST, so a rule about
 * a request-supplied value cannot live in RLS — the first iteration of this module
 * shipped exactly that bug over claim tokens and leaked every one of them. A
 * caller-supplied hold amount would be the identical mistake with rupees instead of
 * secrets.
 *
 * So this TypeScript table is NOT the enforcement and does not pretend to be. It
 * exists for three things the SQL cannot do:
 *
 *   1. be unit-tested. There are no Supabase credentials in this repo and no
 *      migration runner, so SQL is only ever asserted as TEXT — see
 *      tests/features/migrations.test.ts for what that can and cannot prove. The
 *      brief requires the band function to be pure and testable including the
 *      floor, the ceiling, the unknown default and each boundary, and only code
 *      that runs can be tested that way.
 *   2. let the listing form say, while somebody is typing an estimate, what that
 *      estimate will cost a claimant — before they post.
 *   3. hold the SENTENCES. The wording about money is a requirement, not styling
 *      (see below), so it lives next to the numbers it quotes and is tested.
 *
 * Two copies of a table of numbers is a drift hazard, so
 * tests/caution/hold-policy.test.ts parses the constant declarations out of BOTH
 * this file and 0121 and fails if any pair disagrees. That is the honest
 * arrangement: SQL decides, this file predicts and explains, and a test punishes
 * them for diverging. The figure a claimant is actually warned with comes from
 * `caution_hold_preview()` — i.e. from the database — never from here, so a drift
 * would show a stale explanation, not charge a wrong amount.
 *
 * THIS IS NOT A PAYMENT SYSTEM. Nothing in this module moves money, and there is
 * no provider, UPI, card, bank account or webhook anywhere in it. Every amount
 * below is campus credit: an integer on a row whose only effect is that a
 * student's derived balance goes down when they file a claim and back up when the
 * handover turns out to be honest. If the product ever wants REAL deposits, that
 * is a separate project needing legal and finance review — consumer consent, a
 * licensed payment provider, refunds as financial transactions, GST/tax treatment
 * of forfeited deposits, a disputes-and-reversal path, a data-retention policy,
 * and the minors question, since some SRM AP students are 17. Say that out loud
 * rather than letting this build imply it.
 *
 * WHY THE UI COPY IS IN A PURE MODULE. "Money is the place where clarity is an
 * ethical requirement." The sentence that states the cost has to be in the same
 * screen as the button that spends it, in plain numbers, and never in a tooltip.
 * Putting it here means the exact words are assertable by a test rather than
 * discoverable only by reading a JSX tree, which is how wording quietly degrades
 * into "Terms apply".
 *
 * Pure by construction: this file imports nothing but types, which are erased at
 * runtime, so it can never transitively reach a Supabase client — the same reason
 * lib/lost-found/claim-state.ts and lib/lost-found/display.ts are importable from
 * a test. See claim-state.ts's header for the full mechanism.
 */

import type { HoldBand, HoldQuote } from "./types";

/* -------------------------------------------------------------------------- */
/* THE CONSTANTS — mirrored in 0121's caution_hold_for(). Do not move one.     */
/* -------------------------------------------------------------------------- */

/**
 * The smallest a hold can be, in rupees.
 *
 * Below about ₹5 nothing is deterred. The person who claims a stranger's phone on
 * spec is weighing whether to bother typing a plausible `proof_answer` and spend
 * an evening at a handover; ₹1 does not enter that arithmetic, and ₹5 is small
 * enough that it never enters an honest one either. The calibration is a canteen
 * snack at Kattankulathur — the floor must stay cheaper than the thing the
 * claimant is going to do anyway, or it stops being a deterrent and becomes a
 * barrier.
 */
export const HOLD_FLOOR_RUPEES = 5;

/**
 * The largest a hold can be, in rupees.
 *
 * Half a day's wages for a casual worker, and well under one month's mess bill.
 * Above this, a student who lost a ₹60,000 phone has to decide whether reclaiming
 * their own property is worth real money they may not have this week — and a
 * student who decides no is a phone sitting in the found column forever. The
 * ceiling also bounds the argument: no hold in this system is ever large enough
 * for the campus to need a policy about it, which matters while this is credit
 * and not cash.
 */
export const HOLD_CEILING_RUPEES = 500;

/**
 * The hold when the poster gave no estimate — the documented default 0120's
 * optional column needs.
 *
 * Set at the mid band's typical figure rather than at the floor, and the honest
 * scope of that choice: this does NOT remove a finder's incentive to leave the
 * field blank on an expensive item, because ₹25 is still cheaper than the ₹500 a
 * declared ₹25,000 phone would hold. What it does prevent is the subtler collapse.
 * A blank listing must not be the CHEAPEST answer on the board, because if it were,
 * habitually skipping the field would be the cheapest answer for every listing and
 * the policy would quietly become "₹5 for everything". At ₹25 the floor still
 * belongs to genuinely cheap items that WERE estimated.
 *
 * The remaining gap is real and is a product decision rather than a number to
 * tune: the hold deters CLAIMANTS, and a finder who blanks the estimate to invite
 * free claims against their own phone is spending their own protection. If it ever
 * matters in practice the answer is an officer-visible flag on unvalued high-band
 * listings, not a higher default — a higher default prices out the honest
 * claimant, which is the only reason the field is optional. The test that pins
 * which of these is actually delivered is
 * `does not make an unvalued listing the cheapest answer in the policy`.
 */
export const UNKNOWN_VALUE_HOLD_RUPEES = 25;

/** Items worth up to this are the LOW band: a bottle, a cap, a charger, keys. */
export const LOW_BAND_MAX_RUPEES = 200;

/** Up to this, the MID band: a textbook set, earphones, a calculator, a jacket. */
export const MID_BAND_MAX_RUPEES = 2000;

/** Above MID_BAND_MAX_RUPEES: the HIGH band — phone, laptop, watch, jewellery. */
export const HIGH_BAND_START_RUPEES = MID_BAND_MAX_RUPEES + 1;

/**
 * Rates in BASIS POINTS (hundredths of a percent), not decimal fractions.
 *
 * MEASURED, NOT ASSUMED. At the rates shipped today the two forms agree: no value
 * up to ₹200,000 diverges between `ceil(v * 300 / 10000)` and `ceil(v * 0.03)`, so
 * this ordering is not repairing a live bug and no test claims that it is. It is
 * forestalling a latent one, which bites the moment anybody retunes a band —
 * `100 * 0.07` is 7.000000000000001 in IEEE-754, so `ceil` charges ₹8 for a nominal
 * 7% of ₹100 while Postgres' `numeric`, being exact decimal arithmetic, charges ₹7.
 * Two copies of one policy table disagreeing by a rupee, silently, at precisely the
 * round numbers a reviewer would spot-check, is the worst possible failure for a
 * feature whose entire claim is that the figure a claimant is warned with is the
 * figure the ledger charges.
 *
 * Integer numerator first, divide last, is exact below 2^53 and matches `numeric`
 * step for step. The drift test in tests/caution/hold-policy.test.ts is what keeps
 * that from being a promise nobody checks.
 */
export const LOW_BAND_RATE_BP = 200;
export const MID_BAND_RATE_BP = 300;
export const HIGH_BAND_RATE_BP = 400;

/** The basis-point denominator. Present so the two files can't disagree about it. */
export const HOLD_RATE_DIVISOR = 10000;

/**
 * How many claims one person may hold open at once.
 *
 * WHY 3. A student can plausibly have two things out of order at once — a wallet
 * and the ID card that was in it are one evening's bad luck — and a genuine
 * claimant should never meet the ceiling. Three is one more than that, and far
 * short of a sweep: the mechanism the cap exists to stop is somebody working down
 * the found column claiming phones they have never seen, and each of those
 * already costs them a hold. Lower (1–2) refuses honest multi-item losses and
 * generates support requests the campus has no way to settle; higher (5+) stops
 * being a cap and becomes a speed bump, because the hold is the deterrent and the
 * cap only bounds how much of it can be spent at once. 3 is the number at which
 * both failure modes are far away.
 *
 * Enforced inside `lf_open_claim()` in 0122 under an advisory transaction lock
 * keyed on the claimant, not as a UI disabled-state: two racing claims by the same
 * person lock two DIFFERENT item rows, so they would not serialise against each
 * other and a bare count would be advisory. 0102's comment on the item lock says
 * the reasoning: the lock is what turns "checked" into "guaranteed".
 */
export const MAX_LIVE_CLAIMS_PER_CLAIMANT = 3;

/** The rupee sign. One place, so no component hand-writes a ₹. */
export const RUPEE_SIGN = "₹";

/**
 * The upper bound on a declared value, mirroring 0120's CHECK on
 * `lf_items.declared_value`.
 *
 * Not a valuation ceiling — no hold in this system is affected by it, because
 * HOLD_CEILING_RUPEES binds at ₹12,500 and everything above that costs the same
 * ₹500. It is a typo guard: a listing whose row says it is worth ₹9,999,999,999
 * makes the officer reading the dispute queue unable to tell whether the finder is
 * wrong or the form is broken, and an adjudicator who cannot trust the evidence on
 * the screen should not be deciding a forfeiture from it.
 */
export const MAX_DECLARED_VALUE_RUPEES = 10_000_000;

/* -------------------------------------------------------------------------- */
/* THE BAND FUNCTION                                                           */
/* -------------------------------------------------------------------------- */

function ceilDivision(numerator: number, denominator: number): number {
    return Math.ceil(numerator / denominator);
}

function clampHold(amount: number): number {
    return Math.max(HOLD_FLOOR_RUPEES, Math.min(HOLD_CEILING_RUPEES, amount));
}

/** Whether a value is a usable estimate at all, without trusting the caller. */
function isDeclaredValue(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        Number.isInteger(value) &&
        value > 0
    );
}

/**
 * THE POLICY. Given what the listing says the item is worth, in whole rupees,
 * return the hold and the band that produced it.
 *
 * `null` / `undefined` / a non-positive / a non-integer / anything that is not a
 * number at all means UNKNOWN. That last clause matters more than it looks: this
 * function is called with values that came from a form field and from a database
 * column, and a policy that returns NaN for a stray string would silently produce
 * a hold of no size. Refusing into the documented default is the safe direction.
 *
 * The shape is: band picks the rate, the rate sets the amount, the floor and
 * ceiling wrap the result. Rates RISE with value on purpose — see 0121's comment
 * for the monotonicity argument, which is the reason a fatter percentage on cheap
 * things would have been wrong rather than merely different.
 */
export function cautionHoldFor(declaredValue: number | null | undefined): HoldQuote {
    if (!isDeclaredValue(declaredValue)) {
        return { amountInr: UNKNOWN_VALUE_HOLD_RUPEES, band: "unknown" };
    }

    let band: HoldBand;
    let rateBp: number;

    if (declaredValue <= LOW_BAND_MAX_RUPEES) {
        band = "low";
        rateBp = LOW_BAND_RATE_BP;
    } else if (declaredValue <= MID_BAND_MAX_RUPEES) {
        band = "mid";
        rateBp = MID_BAND_RATE_BP;
    } else {
        band = "high";
        rateBp = HIGH_BAND_RATE_BP;
    }

    return {
        amountInr: clampHold(ceilDivision(declaredValue * rateBp, HOLD_RATE_DIVISOR)),
        band,
    };
}

/**
 * The cap, as a predicate the form and the action can both ask.
 *
 * `liveCount` is read from `caution_hold_preview()` / `caution_my_summary()`, i.e.
 * from the database's own count of the caller's live claims — never counted in the
 * browser, where a stale number would either block a claim that was allowed or
 * invite one that would be refused.
 */
export function canOpenAnotherClaim(liveCount: number): boolean {
    if (!Number.isFinite(liveCount) || liveCount < 0) return true;
    return liveCount < MAX_LIVE_CLAIMS_PER_CLAIMANT;
}

/** How many more claims this person may open, floored at zero for display. */
export function remainingClaims(liveCount: number): number {
    if (!Number.isFinite(liveCount) || liveCount < 0) return MAX_LIVE_CLAIMS_PER_CLAIMANT;
    return Math.max(0, MAX_LIVE_CLAIMS_PER_CLAIMANT - liveCount);
}

/* -------------------------------------------------------------------------- */
/* THE SENTENCES                                                               */
/* -------------------------------------------------------------------------- */

/**
 * ₹1,200 — no decimals anywhere, because every amount in this feature is an
 * integer number of rupees and a "₹36.00" would imply a precision the ledger does
 * not have. `en-IN` grouping is the difference between ₹1,200 and ₹1,20,000, and
 * this is a Tamil Nadu campus app: the Indian numbering is the correct one, not a
 * flourish.
 *
 * A negative is rendered as "-₹500" with the sign OUTSIDE the symbol, because
 * "-₹" and "₹-500" are both seen in Indian contexts and only one of them reads
 * correctly to a screen reader.
 */
export function formatRupees(amountInr: number): string {
    if (!Number.isFinite(amountInr)) return `${RUPEE_SIGN}0`;
    const rounded = Math.trunc(amountInr);
    const sign = rounded < 0 ? "-" : "";
    const digits = Math.abs(rounded).toLocaleString("en-IN", {
        maximumFractionDigits: 0,
        useGrouping: true,
    });
    return `${sign}${RUPEE_SIGN}${digits}`;
}

/** What the band is, in the words a student reads rather than a developer. */
export function bandLabel(band: HoldBand): string {
    switch (band) {
        case "low":
            return "a low-value item";
        case "mid":
            return "a mid-value item";
        case "high":
            return "a high-value item";
        case "unknown":
            return "an item nobody valued";
    }
}

/**
 * THE WARNING. Shown before the claim is filed, and again at the confirm step.
 *
 * This exact string is the deliverable, which is why it is built here rather than
 * written inline in JSX: the brief requires the cost to be stated before the claim
 * is filed, in plain numbers, in the sentence the user reads, and never buried in
 * a tooltip. A test can assert this contains the number, the word "forfeits" and
 * the fact that it is credit rather than cash. A test cannot assert any of that
 * about a paragraph of Tailwind markup.
 *
 * Three things it must and does say:
 *   1. the amount, as a figure, in the sentence;
 *   2. that it is HELD and comes back — the condition ("until the owner confirms")
 *      is the reason it is not a fee;
 *   3. that a false claim forfeits it, which is the whole point of the mechanism
 *      and the thing a claimant must not discover afterwards.
 */
export function holdWarningSentence(amountInr: number): string {
    return `This holds ${formatRupees(amountInr)} of campus credit until the owner confirms you got it back — it is not money you pay. A false claim forfeits it.`;
}

/** The confirm-step restatement: same number, now with what happens next. */
export function holdReleaseSentence(amountInr: number): string {
    return `${formatRupees(amountInr)} of campus credit is held against this claim. It comes back to you when both sides have confirmed — confirming receipt is what releases it.`;
}

/** The refund sentence, shown after a withdrawal so the agency is visible. */
export function holdRefundSentence(amountInr: number): string {
    return `Claim withdrawn. ${formatRupees(amountInr)} of campus credit has been returned to you.`;
}

/**
 * Why a forfeiture happened, in the claimant's own view. The officer's words are
 * shown verbatim rather than paraphrased: "the difference between a rule and a
 * punishment someone discovers after the fact" is that the reason is the
 * decision-maker's, in their hand, and rewriting it into UI boilerplate would
 * launder the accountability out of it.
 */
export function holdForfeitSentence(amountInr: number, officerReason: string | null): string {
    const reason = officerReason?.trim();
    return `You forfeited ${formatRupees(amountInr)} of campus credit on a claim an officer decided was not yours${
        reason ? `: “${reason}”` : ""
    }.`;
}

/** The cap, in the claimant's terms, so a refusal is not a mystery. */
export function claimCapSentence(limit: number = MAX_LIVE_CLAIMS_PER_CLAIMANT): string {
    return `You can have ${limit} claims open at a time. Withdraw one to start another.`;
}

/**
 * The line that says, wherever a number appears, what kind of number it is.
 *
 * Required by the brief: state plainly in the UI that this is campus credit, not
 * money paid. It is a function so it cannot be dropped from one surface by
 * someone who thought the heading was enough.
 */
export const CAMPUS_CREDIT_DISCLAIMER =
    "Campus credit, not money paid. Nothing here is charged, transferred or refundable in cash — this ledger only records what a claim costs you inside the app.";
