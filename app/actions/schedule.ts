"use server";

/**
 * The follow-up calendar's data.
 *
 * Reads `reports` (joined to report_sla where a row exists) and never touches
 * public.users — it is empty today, and a schedule that resolved an officer
 * through it would be blank for everybody.
 *
 * Everything that could throw is caught and returned as an empty, flagged
 * result. The schedule is the officer's surface; a crash there is worse than an
 * empty month, because it takes away the only place overdue work is visible.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase-server";
import {
    dueAt as computeDueAt,
    slaState,
    type SlaState,
} from "@/lib/sla";

/** One report with its commitment attached. */
export type ScheduleEntry = {
    reportId: string;
    category: string;
    severity: number;
    location: string | null;
    createdAt: string;
    dueAt: string;
    followUpAt: string | null;
    resolvedAt: string | null;
    escalationLevel: number;
    state: SlaState;
};

export type ScheduleResult = {
    entries: ScheduleEntry[];
    degraded: boolean;
    reason?: string;
};

type ReportRow = {
    id: string;
    category: string;
    severity: number;
    location: string | null;
    status: string;
    created_at: string;
};

type SlaRow = {
    report_id: string;
    due_at: string;
    follow_up_at: string | null;
    resolved_at: string | null;
    escalation_level: number;
};

/**
 * Reports due or followed up inside a window.
 *
 * The window is applied in JavaScript rather than SQL because report_sla may
 * not exist yet: a report with no SLA row still has a computable deadline, and
 * filtering in SQL on a table that is empty would silently return nothing.
 * That is the honest failure mode for a project with no migration runner.
 */
export async function getScheduleWindow(from: Date, to: Date): Promise<ScheduleResult> {
    const loaded = await loadEntries();
    if (loaded.degraded) return loaded;

    const entries = loaded.entries.filter((entry) => {
        const due = Date.parse(entry.dueAt);
        const followUp = entry.followUpAt ? Date.parse(entry.followUpAt) : null;
        const inFrom = (value: number) => value >= from.getTime() && value <= to.getTime();
        return inFrom(due) || (followUp !== null && inFrom(followUp));
    });

    return { entries, degraded: false };
}

/**
 * Everything past its deadline and not closed.
 *
 * This is the list the escalation limitation is about: nothing pushes these at
 * the officer, so this is where they surface — on open.
 */
export async function getOverdueQueue(): Promise<ScheduleResult> {
    const loaded = await loadEntries();
    if (loaded.degraded) return loaded;

    return {
        entries: loaded.entries.filter((entry) => entry.state === "overdue"),
        degraded: false,
    };
}

/**
 * The officer's own schedule, scoped through report_assignments.
 *
 * NOT wired to a login yet, and that is deliberate rather than unfinished:
 * nothing creates a public.users row, so no session can have an officer role,
 * so `auth.uid()` has nothing meaningful to scope against. Falling back to the
 * full list keeps the page useful instead of empty. When the fixes branch
 * lands F11 this becomes a real filter — the shape already allows it.
 */
export async function getMySchedule(): Promise<ScheduleResult> {
    return loadEntries();
}

/**
 * Raise the escalation level of anything overdue, then revalidate.
 *
 * Called from the schedule page, because there is no cron in this app. The SQL
 * function is monotonic — it only ever raises a level — so calling it on every
 * render cannot oscillate. The cost of that design is written down in 0101 §5:
 * if nobody opens the page, nothing escalates.
 */
export async function escalateOverdue(): Promise<{ ok: true; touched: number } | { ok: false }> {
    try {
        const supabase = createClient();
        const { data, error } = await supabase.rpc("lf_escalate_overdue");

        if (error) {
            // Missing function is the expected case before 0101 is applied.
            // Not an error worth surfacing to the officer.
            console.warn("[schedule] escalation skipped:", error.message);
            return { ok: false };
        }

        const touched = typeof data === "number" ? data : 0;
        if (touched > 0) revalidatePath("/officer/schedule");
        return { ok: true, touched };
    } catch (error) {
        console.warn("[schedule] escalation unavailable:", (error as Error).message);
        return { ok: false };
    }
}

/**
 * Load every open report and attach its commitment.
 *
 * report_sla is read separately and joined here, so a missing table degrades to
 * "deadline computed from severity" rather than failing the page.
 */
async function loadEntries(): Promise<ScheduleResult> {
    try {
        const supabase = createClient();

        const { data, error } = await supabase
            .from("reports")
            .select("id, category, severity, location, status, created_at")
            .neq("status", "RESOLVED")
            .order("severity", { ascending: false })
            .order("created_at", { ascending: true })
            .limit(200);

        if (error) {
            console.error("[schedule] report read failed:", error.message);
            return { entries: [], degraded: true, reason: error.message };
        }

        const reports = (data ?? []) as ReportRow[];
        if (reports.length === 0) return { entries: [], degraded: false };

        const slaByReport = new Map<string, SlaRow>();
        const { data: slaRows, error: slaError } = await supabase
            .from("report_sla")
            .select("report_id, due_at, follow_up_at, resolved_at, escalation_level")
            .in(
                "report_id",
                reports.map((report) => report.id),
            );

        if (slaError) {
            // Expected until 0101 is applied. Deadlines are then computed from
            // severity, which is the same arithmetic the trigger would have
            // performed at insert time.
            console.warn("[schedule] no SLA rows available:", slaError.message);
        }

        for (const row of (slaRows ?? []) as SlaRow[]) {
            slaByReport.set(row.report_id, row);
        }

        const now = new Date();
        const entries: ScheduleEntry[] = reports.map((report) => {
            const sla = slaByReport.get(report.id);
            const due = sla?.due_at ?? computeDueAt(report.created_at, report.severity).toISOString();

            return {
                reportId: report.id,
                category: report.category,
                severity: report.severity,
                location: report.location,
                createdAt: report.created_at,
                dueAt: due,
                followUpAt: sla?.follow_up_at ?? null,
                resolvedAt: sla?.resolved_at ?? null,
                escalationLevel: sla?.escalation_level ?? 0,
                state: slaState(report.created_at, due, sla?.resolved_at ?? null, now),
            };
        });

        return { entries, degraded: false };
    } catch (error) {
        // createClient() throws when Supabase env vars are absent.
        console.error("[schedule] unavailable:", (error as Error).message);
        return { entries: [], degraded: true, reason: (error as Error).message };
    }
}
