"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertOctagon, ArrowRight } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { reassignReport } from "@/app/actions/routing";
import { formatAge, severityClasses } from "@/lib/display";
import type { OfficerOption, UnroutedReport } from "@/lib/routing";

/**
 * The unrouted pile: complaints with nobody responsible.
 *
 * This is the most important surface in the module, and it is ugly on purpose.
 *
 * A complaint that is not routed is not delayed, it is invisible: it sits in
 * `reports` with `officer_id` NULL, appears in no officer's queue, and nothing
 * escalates it because escalation here is a read of who owns the case. The
 * ordinary failure mode of a routing system is not a wrong officer, it is no
 * officer, and the version of this panel that was a quiet grey footnote in a table
 * is the version that lets a severity-9 hazard wait a fortnight while the admin
 * assumes the map is fine.
 *
 * So: red border, red field, a count in the heading, and it is the first thing
 * below the page title. An empty pile says "nothing is waiting on you" in the same
 * loud voice, because a pile that cannot be distinguished from a pile that failed
 * to load is worse than either.
 *
 * Two kinds, and the fix is opposite for each — this is the distinction the panel
 * exists to make, and `0112`'s `admin_get_unrouted_reports()` keeps `matched_rule_id`
 * precisely so it can be:
 *
 *   no rule       → write a rule. Nothing in the map names this category.
 *   rule, no      → fix a person. A rule fired but its officer is a citizen or
 *   officer         gone, so the remedy is a role in `public.users`, not another
 *                  row in the map.
 *
 * The reassign control is a per-row escape hatch, not the intended fix. Routing a
 * case by hand records `reason = 'manual'`, which keeps the audit trail honest
 * about the fact that a person decided this rather than the map.
 */

export function UnroutedPile({
    reports,
    officers,
    loadError,
    onReassigned,
}: {
    reports: readonly UnroutedReport[];
    officers: readonly OfficerOption[];
    loadError?: string;
    onReassigned: (reportId: string) => void;
}) {
    const [choice, setChoice] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [refused, setRefused] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();

    const missingRule = reports.filter((report) => !report.ruleExists);
    const brokenRule = reports.filter((report) => report.ruleExists);

    function reassign(reportId: string) {
        const officerId = choice[reportId];
        if (!officerId) {
            setRefused("Pick who takes it first.");
            return;
        }
        setRefused(null);
        setBusy(reportId);
        startTransition(async () => {
            const result = await reassignReport(reportId, officerId);
            setBusy(null);
            if (!result.ok) {
                setRefused(result.error);
                return;
            }
            onReassigned(reportId);
        });
    }

    if (loadError) {
        return (
            <GlassCard hover={false} className="border-[var(--warning)] bg-[var(--warning-bg)]">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    The unrouted pile could not be read
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{loadError}</p>
            </GlassCard>
        );
    }

    if (reports.length === 0) {
        return (
            <GlassCard hover={false} className="border-[var(--cta)] bg-[var(--success-bg)]">
                <div className="flex items-start gap-3">
                    <span
                        className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-[var(--success-bg)] text-[var(--cta-light)]"
                        aria-hidden="true"
                    >
                        <AlertOctagon className="h-4 w-4" />
                    </span>
                    <div>
                        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                            Nothing is unrouted
                        </h2>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                            Every open complaint the database has evaluated has an officer. This is a
                            statement about the cases that exist now: a category added to
                            `lib/campus.ts` tomorrow is unrouted the moment the first complaint is
                            filed under it, and this panel is where you will see that.
                        </p>
                    </div>
                </div>
            </GlassCard>
        );
    }

    return (
        <GlassCard
            hover={false}
            className="border-[var(--brand)] bg-[var(--error-bg)]"
        >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-sm font-bold uppercase tracking-[0.08em] text-[var(--brand-lighter)]">
                    {reports.length} {reports.length === 1 ? "complaint has" : "complaints have"}{" "}
                    nobody responsible
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                    These will not be worked until the map changes.
                </p>
            </div>

            {refused ? (
                <p role="alert" className="mt-2 text-xs text-[var(--error)]">
                    {refused}
                </p>
            ) : null}

            {missingRule.length > 0 ? (
                <Section
                    title={`No rule covers ${missingRule.length === 1 ? "this category" : "these categories"}`}
                    hint="Add a rule for the category, or give the venue its own one."
                    rows={missingRule}
                    officers={officers}
                    choice={choice}
                    setChoice={setChoice}
                    busy={busy}
                    pending={pending}
                    reassign={reassign}
                />
            ) : null}

            {brokenRule.length > 0 ? (
                <Section
                    title="A rule fired, but its officer cannot take the case"
                    hint="The fix is a role in public.users, not another rule. Re-point the rule once the person is sorted."
                    rows={brokenRule}
                    officers={officers}
                    choice={choice}
                    setChoice={setChoice}
                    busy={busy}
                    pending={pending}
                    reassign={reassign}
                />
            ) : null}
        </GlassCard>
    );
}

