import Link from "next/link";
import { ArrowLeft, Scale } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { getDisputeQueue } from "@/app/actions/lost-found/caution";
import { formatRupees } from "@/lib/lost-found/caution-policy";
import DisputeQueue from "./dispute-queue";
import type { DisputeQueueRow } from "@/lib/lost-found/types";

export const dynamic = "force-dynamic";

export const metadata = { title: "Disputes — caution decisions" };

/**
 * The dispute queue, where forfeits are decided.
 *
 * THIS IS THE ARBITRATION SURFACE, and it is separate from /officer/queue on
 * purpose: the complaint queue orders work by what it costs the campus, and this
 * one orders it by what it costs a person. A row here is not a task, it is
 * somebody's credit sitting in limbo while two people disagree about an object,
 * and the decision at the end of it takes the credit from one of them.
 *
 * THE EVIDENCE IS ON THE ROW, NOT THREE CLICKS AWAY. Item, description, the
 * claimant's `proof_answer`, what the listing said it was worth, how much is
 * actually at stake, whether the object has physically gone to the claimant
 * already, who filed it and whether they have forfeited before — 0123's
 * `caution_dispute_queue()` returns all of it in one join for exactly this reason.
 * A decision that forfeits someone's credit made from one field of a table is not
 * a decision, it is a click.
 *
 * THE REASON IS NOT OPTIONAL, AND IT IS NOT A DROPDOWN. An officer has to type it.
 * It is written verbatim into the hold row and quoted back to the claimant on their
 * own credit page, which is the only reason the sentence has to be worth reading.
 * The database refuses a blank one (0123's `adjudication_needs_reason`), the ledger
 * refuses a forfeit without one (0121's CHECK), and this form refuses to enable the
 * buttons without one — three layers, because the surface that is easiest to change
 * is the one that gets bypassed in a refactor.
 *
 * WHAT AN OFFICER CANNOT DO HERE: approve a claim. The two doors to 'approved' are
 * the finder's confirmation of handover and the claimant's confirmation of receipt
 * (0102), and neither is on this page. Adjudicating a dispute settles the money and
 * closes the claim; it does not hand anything over, and it does not hold a claimant's
 * credential — see 0102's refusal to return `claim_token` from `lf_finder_claims()`.
 *
 * DEMO VERSUS LIVE. Demo mode cannot reach a database, so this renders the honest
 * empty state with the banner rather than a seeded queue: a fabricated forfeiture
 * decision, shown next to real policy numbers, is precisely how a demo comes to be
 * believed. Live degrades to a reason, not a crash — the same treatment
 * app/officer/queue gives its table.
 */
export default async function OfficerDisputesPage() {
    let rows: DisputeQueueRow[] = [];
    let blocked: string | null = null;

    if (DEMO_MODE) {
        blocked =
            "Demo mode has no database behind it, so there is nothing to adjudicate. Apply supabase/migrations/0120-0123 to a real project and the queue fills with the claims that are actually waiting.";
    } else {
        const result = await getDisputeQueue().catch((error: unknown) => {
            console.error("[caution] dispute queue read failed:", error);
            return null;
        });

        if (result === null) {
            blocked = "The dispute queue could not be read. No claim has been decided.";
        } else if (!result.ok) {
            blocked = result.error;
        } else {
            rows = result.data;
        }
    }

    const atStake = rows.reduce((total, row) => total + (row.holdAmountInr ?? 0), 0);

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <Link
                        href="/officer/queue"
                        className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-[transform,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:text-[var(--text-primary)] hover:underline active:scale-[0.98]"
                    >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        Complaint queue
                    </Link>
                    <h1 className="mt-2 flex items-center gap-2 text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                        <Scale className="h-5 w-5 text-[var(--warning)]" aria-hidden="true" />
                        Disputes
                    </h1>
                    <p className="mt-1 max-w-prose text-sm leading-relaxed text-[var(--text-muted)]">
                        Claims two people disagree about, with the deposit still held against them.
                        Deciding one takes credit from somebody, so decide it with the evidence on
                        this screen and a reason in your own words.
                    </p>
                </div>

                <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                    {DEMO_MODE ? (
                        <span
                            role="status"
                            className="rounded-full border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
                        >
                            {DEMO_BANNER}
                        </span>
                    ) : null}
                    <span className="font-mono text-[11px] text-[var(--text-subtle)] tabular-nums">
                        {rows.length} waiting · {formatRupees(atStake)} of credit at stake
                    </span>
                </div>
            </div>

            {blocked ? (
                <GlassCard hover={false}>
                    <p className="text-sm text-[var(--text-primary)]">
                        Nothing here has been closed, forfeited or cancelled
                    </p>
                    <p className="mt-1 max-w-prose text-xs leading-relaxed text-[var(--text-muted)]">
                        {blocked} This is the page failing to read, not an empty queue — disputed
                        claims stay where they are until an officer decides one.
                    </p>
                </GlassCard>
            ) : (
                <DisputeQueue rows={rows} />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--glass-border)] pt-4 text-xs">
                <Link
                    href="/lost-found/caution"
                    className="text-[var(--text-muted)] underline-offset-4 transition-[color] duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    What a claimant sees about their own credit
                </Link>
                <Link
                    href="/"
                    className="text-[var(--text-subtle)] underline-offset-4 transition-[color] duration-200 hover:text-[var(--text-muted)] hover:underline"
                >
                    Leave the officer view
                </Link>
            </div>
        </div>
    );
}
