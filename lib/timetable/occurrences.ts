import { MAX_COURSES_PER_STUDENT } from './constants';
import {
    addDays,
    daysBetween,
    epochMsToUtcIso,
    isLocalDate,
    istToEpochMs,
    timeToMinutes,
    weekdayOf,
} from './time';
import type { CourseDraft, LocalDate, Occurrence, Weekday } from './types';

/**
 * PURE occurrence expansion: turn "lecture on Tue/Thu 09:00" into the dated list
 * of classes inside a term window. Everything downstream (week view, conflict
 * detection, sync) reads this, so the boundary rules are stated here once.
 */

/** Hard stop so a malformed term window cannot allocate unbounded memory. */
export const MAX_OCCURRENCES_PER_COURSE = 400;

export interface ExpansionWindow {
    /** Defaults to the course term start. */
    from?: LocalDate;
    /** Defaults to the course term end. */
    to?: LocalDate;
}

/**
 * The effective window: the intersection of the course term and the caller's
 * window. Both ends are inclusive — the first class on `termStart` and the last
 * class on `termEnd` both count. `YYYY-MM-DD` compares correctly as text.
 */
export function effectiveWindow(
    course: CourseDraft,
    window: ExpansionWindow = {},
): { from: LocalDate; to: LocalDate } | null {
    const { termStart, termEnd } = course;
    if (!isLocalDate(termStart) || !isLocalDate(termEnd) || daysBetween(termStart, termEnd) < 0) return null;

    let from = termStart;
    let to = termEnd;
    if (window.from && isLocalDate(window.from) && window.from > from) from = window.from;
    if (window.to && isLocalDate(window.to) && window.to < to) to = window.to;

    if (daysBetween(from, to) < 0) return null;
    return { from, to };
}

/**
 * Expand one course into its dated occurrences.
 *
 * Boundary rules, all covered by tests:
 * - a class exactly on `termStart` is included (first week is not skipped);
 * - a class exactly on `termEnd` is included (last week is not truncated);
 * - a course starting mid-term produces nothing before its own `termStart`;
 * - a lab on one weekday produces one occurrence per matching day only;
 * - a window entirely outside the term produces `[]`, never a negative loop.
 */
export function expandCourse(course: CourseDraft & { id?: string }, window: ExpansionWindow = {}): Occurrence[] {
    const bounds = effectiveWindow(course, window);
    if (!bounds) return [];

    const startMinutes = timeToMinutes(course.start);
    const endMinutes = timeToMinutes(course.end);
    // An unreadable or inverted slot expands to nothing rather than to a wrong
    // event: validation owns the error message, this owns the safety.
    if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) return [];

    const start = course.start;
    const end = course.end;
    const days = new Set<Weekday>(course.weekdays);
    if (days.size === 0) return [];

    const occurrences: Occurrence[] = [];
    const total = daysBetween(bounds.from, bounds.to) + 1;
    const limit = Math.min(total, MAX_OCCURRENCES_PER_COURSE);

    for (let i = 0; i < limit; i += 1) {
        const date = addDays(bounds.from, i);
        const weekday = weekdayOf(date);
        if (!days.has(weekday)) continue;

        const startMs = istToEpochMs(date, start);
        const endMs = istToEpochMs(date, end);
        if (startMs === null || endMs === null || endMs <= startMs) continue;

        occurrences.push({
            courseId: course.id ?? '',
            courseCode: course.code,
            courseName: course.name,
            kind: course.kind,
            room: course.room,
            faculty: course.faculty,
            weekday,
            date,
            startUtc: epochMsToUtcIso(startMs),
            endUtc: epochMsToUtcIso(endMs),
            startLocal: start,
            endLocal: end,
        });
    }
    return occurrences;
}

/** Expansion for a whole timetable, keyed by course id. */
export function expandAll(courses: readonly (CourseDraft & { id: string })[], window: ExpansionWindow = {}): Map<string, Occurrence[]> {
    const map = new Map<string, Occurrence[]>();
    for (const course of courses.slice(0, MAX_COURSES_PER_STUDENT)) {
        map.set(course.id, expandCourse(course, window));
    }
    return map;
}

/** Every occurrence of every course in a window, sorted by start then course code. */
export function expandFlat(courses: readonly (CourseDraft & { id: string })[], window: ExpansionWindow = {}): Occurrence[] {
    return [...expandAll(courses, window).values()].flat().sort((a, b) => {
        if (a.startUtc !== b.startUtc) return a.startUtc < b.startUtc ? -1 : 1;
        return a.courseCode.localeCompare(b.courseCode);
    });
}

/** The first date on which a course actually meets — used by the week view. */
export function firstOccurrenceDate(course: CourseDraft): LocalDate | null {
    const bounds = effectiveWindow(course);
    if (!bounds) return null;
    const days = new Set(course.weekdays);
    const total = daysBetween(bounds.from, bounds.to) + 1;
    for (let i = 0; i < Math.min(total, MAX_OCCURRENCES_PER_COURSE); i += 1) {
        const date = addDays(bounds.from, i);
        if (days.has(weekdayOf(date))) return date;
    }
    return null;
}
