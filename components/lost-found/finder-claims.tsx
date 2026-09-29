"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
    finderConfirmsHandover,
    finderRejectsClaim,
} from "@/app/actions/lost-found/confirm";
import type { FinderClaim } from "@/app/actions/lost-found/claim";
import { relativeTime } from "@/lib/lost-found/display";

/**
 * The FINDER's side: the claims other people have opened on their listing.
 *
 * Two rules this component exists to make visible:
 *
 * 1. Confirming the handover is not closing the item. It moves the item to
 *    'handed_over' and then the claimant confirms receipt. The button says what
 *    it does, not what it leads to.
 * 2. Rejecting returns the listing to open. A finder must not be able to take a
 *    listing down by turning down one person.
 *
 * Note what is NOT here: there is no "mark as returned" button, and no way to
 * confirm receipt. That is the bug the source project had — the finder decided
 * everything — and the absence of those buttons is the fix.
 */
export function FinderClaims({
    itemToken,
    claims,
}: {
    itemToken: string;
    claims: FinderClaim[];
}) {
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    async function act(
        key: string,
        fn: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>,
    ) {
        setBusy(key);
        setError(null);

        const result = await fn();
        if (!result.ok) {
            setError(result.error);
            setBusy(null);
            return;
        }

        router.refresh();
        setBusy(null);
    }

    if (claims.length === 0) return null;

    return (
        <section className="space-y-3 rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-4">
            <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    Claims on your listing
                </h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Confirming here says you handed the item over. The item is only returned once
                    they confirm they received it.
                </p>
            </div>

            {error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}

            <ul className="space-y-3">
                {claims.map((claim) => {
                    const settled =
                        claim.status === "rejected" ||
                        claim.status === "disputed" ||
                        claim.status === "approved";

                    return (
                        <li
                            key={claim.claimId}
                            className="space-y-2 rounded border border-[var(--glass-border)] p-3"
                        >
                            <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                                <span className="font-mono uppercase">{claim.status}</span>
                                <span className="font-mono">{relativeTime(claim.createdAt)}</span>
                            </div>

                            <p className="whitespace-pre-wrap text-xs text-[var(--text-secondary)]">
                                {claim.proofAnswer ?? "No description given."}
                            </p>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                                <span>{claim.finderConfirmed ? "You confirmed" : "You have not confirmed"}</span>
                                <span aria-hidden>·</span>
                                <span>
                                    {claim.ownerConfirmed ? "They confirmed receipt" : "They have not confirmed"}
                                </span>
                            </div>

                            {!settled ? (
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        disabled={busy !== null || claim.finderConfirmed}
                                        onClick={() =>
                                            act(claim.claimId, () =>
                                                finderConfirmsHandover(itemToken, claim.claimId),
                                            )
                                        }
                                        className="btn-primary text-xs disabled:opacity-60"
                                    >
                                        {busy === claim.claimId
                                            ? "Working…"
                                            : claim.finderConfirmed
                                              ? "Handover confirmed"
                                              : "I handed it over"}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busy !== null}
                                        onClick={() =>
                                            act(claim.claimId, () =>
                                                finderRejectsClaim(itemToken, claim.claimId),
                                            )
                                        }
                                        className="btn-secondary text-xs disabled:opacity-60"
                                    >
                                        Not theirs
                                    </button>
                                </div>
                            ) : null}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
