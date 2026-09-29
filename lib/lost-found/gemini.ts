/**
 * Gemini adapters for Lost & Found matching.
 *
 * This is the ONLY file in the module that talks to Gemini. Everything scoring-
 * shaped lives in match.ts, which is pure and unit-tested without credentials.
 * That split is why the matching logic is trustworthy: the cascade, the
 * thresholds, the weights and the coverage discount are all testable with no API
 * key and no network, so a regression there is caught by `npm test` rather than
 * by noticing that matches got worse in production.
 *
 * Ported from github.com/maxyt2958-web/lostlink (originally sushruta08/lostlink,
 * MIT), which used two API keys and Gemini 1.5 Flash. This uses the app's single
 * GEMINI_API_KEY via lib/gemini.ts and 2.5 Flash, as app/actions/analyze.ts does.
 */

import { genAI } from "@/lib/gemini";
import {
    metadataSimilarity,
    parseScore,
    TIER_THRESHOLDS,
    type MatchMetadata,
    type TierRunners,
} from "./match";

const MODEL = "gemini-2.5-flash";

function getModel() {
    return genAI.getGenerativeModel({ model: MODEL });
}

/**
 * Turn a photo into a searchable description, stored in ai_description so it
 * never overwrites the human's own words in `description`.
 *
 * Ported from lostlink's generate_description(). Its prompt asked for type,
 * colour, material, shape and unique markings — exactly right for a campus,
 * where "black keychain with a red tag" is the identifying detail.
 */
export async function describeItemImage(imageBase64: string, mimeType: string): Promise<string> {
    const prompt = `Describe this item for a campus lost-and-found board.
Cover, in this order and in at most 40 words:
1. what it is (keys, wallet, ID card, spectacles, earphones, lab coat, book...)
2. its colour
3. its material and shape
4. any unique marking, sticker, engraving or attached object
Be concrete and factual. Do not speculate about ownership or location.
Return plain prose, no JSON, no bullet points.`;

    const result = await getModel().generateContent([
        prompt,
        { inlineData: { data: imageBase64, mimeType } },
    ]);

    return (await result.response).text().trim();
}

/**
 * What a model returns when its answer could not be parsed.
 *
 * A failed call is not a zero. Zero means "these are different objects", which is
 * a real verdict that should remove a candidate; an unparseable answer means "we
 * do not know", which is a different thing entirely. Treating the second as the
 * first silently deletes correct matches when a rate limit or a redaction ruins
 * one response.
 *
 * The neutral value sits just above the text tiers' thresholds so one bad answer
 * neither promotes nor kills a candidate, and well below the image threshold so
 * an unreadable vision response can never read as visual confirmation.
 */
export const NEUTRAL_TEXT_SCORE = 0.5;
export const UNKNOWN_IMAGE_SCORE = TIER_THRESHOLDS.image - 0.1;

/**
 * Tier 1 — are these two descriptions about the same object?
 *
 * Asks for a bare number and parses it. Deliberately does not request JSON: a
 * bare number is the most reliable thing to get out of a model, and wrapping a
 * float in braces is a chance to get the braces wrong.
 */
export async function compareDescriptions(
    queryDescription: string,
    candidateDescription: string,
): Promise<number> {
    const prompt = `Two items were reported to a lost-and-found board. Decide whether they are
very likely the SAME physical object.

Item A:
${queryDescription}

Item B:
${candidateDescription}

Score 0.0 to 1.0, where:
0.0 = clearly different objects (a wallet and a pair of shoes)
0.5 = same category, but some identifying detail disagrees
1.0 = the descriptions are consistent with one specific object

Judge on identifying detail, not category. "A black wallet" and "a brown wallet"
are different objects, and "a black wallet" twice is not evidence of a match on
its own.

Reply with the number only. No words, no explanation.`;

    const text = (await getModel().generateContent(prompt)).response;
    return parseScore((await text).text()) ?? NEUTRAL_TEXT_SCORE;
}

/**
 * Tier 3 — do the photos look like the same object?
 *
 * lostlink passed both images inline in one call, which is the right shape and is
 * kept. This is the most expensive call in the system, which is exactly why
 * match.ts early-continues and only ever hands it survivors of the text tiers.
 */
export async function compareImages(
    queryImageBase64: string[],
    candidateImageBase64: string[],
    mimeType = "image/jpeg",
): Promise<number> {
    const prompt = `Compare these two sets of photos. Do they show the same physical object?
Image set A and Image set B are the two items being compared. Account for
different angles, lighting and backgrounds.

Score 0.0 to 1.0:
0.0 = different objects
0.5 = same category, details disagree
1.0 = same object, e.g. a distinctive scratch, logo or attached key

Reply with the number only.`;

    const parts: Array<string | { inlineData: { data: string; mimeType: string } }> = [prompt];
    for (const data of queryImageBase64) parts.push({ inlineData: { data, mimeType } });
    for (const data of candidateImageBase64) parts.push({ inlineData: { data, mimeType } });

    const text = (await getModel().generateContent(parts)).response;
    return parseScore((await text).text()) ?? UNKNOWN_IMAGE_SCORE;
}

/**
 * Build the injected runners that scoreCandidates() drives.
 *
 * The query's own description and images are captured here rather than threaded
 * through every call, because they are constant for the whole search. The
 * candidate is passed per-call by the cascade, which is why the metadata runner
 * can be a real comparison rather than a closure.
 *
 * `compareImages` needs the QUERY's images, which the runner signature does not
 * carry — it is handed the candidate's. Hence the closure. The signature is
 * kept as-is rather than widened because the call-count assertion in
 * tests/features/lost-found.test.ts depends on it being exactly one argument:
 * that test is the regression test for the entire cheap-first design, and it
 * should not be made more fragile to tidy up a call site.
 */
export function createTierRunners(query: {
    metadata: MatchMetadata;
    description: string;
    imageBase64: string[];
}): TierRunners {
    return {
        description: (_query, candidateDescription) =>
            compareDescriptions(query.description, candidateDescription),
        metadata: (candidateMetadata) => metadataSimilarity(query.metadata, candidateMetadata),
        image: (candidateImageBase64) =>
            compareImages(query.imageBase64, candidateImageBase64),
    };
}
