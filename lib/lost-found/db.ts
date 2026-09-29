/**
 * Supabase access for the Lost & Found module.
 *
 * This is the ONLY file in the module that constructs a Supabase client. Two
 * reasons, both load-bearing:
 *
 * 1. Testability. lib/supabase.ts throws at module import when env vars are
 *    absent, and tests/setup.ts has no env stubs, so ANY test file that
 *    transitively imports it dies at collection time. Keeping the client behind
 *    one module means match.ts and its tests never reach it.
 *
 * 2. Coupling. The fixes branch is authoring a canonical client module at
 *    lib/supabase/*. It does not exist yet. This file's coupling to today's
 *    world is exactly one import; when that lands, this is a two-line change.
 */

import { createClient } from "@/lib/supabase-server";
import { LF_BUCKET } from "./types";

/**
 * Read/write client for Lost & Found.
 *
 * Uses the app's existing server client, which carries the caller's session, so
 * RLS applies to every query below. The Lost & Found policies in 0102 are
 * written against auth.uid() and will simply not match for a signed-out
 * visitor, which is the correct outcome for a write.
 */
export function getClient() {
    return createClient();
}

/** Public read of items goes through the view, never the table. See 0102 §6. */
export const PUBLIC_ITEMS_VIEW = "lf_items_public";

/**
 * Read an item's images.
 *
 * lf_item_images holds storage PATHS, not URLs. Turning a path into a URL needs
 * the storage API, so this returns paths and the caller renders them. Returning
 * paths rather than URLs keeps the signing decision in one place instead of
 * spreading getPublicUrl across the component tree.
 */
export async function getItemImagePaths(itemIds: string[]): Promise<Map<string, string[]>> {
    const byItem = new Map<string, string[]>();
    if (itemIds.length === 0) return byItem;

    const { data, error } = await getClient()
        .from("lf_item_images")
        .select("item_id, path, position")
        .in("item_id", itemIds)
        .order("position");

    if (error) {
        console.error("[lost-found] image read failed:", error.message);
        return byItem;
    }

    for (const row of data ?? []) {
        const list = byItem.get(row.item_id) ?? [];
        list.push(row.path);
        byItem.set(row.item_id, list);
    }
    return byItem;
}

/** Build a public URL for a stored path in the shared bucket. */
export function publicImageUrl(path: string): string {
    return getClient().storage.from(LF_BUCKET).getPublicUrl(path).data.publicUrl;
}

/**
 * The same, for a batch.
 *
 * Worth having as a separate function: a browse grid asks for a couple of dozen
 * URLs and getClient() constructs a client each call, so the naive loop built
 * two dozen clients per request. One client, many URLs.
 */
export function publicImageUrls(paths: string[]): string[] {
    if (paths.length === 0) return [];
    const client = getClient();
    return paths.map((path) => client.storage.from(LF_BUCKET).getPublicUrl(path).data.publicUrl);
}
