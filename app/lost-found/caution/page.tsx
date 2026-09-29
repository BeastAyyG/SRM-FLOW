import Link from "next/link";
import { ArrowLeft, Coins, TrendingDown, TrendingUp } from "lucide-react";
import {
    getMyCautionHolds,
    getMyCautionStatement,
    getMyCautionSummary,
} from "@/app/actions/lost-found/caution";
import { GlassCard } from "@/components/ui/glass-card";
import { HoldBadge } from "@/components/lost-found/hold-badge";
import { EmptyState } from "@/components/lost-found/empty-state";
import {
    CAMPUS_CREDIT_DISCLAIMER,
    claimCapSentence,
    formatRupees,
    holdForfeitSentence,
} from "@/lib/lost-found/caution-policy";
import {
    holdStateDetail,
    holdItemTitle,
    relativeTime,
} from "@/lib/lost-found/display";
import type { CautionHold, CautionLedgerEntry, CautionSummary } from "@/lib/lost-found/types";

export const dynamic = "force-dynamic";

export const metadata = { title: "Your campus credit" };

/**
 * The claimant's own ledger.
 *
 * WHY THIS PAGE IS THE FEATURE. The brief puts it plainly: the claimant's balance,
 * their holds, what each one is for, and why anything was forfeited is "the
 * difference between a rule and a punishment someone discovers after the fact". A
 * hold nobody can look up is a fee nobody agreed to. So every number on this page
 * is the database's, and every settled amount carries the sentence that explains it
 * — the officer's own words verbatim, not a paraphrase, because paraphrasing is how
 * accountability gets laundered out of a decision.
 *
 * THE BALANCE IS SUMMED, NOT READ. `balance_inr` comes out of
 * `caution_my_statement()`'s window sum and `caution_my_summary()`'s `sum()` over
 * caution_ledger (0123) — there is no balance column anywhere in 0120-0123 to be
 * wrong, and nothing on this page is a number the application added up in its head.
 * The statement table carries a running balance per row so a reader can check the
 * arithmetic themselves, which is the only real answer to "why is this what it is".
 *
 * NEGATIVE IS NOT AN ERROR HERE. A forfeited hold is a debit that never got
 * offset, so the figure can and does go below zero. It is shown in the error colour
 * with the word "owed", because the alternative — clamping it at ₹0 — would hide the
 * only consequence a false claim has, and a reader would find out about it from an
 * officer instead.
 *
 * SESSION-ADDRESSED, NOT TOKEN-ADDRESSED. The claim page at
 * /lost-found/claim/<token> shows one claim to whoever holds the link, signed in or
 * not; this one answers "what is MY position", which needs a principal. Signed out,
 * it says so and points at the login rather than rendering a ₹0 that is not a fact
 * about anybody.
 *
 * NO MOTION LIBRARY, NO NEW DEPENDENCIES: tokens, one pointer-down transition on
 * the links that need it, and the reduced-motion and reduced-transparency fallbacks
 * already in app/globals.css.
 */
