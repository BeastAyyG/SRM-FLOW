import Link from "next/link";
import { notFound } from "next/navigation";
import { getClaimProgress } from "@/app/actions/lost-found/confirm";
import { ClaimPanel } from "@/components/lost-found/claim-panel";
import type { ClaimStatus } from "@/lib/lost-found/types";

/**
 * The claimant's own view of their claim.
 *
 * Reached with one credential — the claim token in the URL. That is the whole
 * reason the person who lost something does not need an account: they were
 * handed a link, and the link is the capability.
 *
 * force-dynamic because this is a credential-bearing URL. A cached copy of
 * someone's claim page is a copy of their capability sitting in a cache.
 */
export const dynamic = "force-dynamic";

export default async function ClaimPage({
    params,
}: {
    params: Promise<{ token: string }>;
}) {
    const { token } = await params;

    const result = await getClaimProgress(token);
    if (!result.ok) {
        notFound();
    }

    const progress = result.data;

    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-2xl mx-auto px-4 py-8">
                <Link
                    href={`/lost-found/${progress.itemToken}`}
                    className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                    ← Back to the listing
                </Link>

                <header className="mt-3 mb-5">
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                        Your claim
                    </h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1">
                        Keep this link. It is the only way to see or finish this claim, and it is
                        not sent to you anywhere else.
                    </p>
                </header>

                <ClaimPanel
                    itemToken={progress.itemToken}
                    claimToken={token}
                    itemStatus={progress.itemStatus}
                    view={{
                        claimStatus: progress.status as ClaimStatus,
                        finderConfirmed: progress.finderConfirmed,
                        ownerConfirmed: progress.ownerConfirmed,
                    }}
                />
            </div>
        </div>
    );
}
