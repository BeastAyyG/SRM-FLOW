'use server'

import { createServerSupabase } from "@/lib/supabase/server";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import type { ReportUpdate } from "@/lib/types";

/**
 * Public viewing of a complaint's official updates. No caller authentication is required —
 * that is intentional — but the filtering is no longer done here.
 *
 * This used to select from report_updates with no `type` filter and rely on a policy that
 * read `for select using (true)`, while components/officer/work-console.tsx:70-79 lets an
 * officer file type='note'. Internal notes were therefore published on every public report
 * page. They are now excluded twice over: by the policy in 0008, and by the
 * report_updates_public view in 0010, which is what this reads.
 *
 * The view also resolves the officer's name and avatar. The previous version joined
 * `users:officer_id (name, avatar_url)`, and because the users read policy is
 * `using (auth.uid() = id)` that join returned null for every anonymous visitor, so the UI
 * silently fell back to the string 'Officer' for everyone.
 */
export async function getPublicReportUpdates(reportId: string): Promise<ActionResult<ReportUpdate[]>> {
    const supabase = await createServerSupabase();

    const { data, error } = await supabase
        .from('report_updates_public')
        .select('*')
        .eq('report_id', reportId)
        .order('created_at', { ascending: true });

    if (error) {
        console.error("Error fetching updates:", error);
        return fail('db', error.message);
    }

    return ok((data ?? []) as ReportUpdate[]);
}
