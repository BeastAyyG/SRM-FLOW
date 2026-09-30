'use client';

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';

import { getTimetableAction } from '@/app/actions/timetable';
import type { TimetableActionResult, TimetableSnapshot } from '@/app/actions/timetable';
import { DEMO_BANNER } from '@/lib/timetable/demo';
import { nextClass, timeRangeLabel, weekdaysInCourses } from '@/lib/timetable/week-view';
import type { SyncStatusValue } from '@/lib/timetable/types';

import { ConflictsBanner } from './conflicts-banner';
import { GoogleConnect } from './google-connect';
import { IcsDownload } from './ics-download';
import { ActionButton, DemoNotice, EmptyState, FOCUS_CLASS, PRESS_CLASS, ResultLine, SURFACE_CLASS } from './shared';
import { SyncPanel } from './sync-panel';
import { WeekGrid } from './week-grid';

/** Where the student came back from Google with something to be told. */
const CALLBACK_COPY: Record<string, { tone: 'ok' | 'error' | 'info'; message: string; hint: string | null }> = {
    connected: {
        tone: 'ok',
        message: 'Google Calendar is connected. Nothing has been written yet — press Sync to create the events.',
        hint: 'Disconnect below removes exactly the events SRM FLOW creates.',
    },
    denied: {
        tone: 'info',
        message: 'You declined the consent screen, so nothing was connected.',
        hint: 'Your timetable is still saved here, and the .ics download needs no Google account.',
    },
    state: {
        tone: 'error',
        message: 'That connection attempt had expired or did not start from this browser, so it was rejected.',
        hint: 'Press Connect again — the link is single-use on purpose.',
    },
    failed: {
        tone: 'error',
        message: 'The connection did not complete.',
        hint: 'Nothing was stored. Try again, or use the .ics download instead.',
    },
};

