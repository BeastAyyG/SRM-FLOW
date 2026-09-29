"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
    disputeClaim,
    ownerConfirmsReceipt,
    withdrawClaim,
} from "@/app/actions/lost-found/confirm";
import {
    canDispute,
    canWithdraw,
    primaryAction,
    waitingOn,
} from "@/lib/lost-found/claim-state";
import {
    HANDOVER_STEPS,
    holdStateDetail,
    handoverDetail,
    handoverHeadline,
} from "@/lib/lost-found/display";
import {
    formatRupees,
    holdForfeitSentence,
    holdRefundSentence,
    holdReleaseSentence,
} from "@/lib/lost-found/caution-policy";
import type { CautionHold, HandoverView } from "@/lib/lost-found/types";
import { HoldBadge } from "./hold-badge";
import { HoldStatement } from "./caution-notice";
import { StatusBadge } from "./status-badge";

/**
 * The claimant's view of their own handover.
 *
 * This component owns NO decisions. Every question of the form "may this
 * happen?" is answered by lib/lost-found/claim-state.ts and
 * lib/lost-found/caution-state.ts, which are pure and unit-tested, and then again
 * by the SQL functions. The component renders what it is told.
 *
 * That split is what makes the two-sided rule checkable: if the rule lived in
 * JSX it could only be verified by clicking, and nobody would.
 *
 * THE HOLD IS SHOWN AGAIN HERE, AT THE CONFIRM STEP, NOT ONLY AT THE FORM. The
 * button on this page is the one that actually releases the credit, so this is the
 * last place a claimant can be told in plain numbers what confirming means: ₹X
 * comes back, and a claim an officer decides was invented loses it. Repeating the
 * figure where the action happens is the difference between a warning and a
 * receipt.
 *
 * WITHDRAWNING HAS TO VISIBLY REFUND. Not a toast that says "withdrawn": the
 * sentence names the amount and says it came back, drawn from the hold row the
 * database wrote rather than from a number this component guessed. That is the
 * agency half of the requirement — one obvious action, and its consequence
 * legible in the same breath.
 */
