"use server";

/**
 * Report a listing as spam, wrong, or not a lost-and-found item.
 *
 * Ported from lostlink's flag table, which auto-flagged at 3 distinct reports
 * and capped one flag per user. Both are kept. That is a cheaper and more
 * honest anti-abuse mechanism than the private question-and-answer scheme I had
 * originally specced: three strangers agreeing a listing is bogus is real
 * evidence, whereas two or three questions a finder sets are just one person's
 * memory, and they suppress adoption.
 *
 * When the third flag lands, lf_auto_flag() in 0102 flips lf_items.flagged, and
 * lf_items_public has `where flagged = false`, so the listing disappears from
 * every public read in one step. There is no un-flag path in the app: restoring
 * an item is an officer action, deliberately, because an unflag button anyone can
 * press is not moderation.
 */

import { revalidatePath } from "next/cache";
import { getClient } from "@/lib/lost-found/db";
import { AUTO_FLAG_THRESHOLD, type Result } from "@/lib/lost-found/types";

/**
 * Kept in sync with lf_auto_flag() in 0102.
 *
 * The constant itself lives in lib/lost-found/types.ts: Next rejects any
 * non-async export from a "use server" file, and this one is imported by a
 * client component, so it has to sit somewhere neutral.
 */
export type FlagResult = {
    flagCount: number;
    flagged: boolean;
    /** True when THIS report is what took the listing down. */
    justFlagged: boolean;
};

export async function flagItem(
    itemToken: string,
    reason?: string,
): Promise<Result<FlagResult>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    const user = authData?.user;
    if (!user) {
        return { ok: false, error: "Sign in to report a listing." };
    }

    const { data: item, error: itemError } = await supabase
        .from("lf_items")
        .select("id, owner_id, public_token, flag_count, flagged")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (itemError || !item) {
        return { ok: false, error: "That item could not be found." };
    }
    if (item.owner_id === user.id) {
        return { ok: false, error: "You posted this item." };
    }
    if (item.flagged) {
        return { ok: true, data: { flagCount: item.flag_count, flagged: true, justFlagged: false } };
    }

    const trimmed = reason?.trim().slice(0, 280) || null;

    // The unique (item_id, reporter_id) constraint makes a second report an
    // error rather than a silent double-count. It is caught and reported as
    // "already reported" rather than surfaced as a failure, because the user's
    // intent — flag this — is satisfied.
    const { error: flagError } = await supabase.from("lf_flags").insert({
        item_id: item.id,
        reporter_id: user.id,
        reason: trimmed,
    });

    if (flagError) {
        if (flagError.code === "23505") {
            return {
                ok: true,
                data: { flagCount: item.flag_count, flagged: false, justFlagged: false },
            };
        }
        console.error("[lost-found] flag insert failed:", flagError.message);
        return { ok: false, error: "Could not report this listing. Please try again." };
    }

    // Re-read rather than compute: lf_auto_flag() is a trigger, so the count is
    // only correct after it has run, and the trigger is security-definer. Reading
    // it back is the honest way to report what actually happened.
    const { data: updated } = await supabase
        .from("lf_items")
        .select("flag_count, flagged")
        .eq("id", item.id)
        .maybeSingle();

    revalidatePath("/lost-found");
    revalidatePath(`/lost-found/${itemToken}`);

    return {
        ok: true,
        data: {
            flagCount: updated?.flag_count ?? item.flag_count + 1,
            flagged: updated?.flagged ?? false,
            justFlagged: (updated?.flag_count ?? 0) >= AUTO_FLAG_THRESHOLD && !item.flagged,
        },
    };
}
