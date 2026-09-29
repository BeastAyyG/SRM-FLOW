import { cn } from "@/lib/utils";
import { isSameDay } from "@/lib/sla";
import type { ScheduleEntry } from "@/app/actions/schedule";

/**
 * One day in the month grid.
 *
 * A cell shows how many things fall due, and the most urgent state present wins
 * its colour. Showing only a count would hide the difference between three
 * routine deadlines and three that have already passed, which is the single
 * distinction the officer is scanning the month for.
 *
 * Deliberately not interactive beyond selection: the whole grid is 42 cells and
 * rendering every report inside them produces a wall of text nobody reads. The
 * day's list is shown beside the grid instead.
 */
export function DateCell({
    day,
    inMonth,
    isToday,
    entries,
    selected,
    onSelect,
}: {
    day: Date;
    /** False for the leading/trailing days borrowed from adjacent months. */
    inMonth: boolean;
    isToday: boolean;
    entries: ScheduleEntry[];
    selected: boolean;
    onSelect: (day: Date) => void;
}) {
    const dueHere = entries.filter((entry) => isSameDay(new Date(entry.dueAt), day));
    const overdue = dueHere.filter((entry) => entry.state === "overdue").length;
    const dueSoon = dueHere.filter((entry) => entry.state === "due_soon").length;

    return (
        <button
            type="button"
            onClick={() => onSelect(day)}
            aria-current={isToday ? "date" : undefined}
            aria-pressed={selected}
            className={cn(
                "flex h-20 flex-col items-start gap-1 rounded border p-1.5 text-left transition-colors",
                selected
                    ? "border-[var(--brand)] bg-[var(--bg-hover)]"
                    : "border-[var(--glass-border)] hover:bg-[var(--bg-hover)]",
                !inMonth && "opacity-40",
            )}
        >
            <span
                className={cn(
                    "text-[11px] font-mono",
                    isToday ? "text-[var(--brand)]" : "text-[var(--text-muted)]",
                )}
            >
                {day.getDate()}
            </span>

            {dueHere.length > 0 ? (
                <span
                    className={cn(
                        "rounded px-1 text-[10px] font-medium",
                        overdue > 0
                            ? "bg-[var(--error-bg)] text-[var(--error)]"
                            : dueSoon > 0
                              ? "bg-[var(--warning-bg)] text-[var(--warning)]"
                              : "bg-[var(--bg-surface)] text-[var(--text-muted)]",
                    )}
                >
                    {dueHere.length} due
                </span>
            ) : null}

            {overdue > 0 ? (
                <span className="text-[10px] text-[var(--error)]">{overdue} late</span>
            ) : null}
        </button>
    );
}
