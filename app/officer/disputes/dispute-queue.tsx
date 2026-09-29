"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Ban, HandCoins, ExternalLink } from "lucide-react";
import { adjudicateDispute } from "@/app/actions/lost-found/caution";
import { GlassCard } from "@/components/ui/glass-card";
import { HoldBadge } from "@/components/lost-found/hold-badge";
import { composeItemTitle, itemKindLabel } from "@/lib/lost-found/display";
import { formatRupees } from "@/lib/lost-found/caution-policy";
import type { DisputeQueueRow } from "@/lib/lost-found/types";

/**
 * The adjudication rows. One card per disputed claim, evidence above, decision
 * below, and the decision is unreachable without a typed reason.
 *
 * WHY A CARD PER CLAIM RATHER THAN A TABLE. A table row is one line wide, and the
 * evidence for a forfeiture is not one line: a description, a free-text proof
 * answer, the finder's side of things and the amount at stake. Squeezing that into
 * columns produces a queue where the cheapest thing to do is decide without
 * reading, which is the failure this surface exists to prevent. Cards are the shape
 * that puts the evidence and the button in the same screenful.
 *
 * WHY THE TWO BUTTONS ARE NOT "APPROVE" AND "REJECT". They are the two things an
 * officer can actually conclude — that the claim was invented, or that it was an
 * honest mistake — and the difference is entirely about the money, since only one
 * of them forfeits anything. Labelling them approve/reject would suggest the officer
 * is deciding ownership, which is not theirs to decide: the two-sided handover in
 * 0102 is the only path to 'approved', and it is not on this page.
 *
 * WHY THE REASON IS A TEXTAREA AND THE BUTTONS ARE DISABLED UNTIL IT IS FILLED. The
 * requirement is that the officer types a reason rather than clicking "reject". The
 * database enforces non-blank (0123 raises `adjudication_needs_reason`, and 0121's
 * CHECK refuses a forfeit row without one); MIN_ADJUDICATION_REASON_CHARACTERS here
 * is a stricter UX rule about writing something legible, and it is deliberately NOT
 * the same number as the invariant, so nobody mistakes "long enough" for
 * "authorised". The hint under the field says what the sentence is going to be used
 * for, because it is the claimant's reason to appeal and the audit trail's only
 * explanation.
 */

/**
 * A single character of a reason is enough for the ledger; a sentence is what the
 * claimant deserves. 20 is roughly "this does not match the item", the shortest
 * thing that could be called a reason.
 */
const MIN_ADJUDICATION_REASON_CHARACTERS = 20;

const REASON_MAX_CHARACTERS = 1000;

