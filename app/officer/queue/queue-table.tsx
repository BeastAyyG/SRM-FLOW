"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowUpDown, Hand, ListChecks, Search } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { claimCaseAction } from "@/app/actions/demo";
import { CAMPUS_CATEGORIES } from "@/lib/campus";
import { formatAge, severityClasses, severityLabel, statusClasses, statusLabel } from "@/lib/display";
import type { Report, ReportStatus } from "@/lib/types";

/**
 * The officer's queue. THE ONE TABLE — both modes, one component.
 *
 * There were two: this one (design tokens, `CAMPUS_CATEGORIES`, degrading empty
 * states, no row actions) and `components/officer/queue-table.tsx` (status tabs,
 * a sort toggle, age, a severity chip, a claim button, and a hand-picked `slate-*`
 * palette). The affordances were the better half of the demo file and the tokens
 * were the better half of this one, so they are now one file and the demo's
 * palette is gone. Two tables of the same data that look different is how a demo
 * stops being evidence for the real product.
 *
 * `mode` is the only branch, and it is a branch about DATA, not about looks:
 *
 *   demo — the row action is real. `claimCaseAction` mutates the seeded store and
 *          the page re-renders, so a walkthrough can be driven end to end with no
 *          credentials. The banner on the page says the data is seeded.
 *   live — the row action is a link to the case. Claiming and assignment arrive
 *          with routing, which is being built on `main` and is deliberately not
 *          guessed at here: a claim button that assigns work to the wrong officer
 *          is worse than no button.
 *
 * NO GEOLOCATION in this subtree. That is the load-bearing difference from
 * app/officer/nearby: this never asks where the reader is, so it cannot render a
 * dead end when they say no, and it cannot hide complaints on the far side of
 * campus inside a radius nobody chose.
 *
 * Ordering is severity then age because a queue is worked top-down — not because
 * of how many people work it.
 */

type SortKey = "severity" | "newest";
type StatusTab = ReportStatus | "ALL";

const STATUS_TABS: ReadonlyArray<{ value: StatusTab; label: string }> = [
    { value: "ALL", label: "All" },
    { value: "OPEN", label: "Open" },
    { value: "IN_PROGRESS", label: "In progress" },
    { value: "RESOLVED", label: "Resolved" },
];

/**
 * Severity first, then oldest. Two reports of the same severity are meted out in
 * the order they were reported, not the order they were noticed.
 */
function byWorstFirst(a: Report, b: Report): number {
    if (b.severity !== a.severity) return b.severity - a.severity;
    return Date.parse(a.created_at) - Date.parse(b.created_at);
}

function byNewestFirst(a: Report, b: Report): number {
    return Date.parse(b.created_at) - Date.parse(a.created_at);
}

