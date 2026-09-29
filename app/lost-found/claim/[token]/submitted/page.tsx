import Link from "next/link";
import { CopyLink } from "@/components/lost-found/copy-link";
import { getHoldForClaim } from "@/app/actions/lost-found/caution";
import { HoldStatement } from "@/components/lost-found/caution-notice";
import { formatRupees, holdReleaseSentence } from "@/lib/lost-found/caution-policy";

/**
 * The claim path, shown once.
 *
 * This is the only copy of the claimant's credential the app ever renders, and
 * it is deliberately not sent anywhere: an email is a copy in somebody else's
 * system, held under somebody else's retention policy, readable by anybody who
 * gets into that mailbox.
 *
 * Honest limitation: this page is addressed by the token, so it can be
 * re-visited and re-rendered by anyone who still has the URL. "Shown exactly
 * once" here means the app never re-issues it and never transmits it — not that
 * the page destroys itself. Making it genuinely single-view would mean storing
 * a "seen" flag and refusing the second render, which would also break the
 * claimant's own bookmark. That trade is documented in the handoff notes rather
 * than papered over with a fake countdown.
 */
export const dynamic = "force-dynamic";

export default async function ClaimSubmittedPage({
    params,
}: {
    params: Promise<{ token: string }>;
}) {
    const { token } = await params;
    const claimPath = `/lost-found/claim/${token}`;

    // Best effort, for the same reason the claim page treats it that way: this page
    // is the one copy of the credential the app ever renders, and it must still
    // render if the ledger cannot be reached. Null means no deposit is recorded,
    // which is shown as itself rather than as ₹0.
    const holdResult = await getHoldForClaim(token).catch(() => null);
    const hold = holdResult?.ok ? holdResult.data.hold : null;

    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-2xl mx-auto px-4 py-8">
                <header className="mb-5">
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                        Claim started
                    </h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1">
                        Nothing is closed yet. The person who found the item has to confirm they
                        handed it over, and then you confirm you received it.
                    </p>
                </header>

                <section className="glass-card-static p-4 space-y-3">
                    <div className="rounded border border-[var(--warning)] bg-[var(--warning-bg)] p-3">
                        <p className="text-xs text-[var(--warning)]">
                            Save this link now. It is the only record of your claim, and anyone
                            holding it can confirm receipt.
                        </p>
                    </div>

                    <CopyLink path={claimPath} label="Copy link" />

                    <p className="text-[11px] text-[var(--text-subtle)]">
                        We do not email it and we cannot show it to you again. If you lose it,
                        start a new claim on the listing.
                    </p>

                    <Link href={claimPath} className="btn-primary text-sm inline-block">
                        Continue to your claim
                    </Link>

                    {hold ? (
                        <HoldStatement
                            amountInr={hold.amountInr}
                            tone="warning"
                            sentences={[
                                holdReleaseSentence(hold.amountInr),
                                `It was sized from ${
                                    hold.declaredValueInr !== null
                                        ? `the ${formatRupees(hold.declaredValueInr)} the poster gave`
                                        : "no value being given for the item"
                                }.`,
                            ]}
                        />
                    ) : (
                        <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                            No deposit is recorded against this claim, so nothing is being held. If
                            you expected one, the caution ledger may not be installed on this
                            project yet.
                        </p>
                    )}
                </section>
            </div>
        </div>
    );
}