export function ClaimPanel({
    itemToken,
    claimToken,
    view,
    itemStatus,
    hold = null,
}: {
    itemToken: string;
    claimToken: string;
    view: HandoverView;
    /** The item's own status, for the badge. */
    itemStatus: string;
    /**
     * The deposit on this claim, from `caution_hold_for_claim()`. Null means there
     * is no ledger row for it — which is the truth for a claim filed before
     * 0120-0123 were applied, and is rendered as "no deposit recorded" rather than
     * as ₹0.
     */
    hold?: CautionHold | null;
}) {
    const router = useRouter();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const outstanding = waitingOn(view);

    async function act(fn: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) {
        setBusy(true);
        setError(null);
        setNotice(null);

        const result = await fn();

        if (!result.ok) {
            setError(result.error);
            setBusy(false);
            return;
        }

        // The server component re-reads the claim, so the panel re-renders from
        // the database rather than from an optimistic local guess. In a two-sided
        // flow a guess about what the other person did is worse than a spinner.
        router.refresh();
        setBusy(false);
    }

    const primary = primaryAction(view);

    return (
        <section className="space-y-4 rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        {handoverHeadline(view)}
                    </h2>
                    <p className="mt-1 max-w-prose text-xs text-[var(--text-muted)]">
                        {handoverDetail(view)}
                    </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <StatusBadge status={itemStatus as never} />
                    {hold ? <HoldBadge amountInr={hold.amountInr} state={hold.state} /> : null}
                </div>
            </div>

            {/* The state machine, drawn. Three steps, and the last one cannot be
                reached without the one before it. */}
            <ol className="space-y-1.5" aria-label="Handover progress">
                {HANDOVER_STEPS.map((step, index) => {
                    const done =
                        step.key === "claim" ||
                        (step.key === "finder" && view.finderConfirmed) ||
                        (step.key === "owner" && view.ownerConfirmed);
                    const isNext =
                        (step.key === "finder" && outstanding === "finder") ||
                        (step.key === "owner" && outstanding === "owner");

                    return (
                        <li key={step.key} className="flex items-center gap-2 text-xs">
                            <span
                                aria-hidden
                                className={
                                    done
                                        ? "h-2 w-2 rounded-full bg-[var(--success)]"
                                        : isNext
                                          ? "h-2 w-2 rounded-full bg-[var(--warning)]"
                                          : "h-2 w-2 rounded-full bg-[var(--bg-hover)]"
                                }
                            />
                            <span
                                className={
                                    done
                                        ? "text-[var(--text-primary)]"
                                        : isNext
                                          ? "text-[var(--text-secondary)]"
                                          : "text-[var(--text-subtle)]"
                                }
                            >
                                {step.label}
                                {index === 2 ? " — both are needed" : ""}
                            </span>
                        </li>
                    );
                })}
            </ol>

            {/* THE DEPOSIT, restated where the action is. */}
            {hold ? (
                <HoldStatement
                    amountInr={hold.amountInr}
                    tone={
                        hold.state === "held"
                            ? "warning"
                            : hold.state === "forfeited"
                              ? "neutral"
                              : "success"
                    }
                    sentences={panelSentences(hold)}
                />
            ) : (
                <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                    No deposit is recorded on this claim, so nothing is held and nothing can be
                    forfeited. That is the shape of a claim filed before the caution ledger existed.
                </p>
            )}

            {error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}
            {notice ? <p className="text-xs text-[var(--success)]">{notice}</p> : null}

            <div className="flex flex-wrap items-center gap-2">
                {primary === "confirm_receipt" ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                            act(async () => {
                                const result = await ownerConfirmsReceipt(itemToken, claimToken);
                                if (result.ok) {
                                    setNotice(
                                        result.data.justCompleted
                                            ? "Done — this item is marked returned."
                                            : "Noted. It is returned once they confirm the handover too.",
                                    );
                                }
                                return result;
                            })
                        }
                        className="btn-primary disabled:opacity-60"
                    >
                        {busy ? "Working…" : "I have received it"}
                    </button>
                ) : null}

                {canWithdraw(view) ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                            act(async () => {
                                const result = await withdrawClaim(itemToken, claimToken);
                                if (result.ok && hold) {
                                    // The refund, in numbers, in the same breath as
                                    // the withdrawal. `hold` is the row the database
                                    // wrote, so this is the amount that was held —
                                    // not this component's guess at one.
                                    setNotice(holdRefundSentence(hold.amountInr));
                                }
                                return result;
                            })
                        }
                        className="btn-secondary text-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-60"
                    >
                        Withdraw claim
                        {hold?.state === "held" ? (
                            <>
                                <span aria-hidden="true"> </span>
                                {/* Named for a reader who is deciding whether this is
                                    the obvious action: it says what the button does
                                    to the money before they press it. */}
                                <span className="sr-only">
                                    {` and return ${formatRupees(hold.amountInr)} of campus credit`}
                                </span>
                            </>
                        ) : null}
                    </button>
                ) : null}

                {canDispute(view) ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(() => disputeClaim(itemToken, claimToken))}
                        className="btn-ghost text-xs disabled:opacity-60"
                    >
                        Dispute
                    </button>
                ) : null}

                {!primary && !canWithdraw(view) && !canDispute(view) ? (
                    <p className="text-xs text-[var(--text-subtle)]">
                        Nothing further to do here.
                    </p>
                ) : null}
            </div>
        </section>
    );
}

/**
 * The sentences this panel shows about the deposit, chosen by the hold's state.
 *
 * They come from caution-policy.ts and nowhere else, so the wording a claimant
 * reads at the confirm step is literally the wording the tests assert on — which
 * is the only way to know the sentence still names the amount, still names the
 * forfeiture, and still says it is credit rather than cash.
 *
 * Note which state gets which tense: 'held' is the future ("comes back when…"),
 * because the money has not finished moving; the settled states are the past,
 * because they have. A money screen in the wrong tense is how somebody thinks a
 * forfeit is still recoverable.
 */
function panelSentences(hold: CautionHold): string[] {
    switch (hold.state) {
        case "held":
            return [holdReleaseSentence(hold.amountInr)];
        case "released":
        case "refunded":
            return [holdStateDetail(hold.state)];
        case "forfeited":
            // The officer's own words, verbatim, quoted back — see
            // holdForfeitSentence for why paraphrasing them would be the problem.
            return [
                holdForfeitSentence(hold.amountInr, hold.reason),
                hold.decidedBy ? `Decided by ${hold.decidedBy}.` : "Decided by an officer.",
            ];
    }
}
