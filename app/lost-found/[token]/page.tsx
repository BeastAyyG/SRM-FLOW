import Link from "next/link";
import { notFound } from "next/navigation";
import { getItemImagePaths, publicImageUrls } from "@/lib/lost-found/db";
import { findMatchesForItem, getItemByToken } from "@/app/actions/lost-found/search";
import { IMAGE_TIER_THRESHOLD } from "@/lib/lost-found/match";
import { getFinderClaims, type FinderClaim } from "@/app/actions/lost-found/claim";
import { ClaimForm } from "@/components/lost-found/claim-form";
import { FinderClaims } from "@/components/lost-found/finder-claims";
import { FlagButton } from "@/components/lost-found/flag-button";
import { MatchList } from "@/components/lost-found/match-list";
import { StatusBadge } from "@/components/lost-found/status-badge";
import { itemKindLabel, relativeTime } from "@/lib/lost-found/display";
import type { ScoredMatch } from "@/lib/lost-found/types";

/**
 * One listing, addressed by its public token.
 *
 * Token-addressed rather than by id: a sequential id makes every listing URL
 * walkable, and a lost-property board is exactly the place where someone would
 * walk it. The token is 128 bits from gen_random_bytes.
 *
 * Two things on this page are deliberately independent of each other:
 *
 *   * the candidate list — produced by a model, presented as a suggestion;
 *   * the claim form    — taken by a human, and the only thing that moves the
 *                         item.
 *
 * They are separated in the layout too, because a ranked list followed
 * immediately by a button reads as "the system decided this is yours".
 */
export default async function LostFoundItemPage({
    params,
}: {
    params: Promise<{ token: string }>;
}) {
    const { token } = await params;

    const itemResult = await getItemByToken(token);
    if (!itemResult.ok) {
        // One 404 for "never existed" and "hidden after three flags". Telling
        // those apart would confirm that a flagged listing exists.
        notFound();
    }

    const item = itemResult.data;
    const imageUrls = publicImageUrls((await getItemImagePaths([item.id])).get(item.id) ?? []);

    // Matching is best-effort. Gemini is key-gated and rate-limited, and a
    // failed vision call must cost the reader the candidate list, never the
    // listing itself — so this failure is swallowed rather than propagated.
    const matches: ScoredMatch[] = await findMatchesForItem(token)
        .then((result) => (result.ok ? result.data : []))
        .catch(() => []);

    // Non-owners get an empty list, and that is the same empty list an owner
    // with no claims gets. There is no way to tell the two apart from here,
    // which is the point: `owner_id` is not a column of the public view.
    const claims: FinderClaim[] = await getFinderClaims(token)
        .then((result) => (result.ok ? result.data : []))
        .catch(() => []);

    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-3xl mx-auto px-4 py-8">
                <Link
                    href="/lost-found"
                    className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                    ← Back to listings
                </Link>

                <header className="mt-3 mb-5 flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                            {item.title?.trim() || `${itemKindLabel(item.kind)} item`}
                        </h1>
                        <p className="mt-1 text-xs text-[var(--text-subtle)] font-mono">
                            {itemKindLabel(item.kind)} · {relativeTime(item.created_at)}
                            {item.location ? ` · ${item.location}` : ""}
                        </p>
                    </div>
                    <StatusBadge status={item.status} />
                </header>

                {imageUrls.length > 0 ? (
                    <div className="mb-5 grid gap-2 sm:grid-cols-3">
                        {imageUrls.map((url, index) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                key={url}
                                src={url}
                                alt={`${itemKindLabel(item.kind)} item, photo ${index + 1}`}
                                className="aspect-[4/3] w-full rounded-lg border border-[var(--glass-border)] object-cover"
                            />
                        ))}
                    </div>
                ) : null}

                <section className="glass-card-static p-4 mb-5">
                    <h2 className="text-xs uppercase tracking-wide text-[var(--text-subtle)] mb-2">
                        Description
                    </h2>
                    <p className="whitespace-pre-wrap text-sm text-[var(--text-primary)]">
                        {item.description}
                    </p>

                    <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                        <Detail label="Type" value={item.item_type} />
                        <Detail label="Colour" value={item.color} />
                        <Detail label="Brand" value={item.brand} />
                        <Detail label="Location" value={item.location} />
                    </dl>

                    {item.ai_description ? (
                        <p className="mt-4 rounded border border-[var(--glass-border)] bg-[var(--bg-surface)] p-2 text-[11px] text-[var(--text-muted)]">
                            <span className="text-[var(--text-subtle)]">From the photo: </span>
                            {item.ai_description}
                        </p>
                    ) : null}
                </section>

                <MatchList
                    matches={matches}
                    imageThreshold={IMAGE_TIER_THRESHOLD}
                    anchorToken={token}
                />

                {claims.length > 0 ? (
                    <div className="mt-5">
                        <FinderClaims itemToken={token} claims={claims} />
                    </div>
                ) : null}

                <div className="mt-5">
                    {item.status === "open" ? (
                        <ClaimForm itemToken={token} />
                    ) : (
                        <p className="rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-4 text-xs text-[var(--text-muted)]">
                            This listing is not open to new claims right now. If you have a claim
                            link, your claim — and the campus credit being held against it — is on{" "}
                            <Link
                                href="/lost-found/caution"
                                className="text-[var(--text-secondary)] underline underline-offset-4 hover:text-[var(--text-primary)]"
                            >
                                your campus credit page
                            </Link>
                            .
                        </p>
                    )}
                </div>

                <div className="mt-4">
                    <FlagButton itemToken={token} />
                </div>
            </div>
        </div>
    );
}

function Detail({ label, value }: { label: string; value: string | null }) {
    return (
        <div>
            <dt className="text-[var(--text-subtle)]">{label}</dt>
            <dd className="text-[var(--text-secondary)]">{value || "Not given"}</dd>
        </div>
    );
}
