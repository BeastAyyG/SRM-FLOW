import Link from "next/link";
import { AlertTriangle, ArrowLeft, CalendarClock, CheckCircle2, ListTodo } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { demoReports, demoStats } from "@/lib/demo/store";
import { getOfficerQueue } from "@/app/actions/officer-queue";
import QueueTable from "./queue-table";
import type { Report } from "@/lib/types";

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
 * WHO WORKS IT is not this page's business, and the copy says so without claiming
 * anything about headcount. Complaints route to the officer responsible for their
 * category or venue, and per-officer queues arrive with that routing — this screen
 * shows the work, ordered by what it costs the campus, and never asserts how many
 * people are supposed to be reading it.
 *
 * DEMO VERSUS LIVE. Demo renders the seeded in-memory store and keeps its banner
 * on screen on every demo surface, because the one unforgivable thing a demo can do
 * is be believed. Live reads `getOfficerQueue()`, which degrades to an empty state
 * with a reason rather than throwing — this is the officer's only working surface,
 * and a crash there is worse than an honest blank.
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

export default async function OfficerQueuePage() {
    let reports: Report[];
    let degraded = false;
    let reason: string | undefined;
    let resolvedCount: number | null = null;

    if (DEMO_MODE) {
        reports = demoReports();
        resolvedCount = demoStats().resolved;
    } else {
        const queue = await getOfficerQueue();
        reports = queue.reports;
        degraded = queue.degraded;
        reason = queue.reason;
    }

    const open = reports.filter((report) => report.status === "OPEN").length;
    const inProgress = reports.filter((report) => report.status === "IN_PROGRESS").length;
    const critical = reports.filter(
        (report) => report.severity >= 9 && report.status !== "RESOLVED",
    ).length;

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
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

            <QueueTable reports={reports} mode={DEMO_MODE ? "demo" : "live"} degraded={degraded} reason={reason} />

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
