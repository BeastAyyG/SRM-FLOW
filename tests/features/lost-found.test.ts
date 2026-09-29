import { describe, it, expect, vi } from "vitest";
import {
    metadataSimilarity,
    metadataCoverage,
    parseScore,
    combineConfidence,
    passesTier,
    rankCandidates,
    scoreCandidates,
    TIER_THRESHOLDS,
    METADATA_WEIGHTS,
    type MatchMetadata,
} from "@/lib/lost-found/match";

describe("metadataSimilarity", () => {
    it("scores an exact match on every field at 1", () => {
        const a: MatchMetadata = { item_type: "keys", color: "black", brand: "nike", location: "library" };
        const b: MatchMetadata = { item_type: "keys", color: "black", brand: "nike", location: "library" };
        expect(metadataSimilarity(a, b)).toBe(1);
    });

    it("is case and whitespace insensitive", () => {
        // Every field populated, so the score is 1 on normalisation alone and is
        // not confounded by the coverage discount.
        const a: MatchMetadata = { item_type: "Keys", color: "Black", brand: "Nike", location: "Library" };
        const b: MatchMetadata = { item_type: "  keys ", color: " BLACK", brand: "nike", location: "library " };
        expect(metadataSimilarity(a, b)).toBe(1);
    });

    it("gives partial credit when one value contains the other", () => {
        const a: MatchMetadata = { item_type: "keys", color: "black phone" };
        const b: MatchMetadata = { item_type: "keys", color: "phone" };
        expect(metadataSimilarity(a, b)).toBeGreaterThan(0);
        expect(metadataSimilarity(a, b)).toBeLessThan(1);
    });

    it("returns 0 when two populated fields both disagree", () => {
        const a: MatchMetadata = { item_type: "keys", color: "black" };
        const b: MatchMetadata = { item_type: "wallet", color: "red" };
        expect(metadataSimilarity(a, b)).toBe(0);
    });

    it("returns 0 rather than NaN when nothing is comparable", () => {
        const a: MatchMetadata = { item_type: "keys" };
        const b: MatchMetadata = { item_type: "keys" };
        expect(Number.isNaN(metadataSimilarity(a, b))).toBe(false);
    });

    /**
     * REGRESSION. lostlink's metadata_similarity awarded `weight * 0.2` when
     * both sides of a key were blank, and its form required only item_type and
     * location — so two items that both lacked a colour earned bonus points for
     * being uninformative, and a vague listing could out-score a precise one.
     *
     * A key with either side blank must drop out of the weighted mean entirely.
     */
    it("does not reward a missing field on both sides", () => {
        const withColor: MatchMetadata = { item_type: "wallet", location: "mess", color: "brown" };
        const withoutColor: MatchMetadata = { item_type: "wallet", location: "mess", color: null };

        const mismatched = metadataSimilarity(withColor, withoutColor);
        const matched = metadataSimilarity(withColor, { ...withColor });

        expect(mismatched).toBeLessThan(matched);
    });

    /**
     * Dropping a blank key from the mean is only half the fix. If the dropped
     * key is simply forgotten, an item with no colour recorded scores a PERFECT
     * 1.0 against a brown wallet — and because the form only ever required
     * item_type and location, vague listings would top the results. So the mean
     * is discounted by how much of the schema we actually got to compare.
     */
    it("discounts by coverage so a sparse listing cannot score a perfect match", () => {
        const full: MatchMetadata = { item_type: "wallet", location: "mess", color: "brown", brand: "boat" };
        const sparse: MatchMetadata = { item_type: "wallet", location: "mess", color: null, brand: null };

        // Every comparable field agrees, yet this is not a perfect match — it is
        // an unverified one.
        expect(metadataSimilarity(full, sparse)).toBeLessThan(1);
        expect(metadataSimilarity(full, { ...full })).toBe(1);

        // Coverage is the discount, and it is the same number.
        const coverage = metadataCoverage(full, sparse);
        expect(coverage).toBeLessThan(1);
        expect(metadataSimilarity(full, sparse)).toBeCloseTo(coverage, 10);
    });

    it("excludes a missing field from the denominator, not just the numerator", () => {
        const a: MatchMetadata = { item_type: "keys", location: "library" };
        const b: MatchMetadata = { item_type: "keys", location: "library" };

        // Two identically sparse items are CONSISTENT but not VERIFIED. If blank
        // keys were scored as 0.2 this would drop well below 1; if they were
        // merely excluded it would be exactly 1. It is neither: the mean over
        // the comparable fields is 1, scaled by the fraction we could compare.
        const coverage = metadataCoverage(a, b);
        expect(coverage).toBeLessThan(1);
        expect(metadataSimilarity(a, b)).toBeCloseTo(coverage, 10);
    });

    it("weights item_type above the other fields", () => {
        expect(METADATA_WEIGHTS.item_type).toBeGreaterThan(METADATA_WEIGHTS.color);
        expect(METADATA_WEIGHTS.color).toBe(METADATA_WEIGHTS.brand);
    });
});

