"use client";

import { useMemo, useState } from "react";
import { AgendaList } from "@/components/schedule/agenda-list";
import { DateCell } from "@/components/schedule/date-cell";
import { GlassCard } from "@/components/ui/glass-card";
import { isSameDay, monthGridDays } from "@/lib/sla";
import type { ScheduleEntry } from "@/app/actions/schedule";

/**
 * Month grid plus the selected day's list, and the overdue queue.
 *
 * One month is fetched from the server and every interaction after that is
 * client-side, so paging between months and days is instant. Escalation is NOT
 * run here — it happens once, on the server, when the page is opened. See the
 * note in 0101 §5: nothing escalates unless somebody opens this page.
 */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function ScheduleCalendar({ entries }: { entries: ScheduleEntry[] }) {
    const today = useMemo(() => new Date(), []);
    const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
    const [selected, setSelected] = useState<Date>(today);

    const days = useMemo(() => monthGridDays(month), [month]);

    const overdue = useMemo(
        () =>
            entries
                .filter((entry) => entry.state === "overdue")
                .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt)),
        [entries],
    );

    const selectedEntries = useMemo(
        () =>
            entries
                .filter((entry) => isSameDay(new Date(entry.dueAt), selected))
                .sort((a, b) => b.severity - a.severity),
        [entries, selected],
    );

    return (
        <div className="space-y-6">
            <GlassCard hover={false} className="p-4">
                <div className="mb-3 flex items-center justify-between">
                    <button
                        type="button"
                        onClick={() =>
                            setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
                        }
                        className="btn-ghost text-xs"
                    >
                        ← Previous
                    </button>
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                        {month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
                    </p>
                    <button
                        type="button"
                        onClick={() =>
                            setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
                        }
                        className="btn-ghost text-xs"
                    >
                        Next →
                    </button>
                </div>

                <div className="grid grid-cols-7 gap-1">
                    {WEEKDAYS.map((label) => (
                        <div
                            key={label}
                            className="pb-1 text-center text-[11px] text-[var(--text-subtle)]"
                        >
                            {label}
                        </div>
                    ))}

                    {days.map((day) => (
                        <DateCell
                            key={day.toISOString()}
                            day={day}
                            inMonth={day.getMonth() === month.getMonth()}
                            isToday={isSameDay(day, today)}
                            entries={entries}
                            selected={isSameDay(day, selected)}
                            onSelect={setSelected}
                        />
                    ))}
                </div>
            </GlassCard>

            <section className="space-y-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {selected.toLocaleDateString(undefined, {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                    })}
                </h2>
                <AgendaList
                    entries={selectedEntries}
                    emptyMessage="Nothing falls due on this day."
                />
            </section>

            <section className="space-y-2">
                <div className="flex items-baseline justify-between">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        Overdue
                    </h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                        {overdue.length} past deadline
                    </span>
                </div>
                <AgendaList
                    entries={overdue}
                    emptyMessage="Nothing is past its deadline."
                />
            </section>
        </div>
    );
}
