/**
 * Lost & Found matching.
 *
 * PURE. No IO, no Supabase, no Gemini import. Everything here is unit-testable
 * without credentials, which is the point: nothing a test imports may
 * transitively reach lib/supabase.ts (it throws at module import) or
 * lib/supabase-server.ts.
 *
 * Ported from github.com/maxyt2958-web/lostlink (originally sushruta08/lostlink,
 * MIT). The three-tier cascade is worth keeping because it is cheap-first: the
 * item_type pre-filter runs before any model call, and each tier early-continues
 * so the expensive vision tier only ever sees survivors of the text comparison.
 *
 * Two defects in the source are fixed rather than copied. See
 * metadataSimilarity for the empty-field scoring bug.
 */

/** The discrete fields used for cheap structured comparison. */
export type MatchMetadata = {
    item_type: string;
    color?: string | null;
    brand?: string | null;
    location?: string | null;
};

export type TierName = "description" | "metadata" | "image";

export type TierScores = Partial<Record<TierName, number>>;

export type ScoredCandidate = {
    /** Stable id of the candidate item, in whatever space the caller passed. */
    id: string;
    metadata: MatchMetadata;
    /** Raw free text for the item, used by the description tier. */
    description: string;
    scores: TierScores;
    /** Weighted combination of whichever tiers produced a score. */
    confidence: number;
    /** Tiers that were skipped, and why. Useful for tests and for the UI. */
    skipped: TierName[];
};

export const TIER_THRESHOLDS: Record<TierName, number> = {
    description: 0.4,
    metadata: 0.35,
    image: 0.55,
};

/**
 * Alias for the image tier's bar, exported under a UI-facing name.
 *
 * It lives here rather than in a "use server" action file because Next forbids
 * exporting anything but async functions from one of those. Keeping it beside
 * TIER_THRESHOLDS also means the wording in match-list.tsx ("the photos look
 * alike") cannot drift away from the threshold that produced it.
 */
export const IMAGE_TIER_THRESHOLD = TIER_THRESHOLDS.image;

/**
 * Above this, a pair is presented as likely rather than as a maybe.
 *
 * It is deliberately not a decision the app makes on the user's behalf: it only
 * changes how strongly a candidate is worded. Reaching `claimed` still takes
 * two humans.
 */
export const STRONG_MATCH = 0.6;

/**
 * How much each tier contributes to the final confidence. The image tier is the
 * most reliable signal for a lost-and-found match, so it carries the most
 * weight — but only ever runs on items that already passed text comparison.
 */
export const TIER_WEIGHTS: Record<TierName, number> = {
    description: 0.3,
    metadata: 0.3,
    image: 0.4,
};

/**
 * Structured-field weights. item_type leads because the SQL pre-filter in
 * 0104_lost_found_matching.sql already requires it to match, so it is the
 * constant, not the discriminator.
 */
export const METADATA_WEIGHTS: Record<keyof MatchMetadata, number> = {
    item_type: 1.5,
    color: 1.0,
    brand: 1.0,
    location: 1.0,
};