export default async function CautionWalletPage() {
    // One round of reads, each degrading independently: a wallet that can show the
    // holds but not the statement is worth rendering; one that throws is not.
    const [summaryResult, holdsResult, statementResult] = await Promise.all([
        getMyCautionSummary().catch(() => null),
        getMyCautionHolds().catch(() => null),
        getMyCautionStatement().catch(() => null),
    ]);

    const signedOut =
        summaryResult === null ||
        (!summaryResult.ok && summaryResult.error.startsWith("Sign in"));

    const summary: CautionSummary | null = summaryResult?.ok ? summaryResult.data : null;
    const holds: CautionHold[] = holdsResult?.ok ? holdsResult.data : [];
    const statement: CautionLedgerEntry[] = statementResult?.ok ? statementResult.data : [];

    const holdsError = holdsResult && !holdsResult.ok ? holdsResult.error : null;

    return (
        <div className="min-h-screen bg-[var(--bg-deep)]">
            <div className="mx-auto max-w-3xl px-4 py-8">
                {/* Wayfinding, first: how you got here and where else you can go. */}
                <Link
                    href="/lost-found"
                    className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-[transform,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:text-[var(--text-primary)] hover:underline active:scale-[0.98]"
                >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Back to listings
                </Link>

                <header className="mt-3 mb-5">
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                        Your campus credit
                    </h1>
                    <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
                        Every claim you have open, what each one is holding, and why anything was
                        kept. This is the ledger the claims are scored against — the balance is the
                        sum of the entries below, not a figure someone set.
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                        {CAMPUS_CREDIT_DISCLAIMER}
                    </p>
                </header>

                {signedOut ? (
                    <EmptyState
                        title="Sign in to see your credit"
                        hint="This page answers “what is my position”, which needs an account. If you have a claim link instead, that shows your one claim and its deposit without you signing in."
                        action={
                            <Link href="/login" className="btn-primary text-sm">
                                Sign in
                            </Link>
                        }
                    />
                ) : (
                    <div className="space-y-5">
                        <Balance summary={summary} error={summaryResult && !summaryResult.ok ? summaryResult.error : null} />

                        <section aria-labelledby="holds-heading" className="space-y-2">
                            <h2
                                id="holds-heading"
                                className="text-xs uppercase tracking-wide text-[var(--text-subtle)]"
                            >
                                Your holds
                            </h2>

                            {holdsError && !holds.length ? (
                                <p className="text-xs text-[var(--error)]">{holdsError}</p>
                            ) : null}

                            {holds.length === 0 ? (
                                <EmptyState
                                    title="Nothing is being held against you"
                                    hint="A hold appears the moment you claim a listing — it is the deposit that makes a false claim cost something, and it comes back when the handover is confirmed by both sides, or when you withdraw before it happens."
                                    action={
                                        <Link
                                            href="/lost-found"
                                            className="btn-secondary text-sm"
                                        >
                                            Browse listings
                                        </Link>
                                    }
                                />
                            ) : (
                                <ul className="space-y-3">
                                    {holds.map((hold) => (
                                        <li key={hold.holdId}>
                                            <HoldCard hold={hold} />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>

                        <section aria-labelledby="statement-heading" className="space-y-2">
                            <h2
                                id="statement-heading"
                                className="text-xs uppercase tracking-wide text-[var(--text-subtle)]"
                            >
                                The entries behind the balance
                            </h2>

                            {statement.length === 0 ? (
                                <GlassCard hover={false}>
                                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                                        No entries yet. Every movement of credit — a hold taken, a
                                        return, a forfeiture — is appended here and never edited,
                                        which is why the number above can be checked rather than
                                        taken on trust.
                                    </p>
                                </GlassCard>
                            ) : (
                                <GlassCard hover={false} className="p-0 overflow-hidden">
                                    <table className="w-full">
                                        <caption className="sr-only">
                                            Every caution credit movement on your account, oldest
                                            first, with the running balance
                                        </caption>
                                        <thead className="border-b border-[var(--glass-border)] bg-[var(--bg-surface)]">
                                            <tr className="text-left text-xs text-[var(--text-subtle)]">
                                                <th className="p-3 font-medium" scope="col">
                                                    When
                                                </th>
                                                <th className="p-3 font-medium" scope="col">
                                                    Movement
                                                </th>
                                                <th className="p-3 font-medium" scope="col">
                                                    For
                                                </th>
                                                <th
                                                    className="p-3 text-right font-medium"
                                                    scope="col"
                                                >
                                                    Amount
                                                </th>
                                                <th
                                                    className="p-3 text-right font-medium"
                                                    scope="col"
                                                >
                                                    Balance
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {statement.map((entry) => (
                                                <tr
                                                    key={`${entry.enteredAt}-${entry.action}-${entry.itemToken}`}
                                                    className="border-b border-[var(--glass-border)] last:border-0"
                                                >
                                                    <td className="p-3 font-mono text-[11px] text-[var(--text-subtle)]">
                                                        {relativeTime(entry.enteredAt) || "—"}
                                                    </td>
                                                    <td className="p-3 text-xs text-[var(--text-primary)]">
                                                        {movementLabel(entry.action)}
                                                        <span className="mt-0.5 block max-w-sm text-[11px] leading-relaxed text-[var(--text-muted)]">
                                                            {entry.reason}
                                                        </span>
                                                    </td>
                                                    <td className="p-3 text-xs text-[var(--text-muted)]">
                                                        {entry.itemToken ? (
                                                            <Link
                                                                href={`/lost-found/${entry.itemToken}`}
                                                                className="underline-offset-4 transition-[color] duration-200 hover:text-[var(--text-primary)] hover:underline"
                                                            >
                                                                {entry.itemType || "the listing"}
                                                            </Link>
                                                        ) : (
                                                            "—"
                                                        )}
                                                    </td>
                                                    <td
                                                        className={`p-3 text-right font-mono text-xs tabular-nums ${
                                                            entry.amountInr < 0
                                                                ? "text-[var(--error)]"
                                                                : entry.amountInr > 0
                                                                  ? "text-[var(--success)]"
                                                                  : "text-[var(--text-muted)]"
                                                        }`}
                                                    >
                                                        {entry.amountInr === 0
                                                            ? "no change"
                                                            : formatRupees(entry.amountInr)}
                                                    </td>
                                                    <td className="p-3 text-right font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                                                        {entry.runningBalanceInr === null
                                                            ? "—"
                                                            : formatRupees(entry.runningBalanceInr)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </GlassCard>
                            )}
                        </section>

                        <section
                            aria-labelledby="what-this-is-heading"
                            className="border-t border-[var(--glass-border)] pt-4"
                        >
                            <h2
                                id="what-this-is-heading"
                                className="text-xs uppercase tracking-wide text-[var(--text-subtle)]"
                            >
                                What this is, and what it is not
                            </h2>
                            <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                                <li>
                                    A hold is taken from your campus credit when you file a claim. It
                                    is not charged, transferred, or refundable in cash, because
                                    nothing here touches money.
                                </li>
                                <li>
                                    It comes back in full when the finder confirms they handed the
                                    item over and you confirm you received it — both, not either.
                                </li>
                                <li>
                                    It comes back in full if you withdraw before the handover is
                                    confirmed.
                                </li>
                                <li>
                                    It is kept only when an officer decides the claim was not yours,
                                    and that decision is written below with the officer’s name
                                    against it.
                                </li>
                            </ul>
                        </section>
                    </div>
                )}
            </div>
        </div>
    );
}

/** The three numbers that answer "where do I stand". */
function Balance({ summary, error }: { summary: CautionSummary | null; error: string | null }) {
    if (!summary) {
        return (
            <GlassCard hover={false}>
                <p className="text-xs leading-relaxed text-[var(--error)]">
                    {error ?? "Your credit could not be read."} Nothing here has been changed or
                    forfeited — this is the page failing to fetch.
                </p>
            </GlassCard>
        );
    }

    const negative = summary.balanceInr < 0;

    return (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <GlassCard hover={false} className="!p-4">
                <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                    <Coins className="h-3 w-3" aria-hidden="true" />
                    Balance
                </p>
                <p
                    className={`mt-1 text-2xl font-bold leading-none tracking-tight tabular-nums ${
                        negative ? "text-[var(--error)]" : "text-[var(--text-primary)]"
                    }`}
                >
                    {formatRupees(summary.balanceInr)}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {negative
                        ? `Owed back to the ledger after ${formatRupees(-summary.balanceInr)} of forfeits.`
                        : "The sum of your entries."}
                </p>
            </GlassCard>

            <GlassCard hover={false} className="!p-4">
                <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                    <TrendingDown className="h-3 w-3" aria-hidden="true" />
                    Currently held
                </p>
                <p className="mt-1 text-2xl font-bold leading-none tracking-tight tabular-nums text-[var(--text-primary)]">
                    {formatRupees(summary.heldInr)}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    Across {summary.liveClaims} of {summary.liveClaimLimit} open claims.
                </p>
            </GlassCard>

            <GlassCard hover={false} className="!p-4">
                <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                    <TrendingUp className="h-3 w-3" aria-hidden="true" />
                    Forfeited
                </p>
                <p className="mt-1 text-2xl font-bold leading-none tracking-tight tabular-nums text-[var(--text-primary)]">
                    {formatRupees(summary.forfeitedInr)}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    Decided by an officer, each one with a reason.
                </p>
            </GlassCard>

            <div className="flex items-center rounded-[var(--radius-lg)] border border-dashed border-[var(--glass-border)] p-4 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                {summary.liveClaims >= summary.liveClaimLimit
                    ? claimCapSentence(summary.liveClaimLimit)
                    : `You can have ${summary.liveClaimLimit} claims open at a time.`}
            </div>
        </div>
    );
}

/**
 * One hold, and the reason it is where it is.
 *
 * The item is named so the row answers "what is this one for" without opening
 * anything, and the officer's reason is quoted verbatim on a forfeiture. A
 * settled_at is shown as relative time because the question a reader has is "when
 * was this decided, roughly", and an ISO timestamp in a table is how nobody reads
 * it.
 */
function HoldCard({ hold }: { hold: CautionHold }) {
    const title = holdItemTitle(hold, hold.itemToken !== null);

    return (
        <GlassCard hover={false} className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                        {hold.itemToken ? (
                            <Link
                                href={`/lost-found/${hold.itemToken}`}
                                className="underline-offset-4 transition-[color] duration-200 hover:text-[var(--brand-lighter)] hover:underline"
                            >
                                {title}
                            </Link>
                        ) : (
                            title
                        )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-subtle)] tabular-nums">
                        Filed {relativeTime(hold.heldAt) || "earlier"}
                        {hold.declaredValueInr !== null
                            ? ` · declared worth ${formatRupees(hold.declaredValueInr)}`
                            : " · no value was given"}
                    </p>
                </div>
                <HoldBadge amountInr={hold.amountInr} state={hold.state} />
            </div>

            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {holdStateDetail(hold.state)}
            </p>

            {hold.state === "forfeited" ? (
                <p className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-deep)] p-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {holdForfeitSentence(hold.amountInr, hold.reason)}
                </p>
            ) : null}
        </GlassCard>
    );
}

/** ledger action → the word a student reads. */
function movementLabel(action: CautionLedgerEntry["action"]): string {
    switch (action) {
        case "hold":
            return "Held";
        case "release":
            return "Returned";
        case "refund":
            return "Returned";
        case "forfeit":
            return "Forfeited";
    }
}
