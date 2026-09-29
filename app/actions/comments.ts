"use server";

import { createAnonReadClient } from "@/lib/supabase/read";
import { createServerSupabase } from "@/lib/supabase/server";
import { requireUser } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";

export interface Comment {
    id: string;
    report_id: string;
    user_id: string | null;
    user_name: string;
    content: string;
    created_at: string;
}

const COMMENT_COLUMNS = "id, report_id, user_id, user_name, content, created_at";
const MAX_COMMENT_CHARS = 500;
const COMMENTS_PER_REPORT = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fallback for an account whose public.users row has no name, which 0004 permits. */
const DISPLAY_NAME_FALLBACK = "Resident";

/**
 * The read path is public, so it uses the anon client deliberately: comments' select policy
 * is `using (true)` (0001). It used to return an in-memory array of two fabricated comments
 * that no database could ever contain, and a newly posted comment went into that array, so
 * it vanished on the next page load.
 */
export async function getCommentsAction(reportId: string): Promise<ActionResult<Comment[]>> {
    if (!UUID_PATTERN.test(reportId)) {
        return fail("validation", "That report does not exist.");
    }

    const supabase = createAnonReadClient();

    const { data, error } = await supabase
        .from("comments")
        .select(COMMENT_COLUMNS)
        .eq("report_id", reportId)
        .order("created_at", { ascending: true })
        .limit(COMMENTS_PER_REPORT);

    if (error) {
        console.error("Error fetching comments:", error);
        return fail("db", error.message);
    }

    return ok((data ?? []) as Comment[]);
}

/**
 * Posts a comment as its author.
 *
 * Three things were wrong here. The insert wrote `user_id: "anonymous"`, which is not a uuid
 * and so could never have reached `comments.user_id references users(id)`; the display name
 * came straight from FormData, letting anyone sign as anyone; and the whole file was a mock
 * store. Authorisation is enforced here rather than relying on middleware — Next dispatches a
 * server action by action id, never by path, so middleware.ts does not run for it. The
 * matching `with check ( user_id = auth.uid() )` policy in 0007 backs this up in the database.
 */
export async function addCommentAction(formData: FormData): Promise<ActionResult<Comment>> {
    const reportId = (formData.get("reportId") as string) ?? "";
    const content = ((formData.get("content") as string) ?? "").trim();

    if (!UUID_PATTERN.test(reportId)) {
        return fail("validation", "That report does not exist.");
    }
    if (!content) {
        return fail("validation", "Write something first.");
    }
    if (content.length > MAX_COMMENT_CHARS) {
        return fail("validation", `Keep comments under ${MAX_COMMENT_CHARS} characters.`);
    }

    const principal = await requireUser();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();

    // The author's own row is readable under "Users can read own data" (auth.uid() = id),
    // so the name is taken from the profile and never from the request body.
    const { data: profile } = await supabase
        .from("users")
        .select("name")
        .eq("id", principal.data.id)
        .maybeSingle();

    const authorName = ((profile?.name as string | null) ?? "").trim() || DISPLAY_NAME_FALLBACK;

    const { data, error } = await supabase
        .from("comments")
        .insert({
            report_id: reportId,
            user_id: principal.data.id,
            user_name: authorName,
            content,
        })
        .select(COMMENT_COLUMNS)
        .maybeSingle();

    if (error) {
        console.error("Error posting comment:", error);
        return fail("db", error.message);
    }
    if (!data) {
        return fail("rls_blocked", "Your comment was not posted.");
    }

    return ok(data as Comment);
}
