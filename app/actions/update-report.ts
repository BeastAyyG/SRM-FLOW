"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { requireOfficer } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import type { ReportPriority, ReportStatus } from "@/lib/types";

/**
 * These two actions used to build their client from lib/supabase-server.ts — the anon key
 * with persistSession:false — and issue a bare .update().eq('id', reportId) with no
 * authorisation check at all. Together with the old `using (true)` update policy, any caller
 * holding the public anon key could set any complaint to RESOLVED.
 *
 * They now run as the caller and require an officer role. The .select('id') matters as much
 * as the guard: RLS rejects a write silently, so without it a blocked update is
 * indistinguishable from a committed one and the action would report success.
 */
export async function updateReportStatusAction(
    reportId: string,
    status: ReportStatus
): Promise<ActionResult<ReportStatus>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase
        .from("reports")
        .update({ status })
        .eq("id", reportId)
        .select("id");

    if (error) {
        console.error("Error updating status:", error);
        return fail("db", error.message);
    }
    if (!data || data.length === 0) {
        return fail("rls_blocked", "No report was updated.");
    }

    revalidatePath("/officer");
    revalidatePath("/");
    return ok(status);
}

export async function updateReportPriorityAction(
    reportId: string,
    priority: ReportPriority
): Promise<ActionResult<ReportPriority>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase
        .from("reports")
        .update({ priority })
        .eq("id", reportId)
        .select("id");

    if (error) {
        console.error("Error updating priority:", error);
        return fail("db", error.message);
    }
    if (!data || data.length === 0) {
        return fail("rls_blocked", "No report was updated.");
    }

    revalidatePath("/officer");
    return ok(priority);
}