/** Normalise a field for comparison: lowercase, trimmed, collapsed whitespace. */
function normalise(value: string | null | undefined): string {
    if (!value) return "";
    return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Weighted similarity across the discrete fields.
 *
 * FIXES A BUG IN THE SOURCE. lostlink's metadata_similarity awarded `weight *
 * 0.2` when BOTH sides were blank, and its search form required only item_type
 * and location — colour and brand were optional. Two items that both had no
 * colour recorded therefore earned bonus points for both being uninformative,
 * and a badly-specified listing out-scored a precise one.
 *
 * Here a key with EITHER side blank drops out of the weighted mean entirely: it
 * contributes to neither the numerator nor the denominator. Missing data is not
 * evidence of similarity, in either direction.
 */
export function metadataSimilarity(a: MatchMetadata, b: MatchMetadata): number {
    let weighted = 0;
    let comparedWeight = 0;
    let totalWeight = 0;

    (Object.keys(METADATA_WEIGHTS) as Array<keyof MatchMetadata>).forEach((key) => {
        const av = normalise(a[key]);
        const bv = normalise(b[key]);
        const weight = METADATA_WEIGHTS[key];

        totalWeight += weight;

        // Dropped from the mean, not scored as zero. See the note above.
        if (av === "" || bv === "") return;

        comparedWeight += weight;

        let score: number;
        if (av === bv) {
            score = 1;
        } else if (av.includes(bv) || bv.includes(av)) {
            // "black phone" vs "phone" — partial credit, same as the source.
            score = 0.5;
        } else {
            score = 0;
        }

        weighted += weight * score;
    });

    // No comparable field at all. Not a match, and not a crash.
    if (comparedWeight === 0) return 0;

    // Discount by coverage. Excluding a blank key is not enough on its own: the
    // form only ever required item_type and location, so dropping the blank
    // colour field would let a listing with no colour recorded score a PERFECT
    // 1.0 against a brown wallet. Few comparable fields is less evidence, not
    // perfect evidence, so the mean over what we could compare is scaled by how
    // much of the schema we actually got to compare.
    const mean = weighted / comparedWeight;
    return mean * (comparedWeight / totalWeight);
}

/**
 * Fraction of the metadata schema that was comparable, 0..1. Exposed for tests
 * and for explaining a score in the UI.
 */
export function metadataCoverage(a: MatchMetadata, b: MatchMetadata): number {
    let compared = 0;
    let total = 0;

    (Object.keys(METADATA_WEIGHTS) as Array<keyof MatchMetadata>).forEach((key) => {
        const weight = METADATA_WEIGHTS[key];
        total += weight;
        if (normalise(a[key]) === "" || normalise(b[key]) === "") return;
        compared += weight;
    });

    return total === 0 ? 0 : compared / total;
}

/**
 * Combine whatever tiers produced a score, renormalising over the ones present.
 *
 * The source summed desc*0.3 + meta*0.3 + img*0.4 unconditionally, which
 * silently scored a text-only match as if it had failed image comparison. If a
 * tier was skipped it must not drag the result down.
 */
export function combineConfidence(scores: TierScores): number {
    let weighted = 0;
    let totalWeight = 0;

    (Object.keys(TIER_WEIGHTS) as TierName[]).forEach((tier) => {
        const score = scores[tier];
        if (score === undefined || Number.isNaN(score)) return;
        weighted += TIER_WEIGHTS[tier] * score;
        totalWeight += TIER_WEIGHTS[tier];
    });

    return totalWeight === 0 ? 0 : weighted / totalWeight;
}

/** Does this candidate clear the bar for the next, more expensive tier? */
export function passesTier(tier: TierName, score: number): boolean {
    return score >= TIER_THRESHOLDS[tier];
}

/**
 * Pull a 0..1 score out of whatever the model returned.
 *
 * The model is asked for a bare number, and the source project had to defend
 * against prose: it regex-searched for the first `[\d.]+` and clamped. Kept, and
 * hardened — a number like "1.8" or "-0.2" or "0.9/1" all have to become a sane
 * score rather than a NaN that silently fails a comparison.
 *
 * A model call that fails should NOT score 0. Zero means "these are different
 * objects", which is a real verdict. A failed call means "we do not know", so it
 * returns null and the caller decides — see the note in lib/lost-found/gemini.ts.
 */
export function parseScore(raw: string | null | undefined): number | null {
    if (!raw) return null;

    // The sign is part of the match. The source project's regex was `[\d.]+`,
    // which silently DROPPED a leading minus — so a model scoring a pair -0.2
    // had that read as 0.2, and a model scoring -1 had that read as 1.0. Both
    // promote a candidate the model explicitly rejected, which is the opposite
    // of the intended failure direction.
    const match = raw.match(/[+-]?[\d]*\.?[\d]+/);
    if (!match) return null;

    const value = Number.parseFloat(match[0]);
    if (Number.isNaN(value)) return null;

    return Math.min(1, Math.max(0, value));
}

/**
 * Rank scored candidates, strongest first. Ties break on id so the order is
 * deterministic — a test that depends on a sort is not a test.
 */
export function rankCandidates<T extends Pick<ScoredCandidate, "id" | "confidence">>(
    candidates: T[],
): T[] {
    return [...candidates].sort((a, b) => {
        if (b.confidence !== a.confidence) return b.confidence - a.confidence;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

export type TierRunners = {
    description: (query: string, candidateDescription: string) => Promise<number>;
    /**
     * Takes the CANDIDATE's metadata, not nothing. The query's metadata is
     * already in scope at the call site, so a zero-arg runner would have to
     * capture it in a closure — which is fine, but it hides the comparison being
     * made and makes a stubbed runner assert about the wrong thing. Passing the
     * candidate keeps every tier's signature honest: "here is the candidate,
     * give me your score for it".
     */
    metadata: (candidateMetadata: MatchMetadata) => number;
    image: (candidateImageUrls: string[]) => Promise<number>;
};

/**
 * The full cascade.
 *
 * Each runner is injected, so the orchestrator is still pure and testable: pass
 * stubs, assert on call counts. Asserting that the image runner is called N
 * times, not N-plus-the-rejects, is the regression test for the whole design.
 */
export async function scoreCandidates(
    query: { metadata: MatchMetadata; description: string; imageUrls?: string[] },
    candidates: Array<{ id: string; metadata: MatchMetadata; description: string; imageUrls?: string[] }>,
    runners: TierRunners,
): Promise<ScoredCandidate[]> {
    const results: ScoredCandidate[] = [];

    for (const candidate of candidates) {
        const scores: TierScores = {};
        const skipped: TierName[] = [];

        const descScore = await runners.description(query.description, candidate.description);
        scores.description = descScore;
        if (!passesTier("description", descScore)) {
            skipped.push("metadata", "image");
            results.push({
                id: candidate.id,
                metadata: candidate.metadata,
                description: candidate.description,
                scores,
                confidence: combineConfidence(scores),
                skipped,
            });
            continue;
        }

        const metaScore = runners.metadata(candidate.metadata);
        scores.metadata = metaScore;
        if (!passesTier("metadata", metaScore)) {
            skipped.push("image");
            results.push({
                id: candidate.id,
                metadata: candidate.metadata,
                description: candidate.description,
                scores,
                confidence: combineConfidence(scores),
                skipped,
            });
            continue;
        }

        skipped.push("image");
        if (candidate.imageUrls && candidate.imageUrls.length > 0) {
            const imgScore = await runners.image(candidate.imageUrls);
            scores.image = imgScore;
            if (passesTier("image", imgScore)) {
                skipped.length = 0;
            }
        }

        results.push({
            id: candidate.id,
            metadata: candidate.metadata,
            description: candidate.description,
            scores,
            confidence: combineConfidence(scores),
            skipped,
        });
    }

    return rankCandidates(results);
}
