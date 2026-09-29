"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { requireUser } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The counter to render, and whether this caller had already seconded the report. */
export type UpvoteState = {
    upvotes: number;
    alreadyVoted: boolean;
};

/**
 * Seconds a complaint.
 *
 * reports.upvotes existed in the schema but was only ever rendered: the button in
 * components/feed/social-actions.tsx held local state beside a
 * `// TODO: Call API to persist upvote`, so every vote was lost on reload.
 *
 * The write goes through upvote_report() in migration 0011 rather than an UPDATE on reports.
 * That is not stylistic: the policy that once made voting possible was
 * `on reports for update using (true)`, and Postgres cannot scope an update policy to one
 * column, so the only way to let a citizen vote without also letting them close complaints is
 * a definer function that touches one column. 0011 narrowed it further — the vote is recorded
 * per user, so a second tap returns the same total instead of counting twice, and it requires
 * a session, which the counter's previous form did not.
 */
export async function upvoteReportAction(reportId: string): Promise<ActionResult<UpvoteState>> {
    if (!UUID_PATTERN.test(reportId)) {
        return fail("validation", "That report does not exist.");
    }

    // Self-authorised: middleware.ts never sees a server action, and 0011 also refuses an
    // empty auth.uid() inside the function itself.
    const principal = await requireUser();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase.rpc("upvote_report", { p_report_id: reportId });

    if (error) {
        console.error("Error upvoting report:", error);
        return fail("db", error.message);
    }

    const state = data as Partial<UpvoteState> | null;
    if (!state || typeof state.upvotes !== "number") {
        return fail("db", "Your vote was not recorded.");
    }

    revalidatePath("/");

    return ok({ upvotes: state.upvotes, alreadyVoted: Boolean(state.alreadyVoted) });
}
