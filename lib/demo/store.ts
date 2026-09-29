import type { Report, ReportUpdate, ReportUpdateType } from "@/lib/types";
import { buildSeed, buildTokenMap, DEMO_OFFICER } from "./seed";

/**
 * An in-memory stand-in for Supabase.
 *
 * It lives on globalThis so it survives Fast Refresh in `next dev` — without
 * that, every edit would reset the demo back to the seed and it would look like
 * the buttons do nothing. It is intentionally process-local: two server
 * instances would not share it. That is fine for a demo, and it is called out
 * in SHOW_PLAN.md so nobody mistakes this for persistence.
 */

type DemoState = {
    reports: Report[];
    updates: ReportUpdate[];
    tokens: Record<string, string>;
    seq: number;
};

const globalRef = globalThis as unknown as { __dhaalDemoState?: DemoState };

function fresh(): DemoState {
    const { reports, updates } = buildSeed();
    return { reports, updates, tokens: buildTokenMap(), seq: updates.length };
}

function state(): DemoState {
    if (!globalRef.__dhaalDemoState) {
        globalRef.__dhaalDemoState = fresh();
    }
    return globalRef.__dhaalDemoState;
}

function nextId(prefix: string): string {
    const s = state();
    s.seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${s.seq}`;
}

/* ------------------------------------------------------------------ reads */

export function demoReports(): Report[] {
    return [...state().reports].sort(byQueueOrder);
}

/** Severity first, then age: the order of the queue is the order of the work. */
export function byQueueOrder(a: Report, b: Report): number {
    if (b.severity !== a.severity) return b.severity - a.severity;
    return Date.parse(a.created_at) - Date.parse(b.created_at);
}

export function demoReport(id: string): Report | undefined {
    return state().reports.find((r) => r.id === id);
}

export function demoUpdates(reportId: string, publicOnly = false): ReportUpdate[] {
    return state()
        .updates.filter((u) => u.report_id === reportId)
        .filter((u) => (publicOnly ? u.type !== "note" : true))
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export function demoReportByToken(token: string): Report | undefined {
    const id = state().tokens[token.trim().toUpperCase()];
    return id ? demoReport(id) : undefined;
}

export function demoStats() {
    const reports = state().reports;
    return {
        total: reports.length,
        open: reports.filter((r) => r.status === "OPEN").length,
        inProgress: reports.filter((r) => r.status === "IN_PROGRESS").length,
        resolved: reports.filter((r) => r.status === "RESOLVED").length,
        critical: reports.filter(
            (r) => r.severity >= 9 && r.status !== "RESOLVED"
        ).length,
    };
}

/* ----------------------------------------------------------------- writes */

export type DemoResult = { ok: true } | { ok: false; error: string };

export function claimCase(reportId: string): DemoResult {
    const s = state();
    const report = s.reports.find((r) => r.id === reportId);
    if (!report) return { ok: false, error: "Case not found." };
    if (report.status === "RESOLVED") return { ok: false, error: "Case is already closed." };

    report.officer_id = DEMO_OFFICER.id;
    report.status = "IN_PROGRESS";
    s.updates.push({
        id: nextId("upd"),
        report_id: reportId,
        officer_id: DEMO_OFFICER.id,
        officer_name: DEMO_OFFICER.name,
        type: "progress",
        description: "Case claimed. Work has started.",
        created_at: new Date().toISOString(),
    });
    return { ok: true };
}

export function postCaseUpdate(
    reportId: string,
    type: ReportUpdateType,
    description: string,
    imageUrl?: string
): DemoResult {
    const s = state();
    const report = s.reports.find((r) => r.id === reportId);
    if (!report) return { ok: false, error: "Case not found." };
    if (!description.trim()) return { ok: false, error: "Write something first." };
    if (report.status === "RESOLVED") return { ok: false, error: "Case is already closed." };

    s.updates.push({
        id: nextId("upd"),
        report_id: reportId,
        officer_id: DEMO_OFFICER.id,
        officer_name: DEMO_OFFICER.name,
        type,
        description: description.trim(),
        image_url: imageUrl,
        created_at: new Date().toISOString(),
    });

    if (type === "progress" && report.status === "OPEN") {
        report.status = "IN_PROGRESS";
        report.officer_id = DEMO_OFFICER.id;
    }
    return { ok: true };
}

/**
 * The product rule: a case cannot be closed without proof of work.
 * This is the bug in the live repo (`work-console.tsx` discards the photo and
 * closes the ticket anyway). In the demo it is enforced.
 */
export function resolveCase(
    reportId: string,
    description: string,
    photoDataUrl?: string
): DemoResult {
    if (!photoDataUrl) {
        return { ok: false, error: "A resolution photo is required to close this case." };
    }
    const s = state();
    const report = s.reports.find((r) => r.id === reportId);
    if (!report) return { ok: false, error: "Case not found." };
    if (report.status === "RESOLVED") return { ok: false, error: "Case is already closed." };

    s.updates.push({
        id: nextId("upd"),
        report_id: reportId,
        officer_id: DEMO_OFFICER.id,
        officer_name: DEMO_OFFICER.name,
        type: "resolution",
        description: description.trim() || "Work completed and verified on site.",
        image_url: photoDataUrl,
        created_at: new Date().toISOString(),
    });

    report.status = "RESOLVED";
    report.officer_id = DEMO_OFFICER.id;
    return { ok: true };
}

export function resetDemo(): void {
    globalRef.__dhaalDemoState = fresh();
}
