"use server";

import { createAnonReadClient } from "@/lib/supabase/read";
import type { Report } from "@/lib/types";

/**
 * Public read of a single report. Uses the anon client deliberately: the reports select
 * policy is `using (true)`, so this needs no session.
 *
 * The `if (!supabase) return null` guard this used to carry was dead code — the factory
 * returns a client or throws, it never returns null — and it made a misconfigured
 * deployment look like "report not found" instead of failing loudly.
 */
export async function getReportByIdAction(id: string): Promise<Report | null> {
    const supabase = createAnonReadClient();

    const { data, error } = await supabase
        .from("reports")
        .select("*")
        .eq("id", id)
        .maybeSingle();

    if (error) {
        console.error("Failed to fetch report:", error);
        return null;
    }

    return (data as Report | null) ?? null;
}
