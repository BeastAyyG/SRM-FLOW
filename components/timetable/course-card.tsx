'use client';

import Link from 'next/link';

import { WEEKDAY_LABELS } from '@/lib/timetable/constants';
import type { WeekCell } from '@/lib/timetable/week-view';
import { weekdayChips } from '@/lib/timetable/week-view';
import type { CourseKind, SyncStatusValue, Weekday } from '@/lib/timetable/types';

import { FOCUS_CLASS, KindChip, PRESS_CLASS, StatusDot } from './shared';

/**
 * One class, as a card. Both a `StoredCourse` and a `WeekCell` satisfy this
 * shape, so the week grid, the course list and the capture review all draw the
 * same thing and cannot disagree about what a class looks like.
 */
export interface CourseCardData {
    id: string;
    code: string;
    name: string;
    room: string;
    faculty: string;
    kind: CourseKind;
    start: string;
    end: string;
    weekdays: readonly Weekday[];
}

interface CourseCardProps {
    course: CourseCardData;
    /** Conflicted on this day: called out on the card, not only in the banner. */
    conflicted?: boolean;
    status?: SyncStatusValue;
    /** The grid cell, when the card is placed in a week rather than a list. */
    cell?: WeekCell;
    /** Which day this card stands for, when the caller knows it. */
    weekday?: Weekday;
    href?: string;
    dense?: boolean;
}

export function CourseCard({ course, conflicted, status, cell, weekday, href, dense }: CourseCardProps) {
    const title = course.code ? `${course.code} ${course.name}` : course.name;
    const days = cell ? weekdayChips(course.weekdays) : weekdayChips(course.weekdays);
    const forecast = cell?.startsAfterThisWeek && cell.firstDate ? `Starts ${cell.firstDate}` : null;
    const finished = cell?.finished ? 'Term ended' : null;
    const inert = cell?.noWindow ? 'No usable term dates' : null;
    const link = href ?? `/timetable/courses/${course.id}`;

    const body = (
        <>
            <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[0.8125rem] leading-[1.25] tracking-[-0.01em] text-[var(--text-secondary)]">
                    {course.start}–{course.end}
                </span>
                <KindChip kind={course.kind} />
            </div>

            <p className="mt-1 truncate text-[0.875rem] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--text-primary)]">
                {title}
            </p>

            {dense ? null : (
                <p className="mt-0.5 truncate text-[0.75rem] leading-[1.4] text-[var(--text-muted)]">
                    {course.room ? course.room : 'Room not set'}
                    {course.faculty ? ` · ${course.faculty}` : ''}
                </p>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.6875rem] text-[var(--text-subtle)]">
                <span className="font-mono tracking-[0.04em]">{days}</span>
                {weekday !== undefined ? (
                    <span className="uppercase tracking-[0.08em]">{WEEKDAY_LABELS[weekday]}</span>
                ) : null}
            </div>

            {inert || finished || forecast ? (
                <p className="mt-1 text-[0.6875rem] leading-[1.4] text-[var(--warning)]">
                    {inert ?? finished ?? forecast}
                </p>
            ) : null}

            {conflicted ? (
                <p className="mt-1 flex items-start gap-1.5 text-[0.75rem] leading-[1.4] text-[var(--error)]">
                    <span aria-hidden="true">▲</span>
                    <span>Overlaps another class this day.</span>
                </p>
            ) : null}

            {status ? <div className="mt-1.5"><StatusDot status={status} /></div> : null}
        </>
    );

    if (cell?.layout && cell.layout.startSlot === null) {
        // Outside the drawn grid: still a class, so it stays readable rather than
        // disappearing because 07:30 is before our first row.
        return (
            <Link
                href={link}
                className={`${FOCUS_CLASS} ${PRESS_CLASS} block rounded-[var(--radius-md)] border border-dashed border-[var(--glass-border)] px-3 py-2`}
            >
                {body}
            </Link>
        );
    }

    return (
        <Link
            href={link}
            aria-label={`${title}, ${course.start} to ${course.end}${course.room ? `, ${course.room}` : ''}`}
            className={`${FOCUS_CLASS} ${PRESS_CLASS} block h-full overflow-hidden rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-elevated)] px-2.5 py-2 hover:border-[var(--glass-border-hover)] motion-safe:transition-[transform,border-color] motion-safe:duration-200 ${conflicted ? 'border-[var(--error)]' : ''} ${cell?.startsAfterThisWeek || cell?.finished ? 'opacity-70' : ''}`}
        >
            {body}
        </Link>
    );
}

/** The same card without a link, for the read-only signed-out state. */
export function CourseCardStatic({ course, weekday }: { course: CourseCardData; weekday?: Weekday }) {
    return (
        <div className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-elevated)] px-2.5 py-2">
            <CourseCard course={course} weekday={weekday} href="" />
        </div>
    );
}
