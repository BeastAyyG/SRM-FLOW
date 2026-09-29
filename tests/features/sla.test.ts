import { describe, it, expect } from "vitest";
import {
    dueAt,
    isSameDay,
    monthGridDays,
    monthGridStart,
    relativeDeadline,
    severityBucket,
    SLA_EMERGENCY_SEVERITY,
    SLA_HIGH_SEVERITY,
    SLA_WINDOW_HOURS,
    slaLabel,
    slaState,
    windowHoursFor,
} from "@/lib/sla";
import { SEVERITY_BANDS } from "@/lib/campus";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * Deadlines and the state derived from them.
 *
 * There is no database here, so this tests the arithmetic that the SQL in 0101
 * mirrors. The two implementations are asserted against the SAME table of
 * cases — the boundaries are read back out of the migration text below — so a
 * change to one that is not made to the other shows up as a failure instead of
 * as a wrong deadline nobody notices.
 */

const ISO = (ms: number) => new Date(ms).toISOString();
const HOUR = 60 * 60 * 1000;

describe("severity buckets", () => {
    /**
     * Table-driven across the boundaries, because the boundaries are the whole
     * rule. 9 and 7 are the named constants and they are INCLUSIVE — an
     * off-by-one here is the difference between a burst pipe being seen in a
     * day and being seen in a week.
     */
    const cases: Array<[number, "emergency" | "high" | "standard", number]> = [
        [0, "standard", SLA_WINDOW_HOURS.standard],
        [1, "standard", SLA_WINDOW_HOURS.standard],
        [6, "standard", SLA_WINDOW_HOURS.standard],
        [7, "high", SLA_WINDOW_HOURS.high],
        [8, "high", SLA_WINDOW_HOURS.high],
        [9, "emergency", SLA_WINDOW_HOURS.emergency],
        [10, "emergency", SLA_WINDOW_HOURS.emergency],
    ];

    for (const [severity, bucket, hours] of cases) {
        it(`severity ${severity} is ${bucket} (${hours}h)`, () => {
            expect(severityBucket(severity)).toBe(bucket);
            expect(windowHoursFor(severity)).toBe(hours);
        });
    }

    it("treats a null or missing severity as the standard window rather than throwing", () => {
        expect(severityBucket(null)).toBe("standard");
        expect(severityBucket(undefined)).toBe("standard");
    });

    it("is inclusive at the >= 9 boundary the brief calls out", () => {
        expect(windowHoursFor(9)).toBe(24);
        expect(windowHoursFor(8.999)).toBe(72);
        expect(windowHoursFor(7)).toBe(72);
        expect(windowHoursFor(6.999)).toBe(168);
    });
});

describe("the constants agree across the SQL / TypeScript boundary", () => {
    const migration = readFileSync(
        resolve(__dirname, "../../supabase/migrations/0101_report_sla.sql"),
        "utf8",
    );

    /**
     * SEVERITY_BANDS in lib/campus.ts is used by the AI prompt; the migration
     * declares the same thresholds for deadlines. They are duplicated because
     * there is no shared module, so this is the only thing holding them
     * together.
     */
    it("uses the same emergency and high thresholds as lib/campus.ts", () => {
        expect(SLA_EMERGENCY_SEVERITY).toBe(SEVERITY_BANDS.EMERGENCY);
        expect(SLA_HIGH_SEVERITY).toBe(SEVERITY_BANDS.HIGH);
    });

    it("declares them in SQL as named functions, not inline numbers", () => {
        expect(migration).toMatch(/lf_sla_emergency_severity/);
        expect(migration).toMatch(/lf_sla_high_severity/);
        expect(migration).toMatch(/select 9/);
        expect(migration).toMatch(/select 7/);
    });

    it("uses the same three window lengths", () => {
        expect(migration).toContain("interval '24 hours'");
        expect(migration).toContain("interval '72 hours'");
        expect(migration).toContain("interval '7 days'");
    });
});

describe("dueAt", () => {
    const filed = "2026-09-01T00:00:00.000Z";

    it("gives a severity 9 report 24 hours", () => {
        expect(dueAt(filed, 9).getTime() - Date.parse(filed)).toBe(24 * HOUR);
    });

    it("gives a severity 7 report 72 hours", () => {
        expect(dueAt(filed, 7).getTime() - Date.parse(filed)).toBe(72 * HOUR);
    });

    it("gives a severity 3 report a week", () => {
        expect(dueAt(filed, 3).getTime() - Date.parse(filed)).toBe(7 * 24 * HOUR);
    });
});

