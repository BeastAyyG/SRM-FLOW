import Link from "next/link";
import { cn } from "@/lib/utils";
import { composeItemTitle, confidenceLabel, relativeTime, scoreReason } from "@/lib/lost-found/display";
import type { PublicItem, ScoredMatch } from "@/lib/lost-found/types";
import { StatusBadge } from "./status-badge";

/**
 * Ranked candidates for one listing.
 *
 * THE WORDING HERE IS A REQUIREMENT, NOT A STYLE CHOICE.
 *
 * A confidence score is the output of a text-and-vision similarity cascade. It
 * is a suggestion for a human to look at, and it is not evidence. Calling one
 * of these a "match", or describing it as "verified", would be the UI making a
 * factual claim on the model's behalf — and it is the same bug shape as the
 * rest of this repo: whoever asserts a thing happened is the only one who gets
 * to assert it. Here, the only thing that can turn a candidate into a returned
 * item is the two-sided claim, and a human takes each half of it.
 *
 * So: every string below is phrased as likelihood or as an invitation to look.
 * The one place the word "match" appears is scoreReason()'s per-tier
 * description ("the details match"), which reports that two recorded fields
 * agree — a fact about the data, not a conclusion about the object.
 */
export function MatchList({
    matches,
    imageThreshold,
    anchorToken,
}: {
    matches: ScoredMatch[];
    /** TIER_THRESHOLDS.image; passed in so the wording and the cascade cannot drift. */
    imageThreshold: number;
    /** The listing being viewed, so the OTHER side of each pair can be shown. */
    anchorToken: string;
}) {
    if (matches.length === 0) return null;

    return (
        <section className="space-y-3" aria-label="Listings worth comparing">
            <header className="space-y-1">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    Other listings to compare
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                    Ranked by an automated comparison of the photos and descriptions. These are
                    suggestions for you to look at — nothing here has been confirmed by anyone.
                </p>
            </header>

            <ul className="space-y-2">
                {matches.map((candidate) => (
                    <MatchRow
                        key={`${candidate.lost.public_token}-${candidate.found.public_token}`}
                        candidate={candidate}
                        imageThreshold={imageThreshold}
                        anchorToken={anchorToken}
                    />
                ))}
            </ul>
        </section>
    );
}

function MatchRow({
    candidate,
    imageThreshold,
    anchorToken,
}: {
    candidate: ScoredMatch;
    imageThreshold: number;
    anchorToken: string;
}) {
    const other: PublicItem =
        candidate.lost.public_token === anchorToken ? candidate.found : candidate.lost;

    const percent = Math.round(Math.min(1, Math.max(0, candidate.confidence)) * 100);

    return (
        <li>
            <Link
                href={`/lost-found/${other.public_token}`}
                className="flex items-center gap-3 rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-3 transition-colors hover:border-[var(--glass-border-hover)]"
            >
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <p className="line-clamp-1 text-sm font-medium text-[var(--text-primary)]">
                            {composeItemTitle(other)}
                        </p>
                        <StatusBadge status={other.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {confidenceLabel(candidate.confidence)} — {scoreReason(candidate.scores, imageThreshold)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-subtle)] font-mono">
                        {relativeTime(other.created_at)}
                    </p>
                </div>

                <div className="flex w-20 shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold font-mono text-[var(--text-primary)]">
                        {percent}%
                    </span>
                    <span
                        className="h-1 w-full overflow-hidden rounded bg-[var(--bg-deep)]"
                        role="img"
                        aria-label={`Confidence ${percent} percent`}
                    >
                        <span
                            className={cn(
                                "block h-full rounded",
                                candidate.confidence >= 0.75
                                    ? "bg-[var(--success)]"
                                    : candidate.confidence >= 0.45
                                      ? "bg-[var(--warning)]"
                                      : "bg-[var(--text-subtle)]",
                            )}
                            style={{ width: `${percent}%` }}
                        />
                    </span>
                </div>
            </Link>
        </li>
    );
}
