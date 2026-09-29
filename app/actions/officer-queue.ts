"use server";

/**
 * The officer's work queue.
 *
 * A SEPARATE FILE FROM officer.ts ON PURPOSE. That file's only "get me work"
 * entry point is getNearbyReportsForOfficer(lat, lng, radiusKm), which is
 * fundamentally wrong for this campus and cannot be reused:
 *
 *   * it needs the browser to hand over GPS coordinates, so the page is gated
 *     on navigator.geolocation and renders a dead end when the officer denies
 *     it (app/officer/nearby/page.tsx:70-88);
 *   * a 5km radius from wherever one person happens to be standing hides most
 *     of a campus that is a few hundred metres across — and hides it silently,
 *     because "no reports nearby" looks like "no reports";
 *   * it sorts by created_at descending, so the most recent complaint is on
 *     top regardless of whether it is a burst pipe or a broken fan.
 *
 * The work is the whole open queue, ordered by severity and then by age. Nothing
 * here assumes how many people work it, and nothing here decides who should:
 * routing a complaint to the officer responsible for its category or venue is being
 * built separately, and when it lands it belongs in a filter on top of this read,
 * not baked into it. Until then the honest surface is everything that is open,
 * worst first — a queue you can only see a slice of is how a severity-9 hazard sits
 * unworked because nobody thought it was theirs.
 *
 * It also never joins public.users. That table is empty today (nothing anywhere
 * creates a row — the fixes branch owns that as F11), so an officer page that
 * resolved an officer through it would break for everybody. This reads `reports`
 * directly and is therefore unaffected.
 */

import { createClient } from "@/lib/supabase-server";
import type { Report } from "@/lib/types";

/**
 * Cap. Deliberately finite, and deliberately generous, because a truncation here
 * would be a lie about the backlog rather than a perf guard: if the queue can only
 * show 200 and there are 400, the page has hidden 200 complaints.
 */
const QUEUE_LIMIT = 200;

export type QueueResult = {
    reports: Report[];
    /**
     * True when the queue could not be read. The page renders an empty state
     * with the reason rather than throwing, because a crash on the officer's
     * only working surface is worse than an empty one.
     */
    degraded: boolean;
    reason?: string;
};

export async function getOfficerQueue(): Promise<QueueResult> {
    try {
        const supabase = createClient();

        const { data, error } = await supabase
            .from("reports")
            .select("*")
            .neq("status", "RESOLVED")
            // Severity first: the ordering IS the triage, and a severity-9
            // electrical hazard must outrank a fortnight-old complaint about a
            // broken fan whoever ends up owning it.
            .order("severity", { ascending: false })
            // Then oldest first, so two reports of equal severity are worked in
            // the order they were reported rather than the order they were
            // noticed. "Age descending" means oldest has waited longest.
            .order("created_at", { ascending: true })
            .limit(QUEUE_LIMIT);

        if (error) {
            console.error("[officer-queue] read failed:", error.message);
            return { reports: [], degraded: true, reason: error.message };
        }

        return { reports: (data ?? []) as Report[], degraded: false };
    } catch (error) {
        // createClient() throws when the Supabase env vars are absent, which is
        // the case in any environment without credentials. Not a crash.
        console.error("[officer-queue] unavailable:", (error as Error).message);
        return { reports: [], degraded: true, reason: (error as Error).message };
    }
}