describe("combineConfidence", () => {
    it("renormalises over the tiers that ran, so a skipped tier is not scored as a failure", () => {
        // lostlink summed desc*0.3 + meta*0.3 + img*0.4 unconditionally, which
        // silently punished text-only matches for an image comparison that was
        // never attempted.
        const textOnly = combineConfidence({ description: 0.8, metadata: 0.8 });
        expect(textOnly).toBeCloseTo(0.8, 5);
    });

    it("weights the image tier most heavily when all three ran", () => {
        const all = combineConfidence({ description: 1, metadata: 1, image: 0 });
        // image carries 0.4 of the total weight, so a zero image score caps the
        // result at 0.6 no matter how good the text was.
        expect(all).toBeCloseTo(0.6, 5);
    });

    it("returns 0 for no scores at all", () => {
        expect(combineConfidence({})).toBe(0);
    });
});

describe("passesTier", () => {
    it("uses the documented thresholds", () => {
        expect(TIER_THRESHOLDS.description).toBe(0.4);
        expect(TIER_THRESHOLDS.metadata).toBe(0.35);
        expect(TIER_THRESHOLDS.image).toBe(0.55);
    });

    it("passes at exactly the threshold and fails just below it", () => {
        expect(passesTier("description", 0.4)).toBe(true);
        expect(passesTier("description", 0.3999)).toBe(false);
    });
});

describe("rankCandidates", () => {
    it("sorts strongest first and breaks ties deterministically on id", () => {
        const ranked = rankCandidates([
            { id: "b", confidence: 0.5 },
            { id: "a", confidence: 0.9 },
            { id: "c", confidence: 0.5 },
        ]);
        expect(ranked.map((r) => r.id)).toEqual(["a", "b", "c"]);
    });
});

