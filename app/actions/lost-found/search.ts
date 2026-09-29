"use server";

/**
 * Search Lost & Found, and rank candidate matches.
 *
 * The order of operations here is the whole point of the port, so it is worth
 * stating: the SQL pre-filter runs first and is free, the text tiers run second
 * and cost a model call each, and the vision tier runs last and only on
 * survivors. A search over 500 listings costs one query and at most a handful of
 * vision calls, not 500 of them.
 */

import { getClient, publicImageUrl, PUBLIC_ITEMS_VIEW } from "@/lib/lost-found/db";
import { createTierRunners } from "@/lib/lost-found/gemini";
import { scoreCandidates } from "@/lib/lost-found/match";
import {
    type ItemKind,
    type ItemTypeSlug,
    type PublicItem,
    type Result,
    type ScoredMatch,
} from "@/lib/lost-found/types";

export type SearchFilters = {
    kind?: ItemKind;
    itemType?: ItemTypeSlug;
    /** Free text across description, ai_description, colour, brand, location. */
    query?: string;
    /**
     * Campus location. Matched as a substring rather than exactly, because
     * lf_items.location is free text: a poster writes "near the mess" and a
     * dropdown cannot be expected to produce that string back.
     */
    location?: string;
    limit?: number;
};

const MAX_LIMIT = 60;

/**
 * Browse listings. Cheap: one indexed query, no model calls.
 *
 * Reads the view, not the table, so `contact` cannot reach the response even if
 * someone later adds a careless `select *`.
 */
export async function searchItems(
    filters: SearchFilters = {},
): Promise<Result<PublicItem[]>> {
    const supabase = getClient();

    let query = supabase.from(PUBLIC_ITEMS_VIEW).select("*");

    if (filters.kind) {
        query = query.eq("kind", filters.kind);
    }
    if (filters.itemType) {
        query = query.eq("item_type", filters.itemType);
    }

    const text = filters.query?.trim();
    if (text) {
        // ilike rather than a full-text index: the table is small on a single
        // campus, and adding tsvector would mean another migration and a trigger
        // for a table that will hold hundreds of rows, not millions.
        const escaped = text.replace(/[%,()]/g, "");
        query = query.or(
            `description.ilike.%${escaped}%,ai_description.ilike.%${escaped}%,color.ilike.%${escaped}%,brand.ilike.%${escaped}%,location.ilike.%${escaped}%`,
        );
    }

    const place = filters.location?.trim();
    if (place) {
        query = query.ilike("location", `%${place.replace(/[%,()]/g, "")}%`);
    }

    const limit = Math.min(filters.limit ?? 24, MAX_LIMIT);
    const { data, error } = await query
        .order("created_at", { ascending: false })
        .limit(limit);

    if (error) {
        console.error("[lost-found] search failed:", error.message);
        return { ok: false, error: "Could not load items. Please try again." };
    }

    return { ok: true, data: (data ?? []) as PublicItem[] };
}

/**
 * One listing, by public token. Reads the view, so `contact` cannot reach the
 * response.
 *
 * Separate from findMatchesForItem() because the item page must still render
 * when matching is unavailable — Gemini is rate-limited and key-gated, and a
 * failed vision call must not cost the reader the listing itself.
 */
export async function getItemByToken(
    itemToken: string,
): Promise<Result<PublicItem>> {
    const supabase = getClient();

    const { data, error } = await supabase
        .from(PUBLIC_ITEMS_VIEW)
        .select("*")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (error) {
        console.error("[lost-found] item read failed:", error.message);
        return { ok: false, error: "Could not load that item." };
    }
    if (!data) {
        // One message for "never existed" and "removed after 3 flags". The view
        // hides flagged rows, so both are the same thing from out here.
        return { ok: false, error: "That item is not available." };
    }

    return { ok: true, data: data as PublicItem };
}

/**
 * Find likely matches for one listing, scored by the three-tier cascade.
 *
 * Read-only. Producing a candidate list asserts nothing — a human confirms, and
 * the two-sided claim in claim.ts is what actually moves an item.
 */
