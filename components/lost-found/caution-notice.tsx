"use client";

import { useEffect, useState } from "react";
import { Info, ShieldAlert, Wallet } from "lucide-react";
import { getHoldPreview } from "@/app/actions/lost-found/caution";
import {
    CAMPUS_CREDIT_DISCLAIMER,
    HOLD_FLOOR_RUPEES,
    claimCapSentence,
    formatRupees,
    holdWarningSentence,
} from "@/lib/lost-found/caution-policy";
import type { HoldBand } from "@/lib/lost-found/types";

/**
 * The cost, stated before the claim is filed.
 *
 * WHY THIS COMPONENT EXISTS SEPARATELY FROM THE FORM.
 *
 * Money is the place where clarity is an ethical requirement, and the requirement
 * here is specific: the number has to be in the sentence the user reads, next to
 * the button that spends it, and never in a tooltip they have to discover. Putting
 * it in one component is what lets the claim form, the listing page and the officer
 * queue all carry the same statement instead of paraphrasing it three times — and
 * a paraphrase is where "a false claim forfeits it" quietly becomes fine print.
 *
 * WHY THE AMOUNT IS FETCHED RATHER THAN COMPUTED HERE.
 * `getHoldPreview()` asks `caution_hold_preview()` in 0122, so the figure on screen
 * is the figure the database will charge, derived from a column the RPC read under
 * a row lock. The pure policy in caution-policy.ts could produce the same number
 * without a round trip, and does NOT get used here, because a browser-computed
 * deposit is a browser-computable deposit: whatever the claim form shows is the
 * thing the claimant is agreeing to, and it should not be a thing they can edit.
 *
 * WHY UNAVAILABLE IS NOT BLOCKING.
 * When the quote cannot be read the notice states the rule without a number and the
 * form still submits. Two reasons. First, if 0120–0123 are not applied on this
 * project then `lf_open_claim()` is still 0102's and files no hold at all, so
 * blocking would refuse a claim to protect a deposit that cannot exist — and that is
 * exactly the "quietly unuseful" failure this module keeps arguing against. Second,
 * the amount is not consent to be charged: the charge happens in the database
 * whichever number is on screen, so a refusal here would buy the claimant nothing.
 * The floor is quoted as a lower bound so the sentence still says something true.
 *
 * NO MOTION LIBRARY, no new dependencies: one inline opacity transition on the
 * swap from "working out" to "the number", and 0121's CSS already turns any
 * transform-based feedback into a cross-fade when reduced motion is requested.
 */
export function CautionNotice({
    itemToken,
    compact = false,
}: {
    itemToken: string;
    /** Narrower copy for the listing page, where the form has its own heading. */
    compact?: boolean;
}) {
    const [state, setState] = useState<{
        phase: "loading" | "ready" | "unknown";
        amountInr: number | null;
        band: HoldBand | null;
        liveClaims: number;
        liveClaimLimit: number;
    }>({ phase: "loading", amountInr: null, band: null, liveClaims: 0, liveClaimLimit: 3 });

    useEffect(() => {
        let cancelled = false;

        // Called the same way claim-panel.tsx calls confirm.ts: a static import of
        // the server action, invoked from an effect. The action is read-only, so a
        // failure here degrades into the no-number copy below rather than a thrown
        // render — which is why the listing page can still show an item when the
        // ledger is unreachable.
        getHoldPreview(itemToken)
            .then((result) => {
                if (cancelled) return;
                if (result.ok) {
                    setState({
                        phase: "ready",
                        amountInr: result.data.amountInr,
                        band: result.data.band,
                        liveClaims: result.data.liveClaims,
                        liveClaimLimit: result.data.liveClaimLimit,
                    });
                    return;
                }
                setState((previous) => ({ ...previous, phase: "unknown" }));
            })
            .catch(() => {
                if (!cancelled) setState((previous) => ({ ...previous, phase: "unknown" }));
            });

        return () => {
            cancelled = true;
        };
    }, [itemToken]);

    const amount = state.amountInr;
    const nearCap = state.phase === "ready" && state.liveClaims >= state.liveClaimLimit;

    return (
        <div
            className="rounded-[var(--radius-md)] border border-[var(--warning)]/40 bg-[var(--warning-bg)] p-3 transition-opacity duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)]"
            aria-live="polite"
        >
            <div className="flex items-start gap-2">
                <ShieldAlert
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                    aria-hidden="true"
                />
                <div className="space-y-1.5">
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        <strong className="font-semibold">Only claim it if it is yours.</strong>{" "}
                        {state.phase === "loading" ? (
                            // The rule, before the number: waiting for a quote must
                            // not read as "no cost applies".
                            <>
                                This claim will hold campus credit until the owner confirms you
                                got it back. A false claim forfeits it.
                            </>
                        ) : amount !== null ? (
                            holdWarningSentence(amount)
                        ) : (
                            <>
                                This claim will hold campus credit — at least{" "}
                                {formatRupees(HOLD_FLOOR_RUPEES)} — until the owner confirms you
                                got it back. A false claim forfeits it.
                            </>
                        )}
                    </p>

                    {!compact && state.phase === "ready" && amount !== null ? (
                        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                            <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                                {state.band === "unknown"
                                    ? "Nobody valued this item, so the policy's default for an unknown value applies."
                                    : `Sized from the value the poster gave, in the ${state.band} band.`}
                            </span>
                        </p>
                    ) : null}

                    {nearCap ? (
                        <p className="text-[11px] leading-relaxed text-[var(--error)]">
                            {claimCapSentence(state.liveClaimLimit)}
                        </p>
                    ) : null}

                    <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                        {CAMPUS_CREDIT_DISCLAIMER}
                    </p>
                </div>
            </div>
        </div>
    );
}

/**
 * The same statement where the number is already in hand — the confirm step, the
 * claim panel, the listing page after a claim exists. Takes the amount from the
 * database row rather than re-asking, because that number is history now and must
 * not move if the policy or the estimate changes underneath it.
 */
export function HoldStatement({
    amountInr,
    sentences,
    tone = "warning",
}: {
    amountInr: number;
    /** The sentences, built by caution-policy.ts so the wording stays assertable. */
    sentences: string[];
    tone?: "warning" | "success" | "neutral";
}) {
    const TONE = {
        warning: "border-[var(--warning)]/40 bg-[var(--warning-bg)]",
        success: "border-[var(--success)]/40 bg-[var(--success-bg)]",
        neutral: "border-[var(--glass-border)] bg-[var(--bg-surface)]",
    } as const;

    const Icon = tone === "success" ? Wallet : ShieldAlert;
    const iconClass =
        tone === "success"
            ? "text-[var(--success)]"
            : tone === "warning"
              ? "text-[var(--warning)]"
              : "text-[var(--text-muted)]";

    return (
        <div className={`rounded-[var(--radius-md)] border p-3 ${TONE[tone]}`}>
            <div className="flex items-start gap-2">
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
                <div className="space-y-1">
                    {sentences.map((sentence) => (
                        <p
                            key={sentence}
                            className="text-xs leading-relaxed text-[var(--text-secondary)]"
                        >
                            {sentence}
                        </p>
                    ))}
                    <p className="text-[11px] text-[var(--text-subtle)] tabular-nums">
                        {formatRupees(amountInr)} of campus credit
                    </p>
                </div>
            </div>
        </div>
    );
}