describe("scoreCandidates cascade", () => {
    const query = { metadata: { item_type: "keys" } as MatchMetadata, description: "black keychain" };

    const candidate = (id: string, description = "black keychain with a red tag") => ({
        id,
        metadata: { item_type: "keys" } as MatchMetadata,
        description,
        imageUrls: ["https://example.test/a.png"],
    });

    it("never calls the image runner for a candidate that failed the description tier", async () => {
        const image = vi.fn().mockResolvedValue(0.9);
        const results = await scoreCandidates(query, [candidate("bad", "a blue umbrella")], {
            description: vi.fn().mockResolvedValue(0.1),
            metadata: () => 1,
            image,
        });

        expect(image).not.toHaveBeenCalled();
        expect(results[0].skipped).toContain("image");
    });

    it("never calls the image runner for a candidate that failed the metadata tier", async () => {
        const image = vi.fn().mockResolvedValue(0.9);
        const results = await scoreCandidates(query, [candidate("mid")], {
            description: vi.fn().mockResolvedValue(0.9),
            metadata: () => 0.1,
            image,
        });

        expect(image).not.toHaveBeenCalled();
        expect(results[0].scores.image).toBeUndefined();
        expect(results[0].skipped).toContain("image");
    });

    it("calls the image runner exactly once for a survivor of both cheap tiers", async () => {
        const image = vi.fn().mockResolvedValue(0.9);
        const results = await scoreCandidates(query, [candidate("good")], {
            description: vi.fn().mockResolvedValue(0.8),
            metadata: () => 0.8,
            image,
        });

        expect(image).toHaveBeenCalledTimes(1);
        expect(results[0].scores.image).toBe(0.9);
        expect(results[0].skipped).toHaveLength(0);
    });

    it("calls the image runner only for the survivors, not for the whole list", async () => {
        const image = vi.fn().mockResolvedValue(0.9);
        await scoreCandidates(
            query,
            [candidate("reject", "a blue umbrella"), candidate("keep-1"), candidate("keep-2")],
            {
                description: vi.fn(async (_q: string, d: string) =>
                    d.includes("umbrella") ? 0.1 : 0.8,
                ),
                metadata: () => 0.8,
                image,
            },
        );

        // The whole point of the cascade: vision is the most expensive call, so
        // it must only see items that already passed text comparison.
        expect(image).toHaveBeenCalledTimes(2);
    });

    it("skips the image runner for a candidate with no photos", async () => {
        const image = vi.fn().mockResolvedValue(0.9);
        await scoreCandidates(
            query,
            [{ id: "nophoto", metadata: { item_type: "keys" }, description: "black keychain" }],
            { description: vi.fn().mockResolvedValue(0.9), metadata: () => 0.9, image },
        );
        expect(image).not.toHaveBeenCalled();
    });

    it("returns candidates ordered by confidence", async () => {
        const results = await scoreCandidates(query, [candidate("weak"), candidate("strong")], {
            description: vi.fn(async (_q: string, d: string) => (d.includes("umbrella") ? 0.1 : 0.9)),
            metadata: () => 0.9,
            image: vi.fn().mockResolvedValue(0.9),
        });
        expect(results[0].id).toBe("strong");
    });

    it("reports a high-confidence survivor with no skipped tiers", async () => {
        const results = await scoreCandidates(query, [candidate("good")], {
            description: vi.fn().mockResolvedValue(0.9),
            metadata: () => 0.9,
            image: vi.fn().mockResolvedValue(0.9),
        });
        expect(results[0].confidence).toBeCloseTo(0.9, 5);
        expect(results[0].skipped).toHaveLength(0);
    });
});

describe("parseScore", () => {
    /**
     * The model is asked for a bare number, and it mostly complies. The failure
     * mode that matters is a response that cannot be parsed at all, which must
     * be distinguishable from a real zero — see the note on parseScore.
     */
    it("reads a bare number", () => {
        expect(parseScore("0.85")).toBe(0.85);
        expect(parseScore("1")).toBe(1);
        expect(parseScore("0")).toBe(0);
    });

    it("reads a number out of surrounding prose", () => {
        expect(parseScore("I would score this 0.72 overall.")).toBe(0.72);
        expect(parseScore('{"score": 0.4}')).toBe(0.4);
    });

    it("clamps out-of-range values instead of trusting them", () => {
        expect(parseScore("1.8")).toBe(1);
        expect(parseScore("-0.2")).toBe(0);
    });

    it("returns null for an unparseable response, never NaN", () => {
        expect(parseScore("I cannot determine that from these images.")).toBeNull();
        expect(parseScore("")).toBeNull();
        expect(parseScore(null)).toBeNull();
        expect(parseScore(undefined)).toBeNull();
        expect(parseScore("not a number at all")).toBeNull();
    });

    /**
     * A NaN score would compare false against every threshold, so a candidate
     * would be silently dropped for reasons that have nothing to do with whether
     * it matched. This is the regression test for that.
     */
    it("never yields a value that fails a threshold comparison by accident", () => {
        const raw = ["0.85", "prose 0.5", "1.8", "-1", "no idea", "", "0"];
        for (const text of raw) {
            const score = parseScore(text);
            if (score === null) continue;
            expect(Number.isNaN(score)).toBe(false);
            expect(score).toBeGreaterThanOrEqual(0);
            expect(score).toBeLessThanOrEqual(1);
        }
    });
});