export function QueueTable({
    reports,
    mode,
    degraded = false,
    reason,
}: {
    reports: Report[];
    mode: "demo" | "live";
    degraded?: boolean;
    reason?: string;
}) {
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState<StatusTab>("ALL");
    const [category, setCategory] = useState<string>("ALL");
    const [sort, setSort] = useState<SortKey>("severity");
    const [busyId, setBusyId] = useState<string | null>(null);
    const [refused, setRefused] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();

    /**
     * CAMPUS_CATEGORIES plus anything already present in the rows. A queue that
     * filters only over the canonical list silently hides every report filed under
     * a category that list has not caught up with yet, and a hidden complaint is
     * the failure this page exists to prevent.
     */
    const categories = useMemo(() => {
        const seen = new Set<string>(CAMPUS_CATEGORIES);
        for (const report of reports) seen.add(report.category);
        return Array.from(seen).sort();
    }, [reports]);

    const visible = useMemo(() => {
        const needle = search.trim().toLowerCase();

        const filtered = reports.filter((report) => {
            if (status !== "ALL" && report.status !== status) return false;
            if (category !== "ALL" && report.category !== category) return false;
            if (!needle) return true;

            return (
                report.category.toLowerCase().includes(needle) ||
                (report.description ?? "").toLowerCase().includes(needle) ||
                (report.location ?? "").toLowerCase().includes(needle)
            );
        });

        return filtered.sort(sort === "newest" ? byNewestFirst : byWorstFirst);
    }, [reports, search, status, category, sort]);

    const openCount = useMemo(
        () => reports.filter((report) => report.status !== "RESOLVED").length,
        [reports],
    );

    const emergencies = useMemo(() => reports.filter((r) => r.severity >= 9).length, [reports]);

    function claim(reportId: string) {
        setBusyId(reportId);
        setRefused(null);
        startTransition(async () => {
            const result = await claimCaseAction(reportId);
            setBusyId(null);
            if (!result.ok) setRefused(result.error);
        });
    }

    return (
        <div className="space-y-4">
            {/* ------------------------------------------------------ controls */}
            <GlassCard hover={false} className="space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row">
                    <div className="relative flex-1">
                        <Search
                            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-subtle)]"
                            aria-hidden="true"
                        />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search category, description or location…"
                            aria-label="Search the queue"
                            className="input pl-9"
                        />
                    </div>

                    <select
                        value={category}
                        onChange={(event) => setCategory(event.target.value)}
                        aria-label="Filter by category"
                        className="input sm:w-52"
                    >
                        <option value="ALL">All categories</option>
                        {categories.map((option) => (
                            <option key={option} value={option}>
                                {option}
                            </option>
                        ))}
                    </select>

                    <button
                        type="button"
                        onClick={() => setSort(sort === "severity" ? "newest" : "severity")}
                        aria-label={`Currently sorted worst first. Switch to newest first.`}
                        className="btn-secondary shrink-0 text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98]"
                    >
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                        {sort === "severity" ? "Worst first" : "Newest first"}
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
                    {STATUS_TABS.map((tab) => {
                        const active = status === tab.value;
                        return (
                            <button
                                key={tab.value}
                                type="button"
                                onClick={() => setStatus(tab.value)}
                                aria-pressed={active}
                                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] ${
                                    active
                                        ? "border-[var(--brand)] bg-[var(--error-bg)] text-[var(--brand-lighter)]"
                                        : "border-[var(--glass-border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)] hover:text-[var(--text-secondary)]"
                                }`}
                            >
                                {tab.label}
                            </button>
                        );
                    })}

                    <span className="ml-auto font-mono text-[11px] text-[var(--text-subtle)]">
                        {visible.length} shown · {openCount} open
                        {emergencies > 0 ? ` · ${emergencies} at severity 9+` : ""}
                    </span>
                </div>

                {refused ? (
                    <p role="alert" className="text-xs text-[var(--error)]">
                        {refused}
                    </p>
                ) : null}
            </GlassCard>

            {/* --------------------------------------------------------- table */}
            <GlassCard hover={false} className="p-0 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <caption className="sr-only">
                            Complaints waiting to be worked, ordered worst first
                        </caption>
                        <thead className="border-b border-[var(--glass-border)] bg-[var(--bg-surface)]">
                            <tr className="text-left text-xs text-[var(--text-subtle)]">
                                <th className="p-3 font-medium" scope="col">Severity</th>
                                <th className="p-3 font-medium" scope="col">Category</th>
                                <th className="p-3 font-medium" scope="col">Location</th>
                                <th className="p-3 font-medium" scope="col">Status</th>
                                <th className="p-3 font-medium" scope="col">Waiting</th>
                                <th className="p-3 font-medium" scope="col">
                                    <span className="sr-only">Action</span>
                                    <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {visible.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="p-10 text-center">
                                        <QueueEmpty
                                            degraded={degraded}
                                            reason={reason}
                                            total={reports.length}
                                            filtered={reports.length > 0}
                                        />
                                    </td>
                                </tr>
                            ) : (
                                visible.map((report) => (
                                    <tr
                                        key={report.id}
                                        className="border-b border-[var(--glass-border)] last:border-0 hover:bg-[var(--bg-hover)]/40"
                                    >
                                        <td className="p-3">
                                            <span
                                                className={`inline-block w-12 rounded-[var(--radius-sm)] border px-2 py-1 text-center text-xs font-bold tabular-nums ${severityClasses(
                                                    report.severity,
                                                )}`}
                                            >
                                                {report.severity}
                                            </span>
                                            <span className="mt-1 block text-[10px] uppercase tracking-[0.08em] text-[var(--text-subtle)]">
                                                {severityLabel(report.severity)}
                                            </span>
                                        </td>
                                        <td className="p-3">
                                            <span className="text-sm font-medium text-[var(--text-primary)]">
                                                {report.category}
                                            </span>
                                            <span className="mt-0.5 block max-w-xs truncate text-xs text-[var(--text-muted)]">
                                                {report.description}
                                            </span>
                                        </td>
                                        <td className="p-3 text-xs text-[var(--text-muted)]">
                                            {report.location || "—"}
                                        </td>
                                        <td className="p-3">
                                            <span
                                                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${statusClasses(
                                                    report.status,
                                                )}`}
                                            >
                                                {statusLabel(report.status)}
                                            </span>
                                            <span className="sr-only">
                                                {`. Status badge: ${statusLabel(report.status)}.`}
                                            </span>
                                        </td>
                                        <td className="p-3 font-mono text-xs text-[var(--text-muted)]">
                                            {formatAge(report.created_at)}
                                        </td>
                                        <td className="p-3">
                                            <div className="flex items-center justify-end gap-2">
                                                {mode === "demo" && report.status === "OPEN" ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => claim(report.id)}
                                                        disabled={busyId === report.id || pending}
                                                        className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--brand)] active:scale-[0.98] disabled:opacity-50"
                                                    >
                                                        <Hand className="h-3.5 w-3.5" aria-hidden="true" />
                                                        Claim
                                                        <span className="sr-only">
                                                            {` this ${report.category} case in the demo store`}
                                                        </span>
                                                    </button>
                                                ) : null}

                                                {/* Singular. app/officer/nearby/page.tsx:144
                                                    links to /reports/${id} — plural, a hard 404. */}
                                                <Link
                                                    href={`/officer/reports/${report.id}`}
                                                    className="btn-secondary text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98]"
                                                >
                                                    Open case
                                                    <span className="sr-only">
                                                        {` for ${report.category}`}
                                                    </span>
                                                </Link>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </GlassCard>
        </div>
    );
}

