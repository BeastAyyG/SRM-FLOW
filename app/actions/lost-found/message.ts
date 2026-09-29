"use server";

/**
 * Private messages between the person who posted an item and the people
 * claiming or flagging it.
 *
 * Ported from lostlink's Message model, and the reason it exists is worth
 * keeping in mind: `contact` is nullable and never publicly readable, so a
 * listing does not have to publish a phone number. Conversation happens here
 * instead, which means the platform can be used by someone who does not want
 * their number visible — and it means the officer has a record when a handover
 * goes wrong.
 *
 * RLS in 0102 is point-to-point: sender or recipient, nothing else.
 */

import { getClient } from "@/lib/lost-found/db";
import type { Result } from "@/lib/lost-found/types";

export type Message = {
    id: string;
    item_id: string;
    sender_id: string | null;
    recipient_id: string | null;
    body: string;
    is_read: boolean;
    created_at: string;
};

const MAX_BODY = 1000;

export async function sendMessage(
    itemToken: string,
    recipientId: string,
    body: string,
): Promise<Result<Message>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    const user = authData?.user;
    if (!user) {
        return { ok: false, error: "Sign in to send a message." };
    }

    const trimmed = body?.trim() ?? "";
    if (trimmed.length < 1) {
        return { ok: false, error: "Write something first." };
    }
    if (trimmed.length > MAX_BODY) {
        return { ok: false, error: `Keep messages under ${MAX_BODY} characters.` };
    }
    if (recipientId === user.id) {
        return { ok: false, error: "You cannot message yourself." };
    }

    const { data: item, error: itemError } = await supabase
        .from("lf_items")
        .select("id, owner_id")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (itemError || !item) {
        return { ok: false, error: "That item could not be found." };
    }

    // Messages route to the person who posted the item, or to the claimant who
    // opened a live claim. Arbitrary recipients are refused: this is not an open
    // messaging system, it is a handover channel.
    const { data: claim } = await supabase
        .from("lf_claims")
        .select("id")
        .eq("item_id", item.id)
        .eq("status", "submitted")
        .limit(1);

    const mayMessage =
        item.owner_id === recipientId || (claim && claim.length > 0 && recipientId === user.id);

    if (!mayMessage) {
        return { ok: false, error: "That item could not be found." };
    }

    const { data: message, error } = await supabase
        .from("lf_messages")
        .insert({
            item_id: item.id,
            sender_id: user.id,
            recipient_id: recipientId,
            body: trimmed,
        })
        .select("*")
        .single();

    if (error || !message) {
        console.error("[lost-found] message insert failed:", error?.message);
        return { ok: false, error: "Could not send the message. Please try again." };
    }

    return { ok: true, data: message as Message };
}

/**
 * The caller's own thread for one item.
 *
 * Read straight from lf_messages under its RLS policy rather than filtered in
 * application code — the policy already guarantees only the two participants can
 * see a row, so filtering again here would be a second, weaker copy of the same
 * rule.
 */
export async function getThread(itemToken: string): Promise<Result<Message[]>> {
    const supabase = getClient();

    const { data: authData } = await supabase.auth.getUser();
    if (!authData?.user) {
        return { ok: false, error: "Sign in to read messages." };
    }

    const { data: item, error: itemError } = await supabase
        .from("lf_items")
        .select("id")
        .eq("public_token", itemToken)
        .maybeSingle();

    if (itemError || !item) {
        return { ok: false, error: "That item could not be found." };
    }

    const { data, error } = await supabase
        .from("lf_messages")
        .select("*")
        .eq("item_id", item.id)
        .order("created_at");

    if (error) {
        // An RLS denial surfaces here as an error. The honest reading is "you
        // are not a participant", not "the system is broken".
        return { ok: false, error: "You do not have access to these messages." };
    }

    return { ok: true, data: (data ?? []) as Message[] };
}