export function TimetableScreen({
    initial,
    callback,
    today,
    nowTime,
}: {
    initial: TimetableActionResult<TimetableSnapshot>;
    /** The `tt` value the OAuth callback put on the URL, if any. */
    callback: string | null;
    /** Campus date and clock, read on the server: a client clock would make the
        first render and the hydrated one disagree about which day it is. */
    today: string;
    nowTime: string;
}) {
    const [snapshot, setSnapshot] = useState<TimetableSnapshot | null>(initial.ok ? initial.data : null);
    const [error, setError] = useState<{ message: string; hint: string | null } | null>(
        initial.ok ? null : { message: initial.error ?? 'Could not load your timetable.', hint: initial.hint },
    );
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        setBusy(true);
        const result = await getTimetableAction();
        setBusy(false);
        if (result.ok && result.data) {
            setSnapshot(result.data);
            setError(null);
            return;
        }
        setError({ message: result.error ?? 'Could not reload your timetable.', hint: result.hint });
    }, []);

    // Stable across renders so the memos below do not recompute on every keystroke
    // in a sibling panel, and so the lint rule about unstable deps has nothing to
    // complain about.
    const courses = useMemo(() => snapshot?.courses ?? [], [snapshot]);
    const conflictIds = useMemo(() => Array.from(new Set(snapshot?.conflictIds ?? [])), [snapshot]);
    const statusFor = useCallback(
        (courseId: string): SyncStatusValue | undefined =>
            snapshot?.records.find((record) => record.courseId === courseId)?.status,
        [snapshot],
    );
    const upcoming = useMemo(() => nextClass(courses, { date: today, time: nowTime }), [courses, today, nowTime]);
    const eventCount = snapshot?.records.filter((record) => record.hasEvent).length ?? 0;
    const callbackCopy = callback ? CALLBACK_COPY[callback] : undefined;

    return (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
            <Wayfinding busy={busy} onRefresh={refresh} demo={snapshot?.demo ?? false} />

            {snapshot?.demo ? <DemoNotice text={DEMO_BANNER} /> : null}
            {callbackCopy ? (
                <ResultLine tone={callbackCopy.tone} message={callbackCopy.message} hint={callbackCopy.hint} />
            ) : null}
            {error ? (
                <ResultLine
                    tone="error"
                    message={error.message}
                    hint={error.hint ?? 'If you are not signed in, sign in first — or use the .ics download in demo mode.'}
                />
            ) : null}

            {upcoming ? (
                <p className="text-[0.8125rem] leading-[1.5] text-[var(--text-secondary)]">
                    <span className="text-[var(--text-subtle)]">Next class: </span>
                    <span className="font-medium text-[var(--text-primary)]">
                        {upcoming.course.code || upcoming.course.name}
                    </span>
                    <span className="font-mono"> {timeRangeLabel(upcoming.course.start, upcoming.course.end)}</span>
                    <span className="text-[var(--text-muted)]">
                        {' '}
                        in {upcoming.course.room || 'a room we do not have'} · {upcoming.label}
                        {upcoming.inProgress ? ', starting now' : upcoming.minutesAway < 60 ? `, in ${upcoming.minutesAway} min` : ''}
                    </span>
                </p>
            ) : courses.length > 0 ? (
                <p className="text-[0.8125rem] text-[var(--text-muted)]">
                    No class in the next seven days for these courses — the term may be over, or the dates need fixing.
                </p>
            ) : null}

            <ConflictsBanner conflicts={snapshot?.conflicts ?? []} />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="flex min-w-0 flex-col gap-4">
                    {courses.length === 0 ? (
                        <EmptyState
                            title="No classes saved yet"
                            why="This is your week view, and it is empty because nothing has been captured. Your timetable is read from whatever you give us — a pasted grid, a photo, a campus export — and you confirm every row before it is stored. Nothing here needs Google."
                            actions={
                                <>
                                    <Link href="/timetable/capture" className={`btn-primary ${PRESS_CLASS} ${FOCUS_CLASS} rounded-[var(--radius-md)]`}>
                                        Add my timetable
                                    </Link>
                                    <Link href="/" className={`btn-secondary ${PRESS_CLASS} ${FOCUS_CLASS} rounded-[var(--radius-md)]`}>
                                        Back to the feed
                                    </Link>
                                </>
                            }
                        />
                    ) : (
                        <WeekGrid
                            courses={courses}
                            today={today}
                            nowTime={nowTime}
                            conflictIds={conflictIds}
                            statusFor={statusFor}
                        />
                    )}

                    {courses.length > 0 ? (
                        <div className={`${SURFACE_CLASS} flex flex-wrap items-center justify-between gap-2`}>
                            <p className="text-[0.8125rem] text-[var(--text-muted)]">
                                Term window shown: <span className="font-mono text-[var(--text-secondary)]">{snapshot?.termStart}</span> to{' '}
                                <span className="font-mono text-[var(--text-secondary)]">{snapshot?.termEnd}</span>. Every
                                class runs inside it unless you narrowed its own dates.
                            </p>
                            <Link href="/timetable/capture" className={`btn-secondary ${PRESS_CLASS} ${FOCUS_CLASS}`}>
                                Change dates or classes
                            </Link>
                        </div>
                    ) : null}
                </div>

                <aside className="flex flex-col gap-4" aria-label="Calendar connection and export">
                    <GoogleConnect
                        connection={snapshot?.connection ?? {
                            connected: false,
                            calendarId: 'primary',
                            calendarLabel: '',
                            scopes: [],
                            connectedAt: null,
                            expiresAt: null,
                            demo: snapshot?.demo ?? false,
                        }}
                        courseCount={courses.length}
                        weekdays={weekdaysInCourses(courses)}
                        eventCount={eventCount}
                        onResult={(message, hint) => setError({ message, hint })}
                        onDisconnected={() => void refresh()}
                    />
                    <SyncPanel
                        courses={courses}
                        records={snapshot?.records ?? []}
                        connection={snapshot?.connection ?? fallbackConnection(snapshot?.demo ?? false)}
                        planSummary={snapshot?.planSummary ?? 'Nothing saved yet.'}
                        demo={snapshot?.demo ?? false}
                        onRefresh={() => void refresh()}
                    />
                    <IcsDownload courseCount={courses.length} demo={snapshot?.demo ?? false} />
                </aside>
            </div>
        </div>
    );
}

function Wayfinding({ busy, onRefresh, demo }: { busy: boolean; onRefresh: () => void; demo: boolean }) {
    return (
        <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
                <nav aria-label="Breadcrumb" className="text-[0.6875rem] uppercase tracking-[0.09em] text-[var(--text-subtle)]">
                    <Link href="/" className={`${FOCUS_CLASS} hover:text-[var(--text-muted)]`}>SRM FLOW</Link>
                    <span aria-hidden="true"> / </span>
                    <span aria-current="page" className="text-[var(--text-muted)]">Timetable</span>
                </nav>
                <h1 className="mt-1 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--text-primary)]">
                    Your timetable
                </h1>
                <p className="mt-1 max-w-[46rem] text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                    Your week, as saved in SRM FLOW. Reminders come from whichever calendar you put it in — Google, or the
                    app you import the .ics file into — not from this screen.
                </p>
            </div>
            <div className="flex items-center gap-2">
                <Link href="/timetable/capture" className={`btn-primary ${PRESS_CLASS} ${FOCUS_CLASS} rounded-[var(--radius-md)]`}>
                    {demo ? 'Capture (demo)' : 'Add or change classes'}
                </Link>
                <ActionButton busy={busy} onClick={onRefresh} ariaLabel="Reload your timetable">
                    Reload
                </ActionButton>
            </div>
        </header>
    );
}

function fallbackConnection(demo: boolean) {
    return {
        connected: false,
        calendarId: 'primary',
        calendarLabel: '',
        scopes: [],
        connectedAt: null,
        expiresAt: null,
        demo,
    };
}
