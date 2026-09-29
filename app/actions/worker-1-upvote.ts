"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { fail, ok, type ActionResult } from "@/lib/action-result";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * reports.upvotes existed in the schema but was only ever rendered — the button in
 * components/feed/social-actions.tsx held local state with a
 * `// TODO: Call API to persist upvote` beside it.
 *
 * The write goes through the upvote_report() definer function added in migration 0006
 * rather than an UPDATE on reports. That is not a stylistic choice: the policy that made
 * voting possible was `on reports for update using (true)`, and Postgres cannot restrict a
 * policy to a single column, so the only way to let the public vote without also letting it
 * close complaints is to give the vote its own function that touches one column.
 *
 * Deliberately usable while signed out — anonymous reporting is the product, and a vote is
 * the lowest-stakes write in the app. There is no per-user dedupe, so the count is
 * inflatable; that is recorded as a known limitation in 0006 rather than hidden.
 */
export async function upvoteReportAction(reportId: string): Promise<ActionResult<number>> {
    if (!UUID_PATTERN.test(reportId)) {
        return fail("validation", "That report does not exist.");
    }

    const supabase = await createServerSupabase();
    const { data, error } = await supabase.rpc("upvote_report", { p_report_id: reportId });

    if (error) {
        console.error("Error upvoting report:", error);
        return fail("db", error.message);
    }

    revalidatePath("/");
    return ok(Number(data ?? 0));
}
