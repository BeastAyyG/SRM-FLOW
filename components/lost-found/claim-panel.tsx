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
    handoverDetail,
    handoverHeadline,
} from "@/lib/lost-found/display";
import type { HandoverView } from "@/lib/lost-found/types";
import { StatusBadge } from "./status-badge";

/**
 * The claimant's view of their own handover.
 *
 * This component owns NO decisions. Every question of the form "may this
 * happen?" is answered by lib/lost-found/claim-state.ts, which is pure and
 * unit-tested, and then again by the SQL functions. The component renders what
 * it is told.
 *
 * That split is what makes the two-sided rule checkable: if the rule lived in
 * JSX it could only be verified by clicking, and nobody would.
 */
export function ClaimPanel({
    itemToken,
    claimToken,
    view,
    itemStatus,
}: {
    itemToken: string;
    claimToken: string;
    view: HandoverView;
    /** The item's own status, for the badge. */
    itemStatus: string;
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
                <StatusBadge status={itemStatus as never} />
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
                        onClick={() => act(() => withdrawClaim(itemToken, claimToken))}
                        className="btn-secondary text-xs disabled:opacity-60"
                    >
                        Withdraw claim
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