/**
 * Every empty state says what the emptiness MEANS. Three different empties are
 * three different pieces of information, and collapsing them into "no results" is
 * how a reader learns to distrust the page: a queue that could not be read is not
 * a queue that is empty, and an unfiltered empty list is not a filtered one.
 */
function QueueEmpty({
    degraded,
    reason,
    total,
    filtered,
}: {
    degraded: boolean;
    reason?: string;
    total: number;
    filtered: boolean;
}) {
    if (degraded) {
        return (
            <div className="space-y-1">
                <p className="text-sm text-[var(--text-primary)]">The queue could not be read</p>
                <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
                    {reason ?? "The reports table was not reachable."} Nothing here has been closed
                    or cancelled — this is the page failing to fetch, not the campus failing to
                    report. Try reloading; if it persists, the complaints are still filed.
                </p>
            </div>
        );
    }

    if (filtered) {
        return (
            <div className="space-y-1">
                <p className="text-sm text-[var(--text-primary)]">Nothing matches these filters</p>
                <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
                    {total} {total === 1 ? "case" : "cases"} are in the queue. Clear the search, the
                    category or the status tab to see them.
                </p>
            </div>
        );
    }

    return (
        <div className="space-y-1">
            <p className="text-sm text-[var(--text-primary)]">Nothing waiting</p>
            <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
                No complaint is open. New ones appear here as they are filed, worst first — an empty
                queue is a fact about this hour, not a sign that the page is switched off.
            </p>
        </div>
    );
}

export default QueueTable;
