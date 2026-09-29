"use server";

/**
 * Create a Lost or Found listing.
 *
 * Authorises itself. Server actions are dispatched by action id, not by path, so
 * middleware.ts never runs for any of this and an action that assumes it was
 * checked upstream is assuming something that is not true. Every write in this
 * module re-derives the caller's identity from the session.
 */

import { revalidatePath } from "next/cache";
import { getClient } from "@/lib/lost-found/db";
import { describeItemImage } from "@/lib/lost-found/gemini";
import { MAX_DECLARED_VALUE_RUPEES, formatRupees } from "@/lib/lost-found/caution-policy";
import {
    ITEM_KINDS,
    ITEM_TYPE_SLUGS,
    LF_BUCKET,
    LF_STORAGE_PREFIX,
    MAX_IMAGES,
    type ItemKind,
    type ItemTypeSlug,
    type PublicItem,
    type Result,
} from "@/lib/lost-found/types";

export type CreateItemInput = {
    kind: ItemKind;
    itemType: ItemTypeSlug;
    /**
     * Optional short label, only so the browse list is scannable. The discrete
     * fields below already carry the substance; the UI composes a title from
     * them when this is omitted, so nobody is forced to type one twice.
     */
    title?: string;
    description: string;
    color?: string;
    brand?: string;
    location?: string;
    /** Optional. The finder may prefer to be contacted through the app. */
    contact?: string;
    /**
     * Optional. What the poster says the item is worth, in WHOLE RUPEES — not
     * paise, and not a float. See 0120's header for why the unit is rupees.
     *
     * It exists for exactly one purpose: sizing the caution hold a claimant will
     * be charged (0121's `caution_hold_for()`). It is not a valuation, not an
     * offer, and nothing in this schema pays an owner anything with it, which is
     * what the form's own copy says next to the field.
     *
     * Optional in the same way `contact` is optional, for the same reason: every
     * required field on this form is a listing that never gets posted, and plenty
     * of honest finders genuinely do not know what a second-hand water bottle is
     * worth. A null here is a normal answer, and the policy has a documented
     * default for it — not the floor, deliberately.
     */
    declaredValue?: number | null;
    images: File[];
    /**
     * Set false to skip the AI description. The listing still works without it —
     * ai_description feeds the search tier, but a rate-limited Gemini must not
     * stop someone posting about their lost wallet.
     */
    describeWithAi?: boolean;
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function createItem(input: CreateItemInput): Promise<Result<PublicItem>> {
    const supabase = getClient();

    // Self-authorisation. A signed-out visitor cannot create a listing: the RLS
    // policy in 0102 requires auth.uid() = owner_id on insert, so without this
    // check the request would fail deep in the insert with a permission error
    // instead of a clear message.
    const { data: authData } = await supabase.auth.getUser();
    const user = authData?.user;
    if (!user) {
        return { ok: false, error: "Sign in to post a lost or found item." };
    }

    if (!ITEM_KINDS.includes(input.kind)) {
        return { ok: false, error: "Choose whether you lost or found this item." };
    }
    if (!ITEM_TYPE_SLUGS.includes(input.itemType)) {
        return { ok: false, error: "Choose an item type." };
    }

    const description = input.description?.trim() ?? "";
    if (description.length < 10) {
        // "lost" is technically a valid description. The matching cascade compares
        // free text, so a one-word listing cannot be matched against anything and
        // is worse than no listing: it looks like a result and is not one.
        return {
            ok: false,
            error: "Describe the item in a sentence or two — what it looks like and anything distinctive on it.",
        };
    }

    // THE ESTIMATE, validated at the boundary rather than trusted from the form.
    // 0120's CHECK refuses <=0 and >10,000,000 at the column, and this refuses it
    // in words the person who typed it can act on. Blank is not an error.
    let declaredValue: number | null = null;
    if (input.declaredValue !== null && input.declaredValue !== undefined) {
        if (!Number.isFinite(input.declaredValue)) {
            return { ok: false, error: "The value you entered is not a number." };
        }
        declaredValue = Math.trunc(input.declaredValue);
        if (declaredValue <= 0) {
            return {
                ok: false,
                error:
                    "If you give a value, it has to be at least ₹1 — or leave it blank and the claim cost falls back to the default.",
            };
        }
        if (declaredValue > MAX_DECLARED_VALUE_RUPEES) {
            return {
                ok: false,
                error: `The value has to be under ${formatRupees(MAX_DECLARED_VALUE_RUPEES)}. Leave it blank if you genuinely do not know.`,
            };
        }
    }

    const images = (input.images ?? []).filter((f) => f && f.size > 0);
    if (images.length > MAX_IMAGES) {
        return { ok: false, error: `Up to ${MAX_IMAGES} photos per item.` };
    }
    for (const file of images) {
        if (!file.type.startsWith("image/")) {
            return { ok: false, error: "Only image files can be attached." };
        }
        if (file.size > MAX_IMAGE_BYTES) {
            return { ok: false, error: "Each photo must be under 5MB." };
        }
    }

    // Upload before the insert. If storage fails the whole listing fails, rather
    // than leaving a row whose images silently do not exist — a lost wallet with
    // no photo is much harder to match, and the user would have no way to tell.
    const uploadedPaths: string[] = [];
    for (const [index, file] of images.entries()) {
        const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
        const path = `${LF_STORAGE_PREFIX}/${user.id}/${Date.now()}-${index}.${ext || "jpg"}`;

        const { error: uploadError } = await supabase.storage
            .from(LF_BUCKET)
            .upload(path, file, { cacheControl: "3600", upsert: false });

        if (uploadError) {
            // Roll back the partial upload set. A half-uploaded listing is worse
            // than none: the storage objects are billed and orphaned.
            await Promise.allSettled(
                uploadedPaths.map((p) => supabase.storage.from(LF_BUCKET).remove([p])),
            );
            return { ok: false, error: "Could not upload the photo. Please try again." };
        }
        uploadedPaths.push(path);
    }

    // The AI description is a nice-to-have and must never fail the listing.
    let aiDescription: string | null = null;
    if (input.describeWithAi !== false && uploadedPaths.length > 0) {
        try {
            const first = await fetchImageAsBase64(uploadedPaths[0]);
            if (first) {
                aiDescription = await describeItemImage(first.base64, first.mimeType);
            }
        } catch (error) {
            // Deliberately swallowed. A rate limit or an outage here costs a
            // slightly worse search ranking, not a lost listing.
            console.warn("[lost-found] AI description skipped:", (error as Error).message);
        }
    }

    const { data: inserted, error: insertError } = await supabase
        .from("lf_items")
        .insert({
            kind: input.kind,
            item_type: input.itemType,
            color: input.color?.trim() || null,
            brand: input.brand?.trim() || null,
            location: input.location?.trim() || null,
            title: input.title?.trim() || null,
            description,
            ai_description: aiDescription,
            owner_id: user.id,
            contact: input.contact?.trim() || null,
            // Null is the "unknown" answer and is a normal one — 0121 sizes the
            // hold from it via the documented default, not by treating it as zero.
            declared_value: declaredValue,
            status: "open",
        })
        .select("id, public_token")
        .single();

    if (insertError || !inserted) {
        await Promise.allSettled(
            uploadedPaths.map((p) => supabase.storage.from(LF_BUCKET).remove([p])),
        );
        console.error("[lost-found] insert failed:", insertError?.message);
        return { ok: false, error: "Could not save the item. Please try again." };
    }

    if (uploadedPaths.length > 0) {
        const { error: imageError } = await supabase.from("lf_item_images").insert(
            uploadedPaths.map((path, position) => ({
                item_id: inserted.id,
                path,
                position,
            })),
        );
        if (imageError) {
            // The listing exists and is usable; its images do not. Roll back the
            // whole thing rather than show a photo-less listing.
            console.error("[lost-found] image rows failed:", imageError.message);
            await supabase.from("lf_items").delete().eq("id", inserted.id);
            await Promise.allSettled(
                uploadedPaths.map((p) => supabase.storage.from(LF_BUCKET).remove([p])),
            );
            return { ok: false, error: "Could not save the item. Please try again." };
        }
    }

    revalidatePath("/lost-found");

    return {
        ok: true,
        data: {
            id: inserted.id,
            public_token: inserted.public_token,
            kind: input.kind,
            item_type: input.itemType,
            color: input.color?.trim() || null,
            brand: input.brand?.trim() || null,
            location: input.location?.trim() || null,
            title: input.title?.trim() || null,
            description,
            ai_description: aiDescription,
            status: "open",
            flagged: false,
            flag_count: 0,
            view_count: 0,
            created_at: new Date().toISOString(),
            resolved_at: null,
        },
    };
}

/**
 * Read a stored object back as base64 so Gemini can be shown the photo.
 *
 * Fetched through the storage API rather than the public URL because the public
 * URL depends on a CDN that may not be warm, and a vision call against a
 * not-yet-public object would fail.
 */
async function fetchImageAsBase64(
    path: string,
): Promise<{ base64: string; mimeType: string } | null> {
    const supabase = getClient();
    const { data, error } = await supabase.storage.from(LF_BUCKET).download(path);
    if (error || !data) {
        console.warn("[lost-found] image download failed:", error?.message);
        return null;
    }

    const arrayBuffer = await data.arrayBuffer();
    const mimeType = data.type || guessMimeType(path);
    return {
        base64: Buffer.from(arrayBuffer).toString("base64"),
        mimeType,
    };
}

function guessMimeType(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase();
    switch (ext) {
        case "png":
            return "image/png";
        case "webp":
            return "image/webp";
        case "heic":
            return "image/heic";
        case "jpg":
        case "jpeg":
        default:
            return "image/jpeg";
    }
}
