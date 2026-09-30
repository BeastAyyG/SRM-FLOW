'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { deleteCourseAction, syncCourseAction, updateCourseAction } from '@/app/actions/timetable';
import { COURSE_KINDS, TEACHING_WEEKDAYS, WEEKDAY_LABELS } from '@/lib/timetable/constants';
import { timeRangeLabel } from '@/lib/timetable/week-view';
import { normalizeWeekdays, validateDraft } from '@/lib/timetable/validate';
import type { CourseDraft, CourseKind, CourseSyncRecordView, StoredCourse, Weekday } from '@/lib/timetable/types';

import { ActionButton, FOCUS_CLASS, Field, PRESS_CLASS, ResultLine, SectionTitle, StatusDot, SURFACE_CLASS } from './shared';

/**
 * One class, on its own address.
 *
 * The grid cell cannot hold the whole record and the student needs somewhere to
 * correct a misread room without re-capturing everything, so this page is the deep
 * link from each card: the fields, what is on Google for this course, and the two
 * actions that change it.
 */
export function CourseDetail({
    course,
    record,
    connected,
    demo,
}: {
    course: StoredCourse | null;
    record: CourseSyncRecordView | null;
    connected: boolean;
    demo: boolean;
}) {
    if (!course) {
        return (
            <div className="mx-auto max-w-2xl px-4 py-8">
                <ResultLine
                    tone="error"
                    message="That class is not in your timetable."
                    hint="It may have been deleted, or the link is from another account. Your week view is the place to start again."
                />
                <Link href="/timetable" className={`btn-secondary ${PRESS_CLASS} ${FOCUS_CLASS} mt-3`}>
                    Back to my week
                </Link>
            </div>
        );
    }

    return <CourseEditor course={course} record={record} connected={connected} demo={demo} />;
}