export function DisputeQueue({ rows }: { rows: DisputeQueueRow[] }) {
    const [pending, startTransition] = useTransition();
    const [busyClaim, setBusyClaim] = useState<string | null>(null);
    const [reasons, setReasons] = useState<Record<string, string>>({});
    const [refused, setRefused] = useState<Record<string, string>>({});
    const [decided, setDecided] = useState<Record<string, string>>({});

    if (rows.length === 0) {
        return (
            <GlassCard hover={false}>
                <p className="text-sm text-[var(--text-primary)]">No disputes are waiting</p>
                <p className="mt-1 max-w-prose text-xs leading-relaxed text-[var(--text-muted)]">
                    Nothing here has a deposit in limbo. A claim appears on this page the moment
                    either side disputes it — the claimant from their claim link, the finder from
                    their listing — and it stays here until a decision is recorded. An empty queue
                    is a fact about this hour, not a sign the page is switched off.
                </p>
            </GlassCard>
        );
    }

    function decide(row: DisputeQueueRow, outcome: "false_claim" | "good_faith") {
        const reason = (reasons[row.claimId] ?? "").trim();
        const problem = reasonProblem(reason);

        // Inline validation first, and the message is attached to the field rather
        // than shown as a toast: an officer who is told "write a reason" by a popup
        // two seconds after they clicked will not connect the two.
        if (problem) {
            setRefused((previous) => ({ ...previous, [row.claimId]: problem }));
            return;
        }

        setRefused((previous) => ({ ...previous, [row.claimId]: "" }));
        setBusyClaim(row.claimId);

        startTransition(async () => {
            const result = await adjudicateDispute({
                claimId: row.claimId,
                outcome,
                reason,
            });

            setBusyClaim(null);

            if (!result.ok) {
                setRefused((previous) => ({ ...previous, [row.claimId]: result.error }));
                return;
            }

            setDecided((previous) => ({
                ...previous,
                [row.claimId]:
                    result.data.moneyMoved === "forfeited"
                        ? `Recorded. ${formatRupees(row.holdAmountInr ?? 0)} of the claimant's campus credit is forfeited, with your reason against it.`
                        : `Recorded. ${formatRupees(row.holdAmountInr ?? 0)} of the claimant's campus credit has been returned to them.`,
            }));

            // The row leaves the queue when the page re-renders from the server;
            // until then the decision is stated here so it cannot be made twice.
        });
    }

    return (
        <ul className="space-y-4">
            {rows.map((row) => {
                const reason = reasons[row.claimId] ?? "";
                const problem = reasonProblem(reason);
                const isBusy = busyClaim === row.claimId || pending;
                const already = decided[row.claimId];
                const atStake = row.holdAmountInr;

                return (
                    <li key={row.claimId}>
                        <GlassCard hover={false} className="space-y-3">
                            {/* ------------------------------------------------ the item */}
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                                        {itemKindLabel(row.itemKind)} ·{" "}
                                        {composeItemTitle({
                                            item_type: row.itemType,
                                            color: row.itemColor,
                                            brand: row.itemBrand,
                                            title: row.itemTitle,
                                        })}
                                    </h2>
                                    <p className="mt-0.5 text-[11px] text-[var(--text-subtle)]">
                                        Claim filed {row.claimCreatedAt.slice(0, 10)}
                                        {row.claimantName ? ` by ${row.claimantName}` : ""}
                                        {row.finderName ? ` · found by ${row.finderName}` : ""}
                                    </p>
                                </div>

                                <div className="flex shrink-0 flex-col items-end gap-1">
                                    {atStake !== null ? (
                                        <HoldBadge amountInr={atStake} state={row.holdState ?? "held"} />
                                    ) : (
                                        <span className="rounded-full border border-dashed border-[var(--glass-border)] px-2 py-0.5 text-[11px] text-[var(--text-subtle)]">
                                            no deposit recorded
                                        </span>
                                    )}
                                    <Link
                                        href={`/lost-found/${row.itemToken}`}
                                        aria-label={`Open the listing this claim is about in a new view`}
                                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] underline-offset-4 transition-[transform,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:text-[var(--text-primary)] hover:underline active:scale-[0.98]"
                                    >
                                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                        The listing
                                    </Link>
                                </div>
                            </div>

                            {/* ------------------------------------------- the evidence */}
                            <dl className="grid gap-2 text-xs sm:grid-cols-2">
                                <Evidence label="What it is">
                                    <span className="line-clamp-3 whitespace-pre-wrap text-[var(--text-secondary)]">
                                        {row.itemDescription || "No description was given."}
                                    </span>
                                </Evidence>

                                <Evidence label="The claimant's proof">
                                    {row.proofAnswer ? (
                                        <blockquote className="whitespace-pre-wrap text-[var(--text-secondary)]">
                                            {row.proofAnswer}
                                        </blockquote>
                                    ) : (
                                        <span className="text-[var(--text-subtle)]">
                                            They gave no proof. That is allowed — it is the start of
                                            a conversation, not a password — but it is thin evidence
                                            for taking anybody’s credit.
                                        </span>
                                    )}
                                </Evidence>

                                <Evidence label="Declared value">
                                    {row.declaredValueInr !== null ? (
                                        <>
                                            {formatRupees(row.declaredValueInr)}
                                            <span className="text-[var(--text-subtle)]">
                                                {" "}
                                                — what the poster said it is worth. Not a valuation,
                                                and nothing pays anyone here.
                                            </span>
                                        </>
                                    ) : (
                                        <span className="text-[var(--text-subtle)]">
                                            Nobody valued it, so the hold was sized from the
                                            policy’s unknown default.
                                        </span>
                                    )}
                                </Evidence>

                                <Evidence label="The finder's side">
                                    {row.finderConfirmed ? (
                                        <span className="text-[var(--warning)]">
                                            They have confirmed they handed the item over
                                            {row.ownerConfirmed
                                                ? ", and the claimant says they received it."
                                                : ", but the claimant has not confirmed receipt."}{" "}
                                            An object already gone is a different decision from one
                                            still in the finder’s hands.
                                        </span>
                                    ) : (
                                        <>
                                            They have not confirmed a handover
                                            {row.ownerConfirmed
                                                ? ", though the claimant says they received it."
                                                : "."}{" "}
                                            The item is still with the finder.
                                        </>
                                    )}
                                </Evidence>
                            </dl>

                            {/* ------------------------------- the claimant's standing */}
                            {row.claimantForfeits > 0 ? (
                                <p className="flex items-start gap-1.5 rounded-[var(--radius-md)] border border-[var(--warning)]/40 bg-[var(--warning-bg)] p-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                                    <AlertTriangle
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]"
                                        aria-hidden="true"
                                    />
                                    <span>
                                        This claimant has already forfeited{" "}
                                        {row.claimantForfeits} {row.claimantForfeits === 1 ? "claim" : "claims"}{" "}
                                        totalling {formatRupees(row.claimantForfeitTotalInr)}. A
                                        second false claim is a different decision from a first one.
                                    </span>
                                </p>
                            ) : null}

                            {atStake === null ? (
                                <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                                    This claim predates the caution ledger, so deciding it moves no
                                    credit. The claim itself is still settled either way.
                                </p>
                            ) : null}

                            {/* ------------------------------------------------ decision */}
                            {already ? (
                                <p
                                    role="status"
                                    className="rounded-[var(--radius-md)] border border-[var(--success)]/40 bg-[var(--success-bg)] p-2 text-xs leading-relaxed text-[var(--text-secondary)]"
                                >
                                    {already}
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    <label className="block space-y-1">
                                        <span className="text-xs text-[var(--text-secondary)]">
                                            Why — in your own words, for the claimant to read
                                        </span>
                                        <textarea
                                            value={reason}
                                            onChange={(event) =>
                                                setReasons((previous) => ({
                                                    ...previous,
                                                    [row.claimId]: event.target.value,
                                                }))
                                            }
                                            rows={2}
                                            maxLength={REASON_MAX_CHARACTERS}
                                            disabled={isBusy}
                                            aria-describedby={`reason-help-${row.claimId}`}
                                            aria-invalid={
                                                reason.length > 0 && problem ? true : undefined
                                            }
                                            placeholder="The proof describes a different bag than the one listed, and the finder says it was handed to nobody."
                                            className="input w-full"
                                        />
                                        <span
                                            id={`reason-help-${row.claimId}`}
                                            className={`block text-[11px] leading-relaxed ${
                                                reason.length > 0 && problem
                                                    ? "text-[var(--error)]"
                                                    : "text-[var(--text-subtle)]"
                                            }`}
                                        >
                                            {reason.length > 0 && problem
                                                ? problem
                                                : "Written to the ledger and quoted back to the claimant on their credit page. Required — the buttons stay off until it is filled."}
                                        </span>
                                    </label>

                                    {refused[row.claimId] ? (
                                        <p role="alert" className="text-xs leading-relaxed text-[var(--error)]">
                                            {refused[row.claimId]}
                                        </p>
                                    ) : null}

                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => decide(row, "good_faith")}
                                            disabled={isBusy}
                                            className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--success)] active:scale-[0.98] disabled:opacity-50"
                                        >
                                            <HandCoins className="h-3.5 w-3.5" aria-hidden="true" />
                                            Honest mistake — refund
                                            <span className="sr-only">
                                                {` this claim and return ${formatRupees(atStake ?? 0)} to the claimant`}
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => decide(row, "false_claim")}
                                            disabled={isBusy}
                                            className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--error)] active:scale-[0.98] disabled:opacity-50"
                                        >
                                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                            Not theirs — forfeit{" "}
                                            {atStake !== null ? formatRupees(atStake) : "nothing"}
                                            <span className="sr-only">
                                                {`. Takes ${formatRupees(atStake ?? 0)} of campus credit from the claimant permanently, with your reason recorded against it.`}
                                            </span>
                                        </button>
                                    </div>

                                    <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                                        Neither button approves the claim or hands anything over. The
                                        finder confirming a handover and the claimant confirming
                                        receipt are the only way an item is marked returned, and an
                                        officer cannot supply either of them.
                                    </p>
                                </div>
                            )}
                        </GlassCard>
                    </li>
                );
            })}
        </ul>
    );
}

/** What is wrong with the reason so far, or null when it is usable. */
function reasonProblem(reason: string): string | null {
    if (reason.trim().length === 0) {
        return "Write the reason before deciding — a decision that takes somebody's credit has to say why.";
    }
    if (reason.trim().length < MIN_ADJUDICATION_REASON_CHARACTERS) {
        return `A little more, please: ${MIN_ADJUDICATION_REASON_CHARACTERS} characters or so, the sentence the claimant will read.`;
    }
    return null;
}

function Evidence({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-deep)] p-2">
            <dt className="text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-subtle)]">
                {label}
            </dt>
            <dd className="mt-1 leading-relaxed text-[var(--text-secondary)]">{children}</dd>
        </div>
    );
}

export default DisputeQueue;
