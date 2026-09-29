import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { escalateOverdue, getScheduleWindow } from "@/app/actions/schedule";
import { ScheduleCalendar } from "./schedule-calendar";

/**
 * The follow-up calendar.
 *
 * Its own directory under app/officer/, so it can never collide with the fixes
 * branch's app/officer/reports/**.
 *
 * THE LIMITATION, STATED ON THE PAGE ITSELF. This app has no cron and no
 * worker, so overdue work is not pushed at anybody — it is surfaced here, when
 * the officer opens this page, and escalated at that moment. If nobody opens
 * it, nothing escalates. That is written on screen rather than only in the
 * migration because the person relying on it is the one who needs to know.
 */
export const dynamic = "force-dynamic";

export default async function OfficerSchedulePage() {
    // Raise escalation levels before reading, so the list the officer sees
    // reflects the escalation that just happened. Monotonic, so this is safe to
    // call on every render.
    const escalated = await escalateOverdue();

    // A wide window: the calendar pages by month client-side, so everything it
    // can display has to be in this one response.
    const from = new Date();
    from.setMonth(from.getMonth() - 3);
    const to = new Date();
    to.setMonth(to.getMonth() + 6);

    const schedule = await getScheduleWindow(from, to);

    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-5xl mx-auto px-4 py-8">
                <Link
                    href="/officer/queue"
                    className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Back to the complaint queue
                </Link>

                <header className="mb-6 mt-3">
                    <h1 className="text-2xl md:text-3xl font-semibold text-[var(--text-primary)]">
                        Follow-up <span className="gradient-text">Calendar</span>
                    </h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1">
                        Deadlines are set from severity when a complaint is filed: 24 hours for
                        severity 9 and above, 72 hours for 7–8, and 7 days otherwise.
                    </p>
                    <p className="mt-2 rounded border border-[var(--glass-border)] bg-[var(--bg-surface)] p-2 text-[11px] text-[var(--text-subtle)]">
                        This app has no background scheduler. Nothing is escalated, and no
                        reminder is sent, until this page is opened
                        {escalated.ok ? ` — ${escalated.touched} report(s) escalated just now` : ""}.
                    </p>
                </header>

                {schedule.degraded ? (
                    <p className="rounded border border-[var(--warning)] bg-[var(--warning-bg)] p-4 text-xs text-[var(--warning)]">
                        Deadlines could not be loaded
                        {schedule.reason ? `: ${schedule.reason}` : "."}
                    </p>
                ) : schedule.entries.length === 0 ? (
                    <p className="rounded border border-dashed border-[var(--glass-border)] p-10 text-center text-sm text-[var(--text-muted)]">
                        Nothing is open, so there is nothing to schedule. Complaints appear here
                        with a deadline as soon as they are filed.
                    </p>
                ) : (
                    <ScheduleCalendar entries={schedule.entries} />
                )}
            </div>
        </div>
    );
}