function CourseEditor({
    course,
    record,
    connected,
    demo,
}: {
    course: StoredCourse;
    record: CourseSyncRecordView | null;
    connected: boolean;
    demo: boolean;
}) {
    const [draft, setDraft] = useState<CourseDraft>({
        code: course.code,
        name: course.name,
        room: course.room,
        faculty: course.faculty,
        weekdays: [...course.weekdays],
        termStart: course.termStart,
        termEnd: course.termEnd,
        start: course.start,
        end: course.end,
        kind: course.kind,
    });
    const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; message: string; hint: string | null } | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const router = useRouter();

    const issues = validateDraft(draft).issues;
    const patch = (values: Partial<CourseDraft>) => setDraft((current) => ({ ...current, ...values }));

    async function save() {
        setBusy(true);
        const result = await updateCourseAction(course.id, draft);
        setBusy(false);
        setNotice(result.ok
            ? { tone: 'ok', message: 'Saved.', hint: demo ? 'Demo mode: kept on this screen only.' : (result.data ? null : 'Reload the week view to see it.') }
            : { tone: 'error', message: result.error ?? 'Could not save that.', hint: result.hint });
    }

    async function syncOne() {
        setBusy(true);
        const result = await syncCourseAction(course.id);
        setBusy(false);
        setNotice(result.ok && result.data
            ? { tone: result.data.outcome === 'failed' ? 'error' : 'ok', message: `${result.data.outcome}: ${result.data.message}`, hint: null }
            : { tone: 'error', message: result.error ?? 'Could not sync this course.', hint: result.hint });
    }

    async function remove() {
        setBusy(true);
        const result = await deleteCourseAction(course.id);
        setBusy(false);
        if (!result.ok) {
            setNotice({ tone: 'error', message: result.error ?? 'Could not delete that.', hint: result.hint });
            setConfirmDelete(false);
            return;
        }
        router.replace('/timetable');
    }

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
            <header>
                <nav aria-label="Breadcrumb" className="text-[0.6875rem] uppercase tracking-[0.09em] text-[var(--text-subtle)]">
                    <Link href="/" className={`${FOCUS_CLASS} hover:text-[var(--text-muted)]`}>SRM FLOW</Link>
                    <span aria-hidden="true"> / </span>
                    <Link href="/timetable" className={`${FOCUS_CLASS} hover:text-[var(--text-muted)]`}>Timetable</Link>
                    <span aria-hidden="true"> / </span>
                    <span aria-current="page" className="text-[var(--text-muted)]">{course.code || course.name}</span>
                </nav>
                <h1 className="mt-1 text-[1.625rem] font-semibold leading-[1.12] tracking-[-0.03em] text-[var(--text-primary)]">
                    {course.name || course.code}
                </h1>
                <p className="mt-1 text-[0.8125rem] text-[var(--text-muted)]">
                    <span className="font-mono text-[var(--text-secondary)]">{timeRangeLabel(draft.start, draft.end)}</span>
                    {' '}· saved from {course.source} · you confirmed these rows before they were stored
                </p>
            </header>

            <section className={`${SURFACE_CLASS} flex flex-col gap-3`} aria-label="Class details">
                <SectionTitle hint="Fix one field without re-capturing the whole timetable.">Edit this class</SectionTitle>

                {notice ? <ResultLine tone={notice.tone} message={notice.message} hint={notice.hint} /> : null}
                {issues.length > 0 ? (
                    <ul className="rounded-[var(--radius-md)] border border-[var(--error)] px-3 py-2">
                        {issues.map((issue) => (
                            <li key={`${issue.field}-${issue.message}`} className="text-[0.75rem] leading-[1.5] text-[var(--error)]">
                                {issue.message}
                            </li>
                        ))}
                    </ul>
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field id="code" label="Course code">
                        <input id="code" className="input" value={draft.code} onChange={(event) => patch({ code: event.target.value })} />
                    </Field>
                    <Field id="name" label="Course name">
                        <input id="name" className="input" value={draft.name} onChange={(event) => patch({ name: event.target.value })} />
                    </Field>
                    <Field id="room" label="Room">
                        <input id="room" className="input" value={draft.room} onChange={(event) => patch({ room: event.target.value })} />
                    </Field>
                    <Field id="faculty" label="Faculty">
                        <input id="faculty" className="input" value={draft.faculty} onChange={(event) => patch({ faculty: event.target.value })} />
                    </Field>
                    <Field id="start" label="Starts" hint="24-hour HH:MM">
                        <input id="start" className="input font-mono" value={draft.start} onChange={(event) => patch({ start: event.target.value })} />
                    </Field>
                    <Field id="end" label="Ends">
                        <input id="end" className="input font-mono" value={draft.end} onChange={(event) => patch({ end: event.target.value })} />
                    </Field>
                    <Field id="kind" label="Type of class">
                        <select id="kind" className="input" value={draft.kind} onChange={(event) => patch({ kind: event.target.value as CourseKind })}>
                            {COURSE_KINDS.map((kind) => (
                                <option key={kind.value} value={kind.value}>{kind.label}</option>
                            ))}
                        </select>
                    </Field>
                    <Field id="term-start" label="Meets from">
                        <input id="term-start" type="date" className="input font-mono" value={draft.termStart} onChange={(event) => patch({ termStart: event.target.value })} />
                    </Field>
                    <Field id="term-end" label="Meets until">
                        <input id="term-end" type="date" className="input font-mono" value={draft.termEnd} onChange={(event) => patch({ termEnd: event.target.value })} />
                    </Field>
                </div>

                <fieldset>
                    <legend className="mb-1 text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">Meets on</legend>
                    <div className="flex flex-wrap gap-1.5">
                        {TEACHING_WEEKDAYS.map((day) => {
                            const pressed = draft.weekdays.includes(day as Weekday);
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    aria-pressed={pressed}
                                    disabled={busy}
                                    onClick={() =>
                                        patch({
                                            weekdays: normalizeWeekdays(
                                                pressed ? draft.weekdays.filter((value) => value !== day) : [...draft.weekdays, day],
                                            ),
                                        })
                                    }
                                    className={`${FOCUS_CLASS} ${PRESS_CLASS} h-9 min-w-[3rem] rounded-[var(--radius-md)] border text-[0.75rem] font-medium ${
                                        pressed
                                            ? 'border-[var(--brand)] bg-[var(--error-bg)] text-[var(--text-primary)]'
                                            : 'border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                                    }`}
                                >
                                    {WEEKDAY_LABELS[day]}
                                </button>
                            );
                        })}
                    </div>
                </fieldset>

                <div className="flex flex-wrap gap-2 border-t border-[var(--glass-border)] pt-3">
                    <ActionButton variant="primary" busy={busy} disabled={issues.length > 0} onClick={() => void save()}>
                        Save changes
                    </ActionButton>
                    <Link href="/timetable" className={`btn-secondary ${PRESS_CLASS} ${FOCUS_CLASS}`}>
                        Back to my week
                    </Link>
                </div>
            </section>

            <section className={`${SURFACE_CLASS} flex flex-col gap-3`} aria-label="Calendar and deletion">
                <SectionTitle hint={record ? null : 'This class has never been sent to a calendar.'}>
                    On the calendar
                </SectionTitle>
                {record ? (
                    <div className="flex flex-col gap-2">
                        <StatusDot status={record.status} />
                        {record.lastSyncedAt ? (
                            <p className="text-[0.75rem] text-[var(--text-subtle)]">
                                Last change pushed {record.lastSyncedAt.slice(0, 10)} · event id {record.eventIdPreview ?? 'unknown'}…
                            </p>
                        ) : null}
                        {record.message ? <ResultLine tone="error" message={record.message} /> : null}
                    </div>
                ) : null}

                <div className="flex flex-wrap gap-2">
                    <ActionButton busy={busy} disabled={!connected} onClick={() => void syncOne()}>
                        {demo ? 'Sync this class (simulated)' : 'Sync this class now'}
                    </ActionButton>
                    {confirmDelete ? (
                        <>
                            <ActionButton
                                variant="primary"
                                busy={busy}
                                onClick={() => void remove()}
                                ariaLabel={`Confirm deleting ${course.code || course.name} and its calendar event`}
                            >
                                Yes, delete it
                            </ActionButton>
                            <ActionButton onClick={() => setConfirmDelete(false)} disabled={busy}>
                                Keep it
                            </ActionButton>
                        </>
                    ) : (
                        <ActionButton busy={busy} onClick={() => setConfirmDelete(true)} ariaLabel={`Delete ${course.code || course.name}`}>
                            Delete this class
                        </ActionButton>
                    )}
                </div>
                <p className="text-[0.75rem] leading-[1.45] text-[var(--text-subtle)]">
                    Deleting removes the class here and, if it is on Google Calendar, that event too — the event is
                    deleted first, precisely so no orphan is left behind. {record?.hasEvent ? 'This one has an event.' : 'This one has nothing to remove.'}
                </p>
            </section>
        </div>
    );
}
