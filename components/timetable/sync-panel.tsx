'use client';

import { useCallback, useMemo, useState } from 'react';

import { previewSyncAction, syncCourseAction } from '@/app/actions/timetable';
import { timeRangeLabel, weekdayChips } from '@/lib/timetable/week-view';
import type { ConnectionView, CourseSyncRecordView, StoredCourse, SyncOutcome, SyncResult } from '@/lib/timetable/types';

import { ActionButton, FOCUS_CLASS, PRESS_CLASS, ResultLine, SectionTitle, StatusDot, SURFACE_CLASS } from './shared';

/**
 * Sync progress, per course.
 *
 * One spinner for a batch of thirty classes tells the student nothing when number
 * eleven fails, so every course keeps its own row and its own outcome from the
 * action that actually ran for it. A failure is retried on its own; the rest of
 * the batch is not run twice by accident.
 */

const OUTCOME_TONE: Record<SyncOutcome, { color: string; label: string }> = {
    created: { color: 'var(--cta)', label: 'Created' },
    updated: { color: 'var(--info)', label: 'Updated' },
    skipped: { color: 'var(--text-subtle)', label: 'No change' },
    failed: { color: 'var(--error)', label: 'Failed' },
    deleted: { color: 'var(--warning)', label: 'Removed' },
};

interface SyncPanelProps {
    courses: StoredCourse[];
    records: CourseSyncRecordView[];
    connection: ConnectionView;
    planSummary: string;
    demo: boolean;
    onRefresh: () => void;
}

export function SyncPanel({ courses, records, connection, planSummary, demo, onRefresh }: SyncPanelProps) {
    const [progress, setProgress] = useState<Record<string, SyncResult>>({});
    const [running, setRunning] = useState(false);
    const [plan, setPlan] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ message: string; hint: string | null } | null>(null);
    const [busyPlanning, setBusyPlanning] = useState(false);

    const recordFor = useMemo(() => {
        const map = new Map(records.map((record) => [record.courseId, record]));
        return (courseId: string) => map.get(courseId);
    }, [records]);

    const preview = useCallback(async () => {
        setBusyPlanning(true);
        const result = await previewSyncAction();
        setBusyPlanning(false);
        if (result.ok && result.data) {
            setPlan(result.data.summary);
            setNotice(null);
            return;
        }
        setNotice({ message: result.error ?? 'Could not work out what to sync.', hint: result.hint });
    }, []);

    // One course at a time, so the screen has something true to show after each
    // call rather than waiting for the whole batch.
    const runOne = useCallback(async (courseId: string) => {
        setRunning(true);
        setNotice(null);
        const result = await syncCourseAction(courseId);
        setRunning(false);
        if (result.ok && result.data) {
            setProgress((current) => ({ ...current, [courseId]: result.data as SyncResult }));
            onRefresh();
            return;
        }
        setProgress((current) => ({
            ...current,
            [courseId]: {
                courseId,
                outcome: 'failed',
                eventId: null,
                message: result.error ?? 'That course could not be synced.',
            },
        }));
        setNotice({ message: result.error ?? 'Sync failed.', hint: result.hint });
    }, [onRefresh]);

    const runAll = useCallback(async () => {
        setRunning(true);
        setNotice(null);
        // Sequential on purpose: a parallel batch would interleave outcomes and make
        // "what just happened" unreadable, and Google rate-limits us.
        for (const course of courses) {
            const result = await syncCourseAction(course.id);
            if (result.ok && result.data) {
                setProgress((current) => ({ ...current, [course.id]: result.data as SyncResult }));
            } else {
                setProgress((current) => ({
                    ...current,
                    [course.id]: {
                        courseId: course.id,
                        outcome: 'failed',
                        eventId: null,
                        message: result.error ?? 'That course could not be synced.',
                    },
                }));
            }
        }
        setRunning(false);
        onRefresh();
    }, [courses, onRefresh]);

    const counts = useMemo(() => {
        const values = Object.values(progress);
        return {
            done: values.length,
            failed: values.filter((value) => value.outcome === 'failed').length,
            total: courses.length,
        };
    }, [progress, courses.length]);

    if (courses.length === 0) {
        return (
            <section aria-labelledby="sync-heading" className={`${SURFACE_CLASS}`}>
                <SectionTitle id="sync-heading" hint="There is nothing to put on a calendar until a class is saved here.">
                    Calendar sync
                </SectionTitle>
                <p className="text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                    Add your timetable first. Then this panel lists every course with what happened to it on Google.
                </p>
            </section>
        );
    }

    return (
        <section aria-labelledby="sync-heading" className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <SectionTitle id="sync-heading" hint={planSummary}>
                Calendar sync
            </SectionTitle>

            {!connection.connected && !demo ? (
                <ResultLine
                    tone="info"
                    message="Not connected to Google Calendar."
                    hint="Use Connect below, or download the .ics file and open it in any calendar app — no Google account needed."
                />
            ) : null}

            {notice ? <ResultLine tone="error" message={notice.message} hint={notice.hint} /> : null}
            {plan ? <ResultLine tone="ok" message={`Next run would do: ${plan}.`} /> : null}

            <div className="flex flex-wrap items-center gap-2">
                <ActionButton variant="primary" busy={running} disabled={!connection.connected} onClick={() => void runAll()}>
                    {demo ? 'Sync (simulated)' : 'Sync all now'}
                </ActionButton>
                <ActionButton busy={busyPlanning} onClick={() => void preview()}>
                    Preview what would change
                </ActionButton>
                {connection.connected && counts.done > 0 ? (
                    <span className="text-[0.75rem] text-[var(--text-muted)]" role="status" aria-live="polite">
                        {counts.done}/{counts.total} attempted, {counts.failed} failed
                    </span>
                ) : null}
            </div>

            <ul className="flex flex-col divide-y divide-[var(--glass-border)] border-t border-[var(--glass-border)]">
                {courses.map((course) => {
                    const record = recordFor(course.id);
                    const result = progress[course.id];
                    const tone = result ? OUTCOME_TONE[result.outcome] : null;
                    return (
                        <li key={course.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-[0.8125rem] font-medium leading-[1.35] text-[var(--text-primary)]">
                                    {course.code || course.name}
                                    <span className="ml-2 font-mono text-[0.6875rem] font-normal text-[var(--text-subtle)]">
                                        {timeRangeLabel(course.start, course.end)} {weekdayChips(course.weekdays)}
                                    </span>
                                </p>
                                {record ? (
                                    <div className="mt-0.5">
                                        <StatusDot status={record.status} />
                                    </div>
                                ) : null}
                                {result ? (
                                    <p className="mt-1 text-[0.75rem] leading-[1.45]" style={{ color: tone?.color }}>
                                        {tone?.label}: {result.message}
                                    </p>
                                ) : null}
                            </div>
                            <button
                                type="button"
                                disabled={running || !connection.connected}
                                onClick={() => void runOne(course.id)}
                                aria-label={`Sync ${course.code || course.name} only`}
                                className={`${FOCUS_CLASS} ${PRESS_CLASS} btn-ghost text-[0.75rem] disabled:opacity-40`}
                            >
                                {result?.outcome === 'failed' ? 'Retry' : 'Sync this one'}
                            </button>
                        </li>
                    );
                })}
            </ul>

            {demo ? (
                <p className="text-[0.75rem] leading-[1.45] text-[var(--warning)]">
                    Demo mode: every outcome above is simulated. Nothing was sent to Google, and no event exists on any
                    calendar because of this screen.
                </p>
            ) : null}
        </section>
    );
}