function Section({
    title,
    hint,
    rows,
    officers,
    choice,
    setChoice,
    busy,
    pending,
    reassign,
}: {
    title: string;
    hint: string;
    rows: readonly UnroutedReport[];
    officers: readonly OfficerOption[];
    choice: Record<string, string>;
    setChoice: (next: Record<string, string>) => void;
    busy: string | null;
    pending: boolean;
    reassign: (reportId: string) => void;
}) {
    return (
        <section className="mt-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                {title}
            </h3>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">{hint}</p>

            <ul className="space-y-2">
                {rows.map((report) => {
                    const inputId = `reassign-${report.report_id}`;
                    return (
                        <li
                            key={report.report_id}
                            className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] p-3"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <span
                                    className={`inline-block w-10 rounded-[var(--radius-sm)] border px-1.5 py-0.5 text-center text-xs font-bold tabular-nums ${severityClasses(
                                        report.severity,
                                    )}`}
                                >
                                    {report.severity}
                                </span>
                                <span className="text-sm font-medium text-[var(--text-primary)]">
                                    {report.category ?? "no category"}
                                </span>
                                <span className="text-xs text-[var(--text-muted)]">
                                    {report.venue ?? "no venue"}
                                </span>
                                <span className="font-mono text-[11px] text-[var(--text-subtle)]">
                                    waiting {formatAge(report.created_at)}
                                </span>
                                <Link
                                    href={`/officer/reports/${report.report_id}`}
                                    className="ml-auto text-[11px] text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
                                >
                                    open case
                                    <ArrowRight className="ml-1 inline h-3 w-3" aria-hidden="true" />
                                </Link>
                            </div>

                            <p className="mt-1 line-clamp-2 text-xs text-[var(--text-muted)]">
                                {report.description ?? "No description."}
                            </p>

                            <div className="mt-2 flex flex-wrap items-end gap-2">
                                <div className="min-w-40 flex-1">
                                    <label
                                        htmlFor={inputId}
                                        className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]"
                                    >
                                        Take it now
                                    </label>
                                    <select
                                        id={inputId}
                                        value={choice[report.report_id] ?? ""}
                                        onChange={(event) =>
                                            setChoice({
                                                ...choice,
                                                [report.report_id]: event.target.value,
                                            })
                                        }
                                        className="input text-xs"
                                    >
                                        <option value="">Choose an officer…</option>
                                        {officers.map((officer) => (
                                            <option key={officer.id} value={officer.id}>
                                                {officer.name ?? officer.id}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => reassign(report.report_id)}
                                    disabled={busy === report.report_id || pending}
                                    className="btn-secondary text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] motion-reduce:active:scale-100 motion-reduce:transition-none disabled:opacity-50"
                                >
                                    Assign by hand
                                    <span className="sr-only">
                                        {` to this officer, and record that a person chose, not the map`}
                                    </span>
                                </button>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

export default UnroutedPile;
