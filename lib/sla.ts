/**
 * SLA arithmetic, as pure functions.
 *
 * The SQL migration 0101 defines the same three buckets. They are duplicated
 * here because there is no shared module across the SQL/TypeScript boundary,
 * and the UI needs to colour a cell and sort a queue without a round trip per
 * row. The duplication is real and it is a risk: if one side changes, the other
 * silently disagrees.
 *
 * The mitigation is tests/features/sla.test.ts, which asserts these functions
 * against the same table of cases the migration's trigger implements, so a
 * drift shows up as a failing test rather than as a wrong deadline nobody
 * notices. See the handoff note on this.
 *
 * PURE: this file imports nothing, so it can never transitively reach a
 * Supabase client and is safe for a test to import directly.
 */

/** Named, not inline. Mirrors lf_sla_emergency_severity() / lf_sla_high_severity(). */
export const SLA_EMERGENCY_SEVERITY = 9;
export const SLA_HIGH_SEVERITY = 7;

export const HOUR_MS = 60 * 60 * 1000;

/** Deadline window per severity, in hours. The single source for the three numbers. */
export const SLA_WINDOW_HOURS = {
    emergency: 24,
    high: 72,
    standard: 24 * 7,
} as const;

export type SlaState = "on_track" | "due_soon" | "overdue" | "met" | "breached";

/** Which bucket a severity falls in. The boundaries are >=, so 9 and 7 are in. */
export function severityBucket(severity: number | null | undefined): keyof typeof SLA_WINDOW_HOURS {
    const value = severity ?? 0;
    if (value >= SLA_EMERGENCY_SEVERITY) return "emergency";
    if (value >= SLA_HIGH_SEVERITY) return "high";
    return "standard";
}

/** The window length for a severity, in hours. */
export function windowHoursFor(severity: number | null | undefined): number {
    return SLA_WINDOW_HOURS[severityBucket(severity)];
}

/**
 * When a report filed at `createdAt` with `severity` falls due.
 *
 * Kept identical to report_sla_seed() in 0101 so the schedule can compute a
 * deadline for a report that has no report_sla row — which is every report
 * today, because nothing has run the migration.
 */
export function dueAt(createdAt: string | Date, severity: number | null | undefined): Date {
    const start = createdAt instanceof Date ? createdAt : new Date(createdAt);
    return new Date(start.getTime() + windowHoursFor(severity) * HOUR_MS);
}

/**
 * The state of a commitment.
 *
 * The ordering of these branches is the rule, and it matters: something closed
 * late is `breached`, never `overdue`. Once a thing is dealt with — however
 * badly — calling it overdue keeps it in a queue that is meant to be a to-do
 * list, and a to-do list that never shrinks gets ignored.
 */
export function slaState(
    createdAt: string | Date,
    dueAtValue: string | Date,
    resolvedAt: string | Date | null | undefined,
    now: Date = new Date(),
): SlaState {
    const created = toTime(createdAt);
    const due = toTime(dueAtValue);
    const resolved = resolvedAt ? toTime(resolvedAt) : null;
    const current = now.getTime();

    if (resolved !== null && resolved <= due) return "met";
    if (resolved !== null) return "breached";
    if (current > due) return "overdue";

    // Last 25% of the window. A fraction, not a fixed number of hours, so it
    // works for a 24h, a 72h and a 7d commitment without three constants.
    const window = due - created;
    if (window > 0 && current >= due - window * 0.25) return "due_soon";

    return "on_track";
}

function toTime(value: string | Date): number {
    return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** How a state reads and how urgently. Used by the badge and the calendar cell. */
export function slaLabel(state: SlaState): string {
    switch (state) {
        case "on_track":
            return "On track";
        case "due_soon":
            return "Due soon";
        case "overdue":
            return "Overdue";
        case "met":
            return "Met";
        case "breached":
            return "Missed";
    }
}

export function slaTone(state: SlaState): "neutral" | "info" | "success" | "warning" | "error" {
    switch (state) {
        case "on_track":
            return "neutral";
        case "due_soon":
            return "warning";
        case "overdue":
            return "error";
        case "met":
            return "success";
        case "breached":
            return "error";
    }
}

/** "in 3 days" / "4 hours ago", for a deadline. */
export function relativeDeadline(iso: string | Date, now: Date = new Date()): string {
    const target = toTime(iso);
    const diff = target - now.getTime();
    const past = diff < 0;
    const abs = Math.abs(diff);

    const hours = Math.round(abs / HOUR_MS);
    if (hours < 1) return "due now";
    if (hours < 24) return past ? `${hours} hr ago` : `in ${hours} hr`;

    const days = Math.round(hours / 24);
    return past ? `${days} day${days === 1 ? "" : "s"} ago` : `in ${days} day${days === 1 ? "" : "s"}`;
}

/**
 * Start of the month grid, back-dated to the preceding Monday.
 *
 * A calendar month grid needs whole weeks, so the first cell is rarely the 1st.
 */
export function monthGridStart(month: Date): Date {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const weekday = (first.getDay() + 6) % 7; // Monday = 0
    return new Date(first.getFullYear(), first.getMonth(), 1 - weekday);
}

/** `weeks` rows of seven days from a start date. */
export function monthGridDays(month: Date, weeks = 6): Date[] {
    const start = monthGridStart(month);
    return Array.from({ length: weeks * 7 }, (_, index) => {
        const day = new Date(start);
        day.setDate(start.getDate() + index);
        return day;
    });
}

/** Same calendar day, in local time. */
export function isSameDay(a: Date, b: Date): boolean {
    return (
        a.getFullYear() === b.getFullYear() &&
        a.getMonth() === b.getMonth() &&
        a.getDate() === b.getDate()
    );
}
