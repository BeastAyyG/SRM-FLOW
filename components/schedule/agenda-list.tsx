import Link from "next/link";
import { GlassCard } from "@/components/ui/glass-card";
import { SeverityBadge } from "@/components/ui/badges";
import { relativeDeadline } from "@/lib/sla";
import type { ScheduleEntry } from "@/app/actions/schedule";
import { SlaBadge } from "./sla-badge";

/**
 * A list of commitments.
 *
 * Used both for "this day" beside the calendar and for the overdue queue. One
 * component rather than two, because the only difference between them is the
 * heading and the ordering — and two components would drift into showing the
 * same report differently in the two places the officer looks at it.
 */
export function AgendaList({
    entries,
    emptyMessage,
    showCategory = true,
}: {
    entries: ScheduleEntry[];
    emptyMessage: string;
    showCategory?: boolean;
}) {
    if (entries.length === 0) {
        return (
            <p className="rounded border border-dashed border-[var(--glass-border)] p-6 text-center text-xs text-[var(--text-muted)]">
                {emptyMessage}
            </p>
        );
    }

    return (
        <ul className="space-y-2">
            {entries.map((entry) => (
                <li key={entry.reportId}>
                    <GlassCard hover={false} className="p-3">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                {showCategory ? (
                                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                                        {entry.category}
                                    </p>
                                ) : null}
                                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                    {entry.location || "Location not given"}
                                    {entry.escalationLevel > 0
                                        ? ` · escalated ×${entry.escalationLevel}`
                                        : ""}
                                </p>
                                <p className="mt-1 text-[11px] font-mono text-[var(--text-subtle)]">
                                    due {relativeDeadline(entry.dueAt)}
                                </p>
                            </div>

                            <div className="flex shrink-0 flex-col items-end gap-1.5">
                                <SlaBadge state={entry.state} />
                                <SeverityBadge severity={entry.severity} size="sm" />
                                <Link
                                    href={`/officer/reports/${entry.reportId}`}
                                    className="text-[11px] text-[var(--brand)] hover:underline"
                                >
                                    Open
                                </Link>
                            </div>
                        </div>
                    </GlassCard>
                </li>
            ))}
        </ul>
    );
}
