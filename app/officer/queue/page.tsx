import Link from "next/link";
import { AlertTriangle, ArrowLeft, CalendarClock, CheckCircle2, ListTodo } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { demoReports, demoStats } from "@/lib/demo/store";
import { getOfficerQueue } from "@/app/actions/officer-queue";
import { getMyRoutedQueue } from "@/app/actions/routing";
import { parseQueueScope, type QueueScope } from "@/lib/routing/order";
import type { RoutedQueueRow } from "@/lib/routing/rows";
import QueueTable from "./queue-table";
import type { Report, ReportStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export const metadata = { title: "Complaint queue" };

/**
 * The officer's working surface — one page, two data sources, one flag.
 *
 * WHAT THIS PAGE IS. Every complaint that is not closed, worst first, worked from
 * the top. It is deliberately not a map and not a radius: app/officer/nearby gates
 * the whole screen on `navigator.geolocation` and renders a dead end when that is
 * refused, which hides the far side of campus behind a permission prompt nobody
 * chose. Here the ordering does the triage.
 *
 * WHO WORKS IT is now this page's business, one scope at a time. Complaints route
 * to the officer responsible for their category and venue, so the table offers
 * `mine`, `unrouted` and `all`, and `all` is the default precisely because it is
 * what this page showed before routing existed. A per-officer queue is a queue
 * that can hide a case the map forgot, which is the failure the unrouted scope is
 * there to make visible instead of inferable.
 *
 * The scope is a query parameter rather than client state because it changes which
 * rows the SERVER reads, and a link is honest about that: it is shareable, it
 * survives a reload, and the browser's back button works on it. In demo mode the
 * scope control is not offered at all — the seeded store has no routing in it, and
 * a demo that appears to route complaints between people who are not there is the
 * one demonstration this module cannot be.
 *
 * DEMO VERSUS LIVE. Demo renders the seeded in-memory store and keeps its banner
 * on screen on every demo surface, because the one unforgivable thing a demo can do
 * is be believed. Live reads `getOfficerQueue()`, which degrades to an empty state
 * with a reason rather than throwing — this is the officer's only working surface,
 * and a crash there is worse than an honest blank. `getMyRoutedQueue()` degrades the
 * same way, so a project without 0110-0113 applied still shows the whole queue.
 *
 * The `Resolved` card appears only in demo mode. The live query asks for what is
 * outstanding, so a resolved count read off it would be a zero that is not true.
 */

function StatCard({
    label,
    value,
    icon: Icon,
    tone,
    hint,
}: {
    label: string;
    value: number;
    icon: typeof AlertTriangle;
    tone: string;
    hint: string;
}) {
    return (
        <GlassCard hover={false} className="flex items-center gap-3 !p-4">
            <span
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-md)] ${tone}`}
                aria-hidden="true"
            >
                <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
                <p className="text-2xl font-bold leading-none tracking-tight tabular-nums text-[var(--text-primary)]">
                    {value}
                </p>
                <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                    {label}
                </p>
                <p className="sr-only">{hint}</p>
            </div>
        </GlassCard>
    );
}

/**
 * One routed queue row as a `Report`, for the one table.
 *
 * Deliberately not a full row: `get_my_routed_queue()` returns the columns the
 * queue actually shows, and inventing `lat`/`lng` for a card that never draws a
 * map is how a screen ends up trusting a number nobody read out of the database.
 * The zeros are typed-but-untrue, so they are set to 0 and the component is fed
 * only what the read returned.
 */
function routedToReport(row: RoutedQueueRow): Report {
    return {
        id: row.report_id,
        user_id: "",
        category: row.category,
        severity: row.severity,
        description: row.description ?? "",
        lat: 0,
        lng: 0,
        image_url: row.image_url ?? "",
        status: row.status as ReportStatus,
        venue: row.venue ?? null,
        upvotes: 0,
        created_at: row.report_created_at,
    };
}

export default async function OfficerQueuePage({
    searchParams,
}: {
    searchParams: Promise<{ scope?: string }>;
}) {
    const { scope: scopeParam } = await searchParams;
    const scope = parseQueueScope(scopeParam);

    let reports: Report[];
    /** What the stat cards count: always the whole outstanding list, never the scope. */
    let statsReports: Report[];
    let degraded = false;
    let reason: string | undefined;
    let resolvedCount: number | null = null;

    // Scope counts for the control. `null` means "this scope is not available",
    // which is rendered as a disabled control with a reason rather than as a zero
    // — a zero in a tab is a claim that the answer is "none", and a read that
    // failed cannot make that claim.
    let scopeCounts: Record<QueueScope, number | null> | null = null;

    if (DEMO_MODE) {
        reports = demoReports();
        statsReports = reports;
        resolvedCount = demoStats().resolved;
    } else {
        const [queue, routedResult] = await Promise.all([getOfficerQueue(), getMyRoutedQueue()]);

        /**
         * A refused routed read is a degraded `mine`, not an empty one. No session,
         * no officer role, or 0113 not applied all arrive here, and an officer shown
         * an empty "Mine" would read it as "nothing is yours" — the one misreading
         * this control exists to prevent. The whole queue still renders, because the
         * routed read is an addition to this page and never a dependency of it.
         */
        const routed = routedResult.ok
            ? routedResult.data
            : { rows: [], degraded: true, reason: routedResult.error };

        // The full list drives the stat cards no matter which scope is showing, so
        // "3 critical" never quietly becomes "3 critical in the slice you happen to
        // be looking at".
        const all = queue.reports;
        const mine = routed.rows.map(routedToReport);
        const unrouted = all.filter((report) => !report.officer_id);

        scopeCounts = {
            all: all.length,
            mine: routed.degraded ? null : routed.rows.length,
            unrouted: queue.degraded ? null : unrouted.length,
        };

        if (scope === "mine") {
            reports = mine;
            degraded = routed.degraded;
            reason = routed.reason;
        } else if (scope === "unrouted") {
            reports = unrouted;
            degraded = queue.degraded;
            reason = queue.reason;
        } else {
            reports = all;
            degraded = queue.degraded;
            reason = queue.reason;
        }

        statsReports = all;
    }

    const open = statsReports.filter((report) => report.status === "OPEN").length;
    const inProgress = statsReports.filter((report) => report.status === "IN_PROGRESS").length;
    const critical = statsReports.filter(
        (report) => report.severity >= 9 && report.status !== "RESOLVED",
    ).length;

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 px-2 py-1.5 -ml-2 rounded-lg text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] hover:no-underline"
                    >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        Citizen view
                    </Link>
                    <h1 className="mt-2 text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                        Complaint queue
                    </h1>
                    <p className="mt-1 text-sm text-[var(--text-muted)]">
                        Every complaint on campus that is not closed, worst first. The order is the
                        triage: a severity-9 hazard waits behind nothing.
                    </p>
                </div>

                {DEMO_MODE ? (
                    <span
                        role="status"
                        className="self-start rounded-full border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
                    >
                        {DEMO_BANNER}
                    </span>
                ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                    label="Open"
                    value={open}
                    icon={ListTodo}
                    tone="bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                    hint="Complaints filed and not yet started"
                />
                <StatCard
                    label="In progress"
                    value={inProgress}
                    icon={CalendarClock}
                    tone="bg-[var(--info-bg)] text-[var(--info)]"
                    hint="Complaints somebody has started work on"
                />
                <StatCard
                    label="Critical"
                    value={critical}
                    icon={AlertTriangle}
                    tone="bg-[var(--error-bg)] text-[var(--brand-lighter)]"
                    hint="Not closed, at severity 9 or above"
                />
                {resolvedCount !== null ? (
                    <StatCard
                        label="Resolved"
                        value={resolvedCount}
                        icon={CheckCircle2}
                        tone="bg-[var(--success-bg)] text-[var(--cta-light)]"
                        hint="Closed, each one with a photo of the finished work"
                    />
                ) : (
                    <div className="flex items-center rounded-[var(--radius-lg)] border border-dashed border-[var(--glass-border)] p-4 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                        Closed cases are not in this view — it lists what is outstanding.
                    </div>
                )}
            </div>

            <QueueTable
                reports={reports}
                mode={DEMO_MODE ? "demo" : "live"}
                degraded={degraded}
                reason={reason}
                scope={DEMO_MODE ? "all" : scope}
                scopeCounts={DEMO_MODE ? null : scopeCounts}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--glass-border)] pt-4 text-xs">
                {DEMO_MODE ? (
                    /**
                     * The follow-up calendar reads `report_sla`, which only exists
                     * once the migrations are applied to a real project. A demo that
                     * links to a page which can only say "could not be loaded" is
                     * how a demo comes to look broken rather than demonstrative —
                     * the same reason /officer and /officer/nearby redirect here.
                     */
                    <p className="text-[var(--text-subtle)]">
                        The follow-up calendar and the SLA deadlines need the live database, so they
                        are not part of this demo.
                    </p>
                ) : (
                    <Link
                        href="/officer/schedule"
                        className="text-[var(--text-muted)] underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
                    >
                        What is due, and what is overdue
                    </Link>
                )}
                <Link
                    href="/officer/disputes"
                    className="text-[var(--text-muted)] underline-offset-4 transition-[color] duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    Disputes waiting a decision, and the credit held against them
                </Link>
                <Link
                    href="/"
                    className="text-[var(--text-subtle)] underline-offset-4 hover:text-[var(--text-muted)] hover:underline"
                >
                    Leave the officer view
                </Link>
            </div>
        </div>
    );
}
