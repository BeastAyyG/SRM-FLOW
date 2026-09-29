"use server";

/**
 * Rotate a tracking token: kill the presented code, hand back a new one.
 *
 * WHY THE HOLDER MAY DO THIS AT ALL. A tracking token is a capability, and the
 * party holding it is the party controlling it — there is no account to check
 * against, because the reporter never needed one. That is also the product
 * reason the operation exists: a citizen who pasted their link into a group chat
 * and regrets it must be able to make that link stop answering, immediately,
 * without contacting anyone. `report_token_rotate` revokes the presented row
 * first and only then mints, so a leaked code dies in the same call that
 * replaces it.
 *
 * The old row is kept with `revoked_at` set rather than deleted: a count of
 * revocations is a signal about how often links are being shared, and an audit
 * trail you delete is not one.
 *
 * Same authorisation mechanism as the read path, for the same reason — RLS
 * cannot see a query parameter, so the token is checked inside a `security
 * definer` function, in supabase/migrations/0100_report_tracking_tokens.sql §4.
 *
 * Returns null for an unknown, malformed or already-revoked token: one answer,
 * never a detail that would confirm the code was once real.
 */

import { createClient } from "@/lib/supabase-server";
import { INVALID_MESSAGES, parseTrackingToken } from "@/lib/tracking";

export type RotateOutcome =
    | { readonly ok: true; readonly token: string }
    | { readonly ok: false; readonly reason: "invalid" | "not_found" | "unavailable"; detail: string };

const UNAVAILABLE = "Rotation is not reachable right now. Try again shortly.";

export async function revokeTrackingToken(token: string): Promise<RotateOutcome> {
    const parsed = parseTrackingToken(token);

    if (!parsed.ok) {
        return { ok: false, reason: "invalid", detail: INVALID_MESSAGES[parsed.reason] };
    }

    try {
        const supabase = createClient();

        const { data, error } = await supabase.rpc("report_token_rotate", {
            p_token: parsed.token,
        });

        if (error) {
            console.error("[track] rotate failed:", error.message);
            return { ok: false, reason: "unavailable", detail: UNAVAILABLE };
        }

        // A definer scalar function returning null arrives as data: null. Both
        // that and an empty string mean "the presented code is not live".
        if (typeof data !== "string" || data.length === 0) {
            return {
                ok: false,
                reason: "not_found",
                detail: "That code is not live, so there is nothing to replace.",
            };
        }

        return { ok: true, token: data };
    } catch (error) {
        console.error("[track] rotate unavailable:", (error as Error).message);
        return { ok: false, reason: "unavailable", detail: UNAVAILABLE };
    }
}