export async function findMatchesForItem(
    itemToken: string,
): Promise<Result<ScoredMatch[]>> {
    const supabase = getClient();

    const { data: item, error: itemError } = await supabase
        .from(PUBLIC_ITEMS_VIEW)
        .select("*")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (itemError) {
        console.error("[lost-found] item read failed:", itemError.message);
        return { ok: false, error: "Could not load that item." };
    }
    if (!item) {
        return { ok: false, error: "That item no longer exists." };
    }

    const anchor = item as PublicItem;

    // FREE pre-filter, in SQL. Opposite kind, same item_type, both open, neither
    // flagged, inside 60 days, not proposed back to its own author.
    const { data: pairs, error: pairError } = await supabase
        .from("lf_match_candidates")
        .select("*")
        .eq(anchor.kind === "lost" ? "lost_id" : "found_id", anchor.id)
        // Cheap ordering first, so if we ever have to cap the list it is the
        // least promising candidates that get dropped rather than an arbitrary
        // slice.
        .order("prefilter_score", { ascending: false })
        .limit(40);

    if (pairError) {
        console.error("[lost-found] candidate read failed:", pairError.message);
        return { ok: false, error: "Could not look for matches. Please try again." };
    }
    if (!pairs || pairs.length === 0) {
        return { ok: true, data: [] };
    }

    // Hydrate both sides. The view is the only readable surface, so a candidate
    // can never leak the other party's contact.
    const otherIds = pairs.map((p) =>
        anchor.kind === "lost" ? p.found_id : p.lost_id,
    );
    const { data: otherItems } = await supabase
        .from(PUBLIC_ITEMS_VIEW)
        .select("*")
        .in("id", otherIds);

    const byId = new Map<string, PublicItem>();
    for (const row of otherItems ?? []) byId.set(row.id, row as PublicItem);
    byId.set(anchor.id, anchor);

    const { data: imageRows } = await supabase
        .from("lf_item_images")
        .select("item_id, path")
        .in("item_id", [anchor.id, ...otherIds]);

    const imagesByItem = new Map<string, string[]>();
    for (const row of imageRows ?? []) {
        const list = imagesByItem.get(row.item_id) ?? [];
        list.push(row.path);
        imagesByItem.set(row.item_id, list);
    }

    // The query side of the cascade. Its images are fetched inline because the
    // vision tier compares both sides in a single call.
    const queryImages = await toBase64(imagesByItem.get(anchor.id) ?? []);
    const candidates = pairs
        .map((pair) => {
            const otherId = anchor.kind === "lost" ? pair.found_id : pair.lost_id;
            const other = byId.get(otherId);
            if (!other) return null;

            return {
                id: otherId,
                metadata: {
                    item_type: other.item_type,
                    color: other.color,
                    brand: other.brand,
                    location: other.location,
                },
                description: other.description,
                imageUrls: (imagesByItem.get(otherId) ?? []).map(publicImageUrl),
            };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);

    if (candidates.length === 0) {
        return { ok: true, data: [] };
    }

    const scored = await scoreCandidates(
        {
            metadata: {
                item_type: anchor.item_type,
                color: anchor.color,
                brand: anchor.brand,
                location: anchor.location,
            },
            description: anchor.description,
            imageUrls: (imagesByItem.get(anchor.id) ?? []).map(publicImageUrl),
        },
        candidates,
        createTierRunners({
            metadata: {
                item_type: anchor.item_type,
                color: anchor.color,
                brand: anchor.brand,
                location: anchor.location,
            },
            description: anchor.description,
            imageBase64: queryImages.map((i) => i.base64),
        }),
    );

    const matches: ScoredMatch[] = [];
    for (const result of scored) {
        // The cascade records a score for every candidate including the rejects,
        // so anything that could not clear the image tier is not presented as a
        // match. Text-only agreement is a hint for the owner to look at, not a
        // conclusion — and a human confirms in either case.
        if (result.skipped.includes("image")) continue;

        const other = byId.get(result.id);
        if (!other) continue;

        matches.push({
            lost: anchor.kind === "lost" ? anchor : other,
            found: anchor.kind === "lost" ? other : anchor,
            confidence: result.confidence,
            scores: result.scores,
        });
    }

    return { ok: true, data: matches };
}

async function toBase64(paths: string[]): Promise<Array<{ base64: string; mimeType: string }>> {
    if (paths.length === 0) return [];
    const supabase = getClient();

    const out: Array<{ base64: string; mimeType: string }> = [];
    for (const path of paths.slice(0, 2)) {
        const { data, error } = await supabase.storage
            .from("report-images")
            .download(path);
        if (error || !data) continue;
        out.push({
            base64: Buffer.from(await data.arrayBuffer()).toString("base64"),
            mimeType: data.type || "image/jpeg",
        });
    }
    return out;
}