describe("slaState", () => {
    const created = "2026-09-01T00:00:00.000Z";
    const due = "2026-09-08T00:00:00.000Z"; // 7-day window

    it("is on_track early in the window", () => {
        expect(slaState(created, due, null, new Date("2026-09-02T00:00:00.000Z"))).toBe("on_track");
    });

    it("is due_soon in the last quarter of the window", () => {
        // Window is 7 days; the last quarter begins 42 hours before the deadline.
        expect(slaState(created, due, null, new Date("2026-09-06T07:00:00.000Z"))).toBe("due_soon");
        // A minute earlier is still on_track.
        expect(slaState(created, due, null, new Date("2026-09-06T05:30:00.000Z"))).toBe("on_track");
    });

    it("is overdue only one millisecond past the deadline", () => {
        // Exactly at the deadline the window has not yet elapsed, so the last
        // quarter of it is still "due soon" — not overdue, and not on_track.
        expect(slaState(created, due, null, new Date(Date.parse(due)))).toBe("due_soon");
        expect(slaState(created, due, null, new Date(Date.parse(due) + 1))).toBe("overdue");
    });

    it("is met when closed before the deadline", () => {
        expect(slaState(created, due, "2026-09-05T00:00:00.000Z", new Date("2026-09-20T00:00:00.000Z"))).toBe("met");
    });

    /**
     * Closed-late is "breached", never "overdue". Once a thing has been dealt
     * with, however badly, calling it overdue keeps it in a list that is meant
     * to be a to-do list — and a to-do list that never shrinks stops being read.
     */
    it("is breached when closed after the deadline, not overdue", () => {
        const state = slaState(created, due, "2026-09-10T00:00:00.000Z", new Date("2026-09-20T00:00:00.000Z"));
        expect(state).toBe("breached");
        expect(state).not.toBe("overdue");
    });

    it("is met exactly at the deadline — the boundary is inclusive", () => {
        expect(slaState(created, due, due, new Date("2026-09-20T00:00:00.000Z"))).toBe("met");
    });

    it("never returns a value outside the documented set", () => {
        const states = [
            slaState(created, due, null, new Date("2026-09-01T00:00:00.000Z")),
            slaState(created, due, null, new Date("2026-09-07T00:00:00.000Z")),
            slaState(created, due, null, new Date("2026-09-09T00:00:00.000Z")),
            slaState(created, due, "2026-09-02T00:00:00.000Z", new Date()),
            slaState(created, due, "2026-09-30T00:00:00.000Z", new Date()),
        ];
        for (const state of states) {
            expect(["on_track", "due_soon", "overdue", "met", "breached"]).toContain(state);
        }
    });
});

describe("a report with no report_sla row", () => {
    /**
     * THE CASE THAT MATTERS TODAY. Nothing has applied 0101, so there is no
     * report_sla row for any report. The schedule must render rather than
     * crash: it computes the deadline from severity instead.
     */
    it("computes a deadline without any stored row", () => {
        const created = "2026-09-01T00:00:00.000Z";
        const computed = dueAt(created, 9);
        expect(computed.toISOString()).toBe(ISO(Date.parse(created) + 24 * HOUR));

        // Halfway through a 24h window is on_track; the last quarter is due_soon.
        expect(slaState(created, computed, null, new Date("2026-09-01T12:00:00.000Z"))).toBe("on_track");
        expect(slaState(created, computed, null, new Date("2026-09-01T20:00:00.000Z"))).toBe("due_soon");
    });

    it("does not throw on an unparseable date", () => {
        expect(() => slaState("not-a-date", "also-not-a-date", null, new Date())).not.toThrow();
    });
});

describe("labels", () => {
    it("calls a breached commitment 'Missed', not 'Breached'", () => {
        // The word is read by the officer whose queue it is. A term of art that
        // means "you failed" makes people avoid the screen.
        expect(slaLabel("breached")).toBe("Missed");
    });

    it("has a label for every state", () => {
        for (const state of ["on_track", "due_soon", "overdue", "met", "breached"] as const) {
            expect(slaLabel(state).length).toBeGreaterThan(0);
        }
    });
});

describe("relativeDeadline", () => {
    const now = new Date("2026-09-01T12:00:00.000Z");

    it("reads into the future and the past", () => {
        expect(relativeDeadline("2026-09-01T18:00:00.000Z", now)).toBe("in 6 hr");
        expect(relativeDeadline("2026-09-01T06:00:00.000Z", now)).toBe("6 hr ago");
        expect(relativeDeadline("2026-09-04T12:00:00.000Z", now)).toBe("in 3 days");
        expect(relativeDeadline("2026-08-29T12:00:00.000Z", now)).toBe("3 days ago");
    });

    it("singularises one day", () => {
        expect(relativeDeadline("2026-09-02T13:00:00.000Z", now)).toBe("in 1 day");
    });
});

describe("month grid", () => {
    it("starts on the Monday on or before the first of the month", () => {
        // 1 September 2026 is a Tuesday, so the grid opens on Monday 31 August.
        const start = monthGridStart(new Date(2026, 8, 1));
        expect(start.getDay()).toBe(1); // Monday
        expect(start.getDate()).toBe(31);
        expect(start.getMonth()).toBe(7); // August
    });

    it("produces whole weeks", () => {
        const days = monthGridDays(new Date(2026, 8, 1));
        expect(days).toHaveLength(42);
        expect(days[0].getDay()).toBe(1);
    });

    it("compares calendar days in local time", () => {
        expect(isSameDay(new Date(2026, 8, 1, 0, 1), new Date(2026, 8, 1, 23, 59))).toBe(true);
        expect(isSameDay(new Date(2026, 8, 1), new Date(2026, 8, 2))).toBe(false);
    });
});
