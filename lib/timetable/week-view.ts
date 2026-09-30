import {
    GRID_END_HOUR,
    GRID_SLOT_MINUTES,
    GRID_START_HOUR,
    IST_OFFSET_MINUTES,
    TEACHING_WEEKDAYS,
    WEEKDAY_FULL_LABELS,
    WEEKDAY_LABELS,
} from './constants';
import { effectiveWindow, firstOccurrenceDate } from './occurrences';
import { addDays, isLocalDate, pad2, timeToMinutes, weekdayOf } from './time';
import type { CourseDraft, CourseKind, LocalDate, LocalTime, StoredCourse, Weekday } from './types';

/**
 * PURE week-view model.
 *
 * The screen renders "courses by weekday with times", which is *not* the same as
 * the occurrence list (`occurrences.ts` expands a whole term, which would be
 * hundreds of rows). These helpers project the weekly pattern onto one displayed
 * week and onto a fixed half-hour grid, so the grid component stays dumb and the
 * layout arithmetic stays unit-testable without a browser.
 *
 * Nothing here imports IO: no Supabase, no `next/headers`, no fetch.
 */

const SLOT_COUNT = (GRID_END_HOUR - GRID_START_HOUR) * (60 / GRID_SLOT_MINUTES);
const GRID_FIRST_MINUTES = GRID_START_HOUR * 60;
const DAYS_IN_WEEK = 7;

function minutesToLabel(minutes: number): string {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** A grid row: one half-hour slot between `GRID_START_HOUR` and `GRID_END_HOUR`. */
export interface GridSlot {
    index: number;
    /** `"HH:MM"` at the top of the slot. */
    label: string;
    minutes: number;
}

/** The campus day is drawn 08:00–18:00; a class outside it is listed in a card, not plotted. */
export function gridSlots(): GridSlot[] {
    return Array.from({ length: SLOT_COUNT }, (_, index) => {
        const minutes = GRID_FIRST_MINUTES + index * GRID_SLOT_MINUTES;
        return { index, minutes, label: minutesToLabel(minutes) };
    });
}

export function gridSlotCount(): number {
    return SLOT_COUNT;
}

/**
 * Slot index a class starts in, or `null` when it is outside the drawn grid.
 * Rounding down to the slot keeps a 09:10 class in the 09:00 row rather than
 * pushing it a whole row down.
 */
export function slotIndexOf(time: LocalTime): number | null {
    const minutes = timeToMinutes(time);
    if (minutes === null) return null;
    if (minutes < GRID_FIRST_MINUTES || minutes >= GRID_FIRST_MINUTES + SLOT_COUNT * GRID_SLOT_MINUTES) return null;
    return Math.floor((minutes - GRID_FIRST_MINUTES) / GRID_SLOT_MINUTES);
}

export interface BlockLayout {
    startSlot: number | null;
    /** Whole slots the class covers; at least 1, so a 20-minute class stays visible. */
    spanSlots: number;
    /** The class runs past the bottom of the drawn grid. */
    clippedBelow: boolean;
}

export function blockLayout(draft: CourseDraft): BlockLayout {
    const startSlot = slotIndexOf(draft.start);
    const startMinutes = timeToMinutes(draft.start);
    const endMinutes = timeToMinutes(draft.end);
    if (startSlot === null || startMinutes === null || endMinutes === null) {
        return { startSlot, spanSlots: 1, clippedBelow: false };
    }
    const needed = Math.max(1, Math.ceil((endMinutes - startMinutes) / GRID_SLOT_MINUTES));
    return {
        startSlot,
        spanSlots: Math.min(needed, SLOT_COUNT - startSlot),
        clippedBelow: startSlot + needed > SLOT_COUNT,
    };
}

/** Earliest first, then by code, so two 09:00 classes read the same way on every load. */
function byTimeThenCode(a: { start: string; code: string }, b: { start: string; code: string }): number {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    return a.code.localeCompare(b.code);
}

/** The distinct weekdays a timetable actually teaches on, in calendar order. */
export function weekdaysInCourses(courses: readonly { weekdays: readonly Weekday[] }[]): Weekday[] {
    const set = new Set<Weekday>();
    for (const course of courses) for (const day of course.weekdays) set.add(day);
    return [...set].sort((a, b) => a - b) as Weekday[];
}

/** Courses bucketed per weekday, every bucket time-sorted. A day with no class is an empty array. */
export function coursesByWeekday(courses: readonly StoredCourse[]): Record<Weekday, StoredCourse[]> {
    const buckets = {} as Record<Weekday, StoredCourse[]>;
    for (let day = 0 as Weekday; day < DAYS_IN_WEEK; day = (day + 1) as Weekday) buckets[day] = [];
    for (const course of courses) {
        for (const day of course.weekdays) {
            if (day >= 0 && day < DAYS_IN_WEEK) buckets[day].push(course);
        }
    }
    for (const day of Object.keys(buckets)) buckets[Number(day) as Weekday].sort(byTimeThenCode);
    return buckets;
}

/** A course as the week grid draws it. */
export interface WeekCell {
    id: string;
    code: string;
    name: string;
    room: string;
    faculty: string;
    kind: CourseKind;
    start: LocalTime;
    end: LocalTime;
    weekdays: Weekday[];
    layout: BlockLayout;
    /** The term window is unusable (missing dates), so no class will ever come of this row. */
    noWindow: boolean;
    /** The term starts after the displayed week: a forecast, shown dimmed and labelled. */
    startsAfterThisWeek: boolean;
    /** The term ended before the displayed week. */
    finished: boolean;
    firstDate: LocalDate | null;
}

function cellOf(course: StoredCourse, weekStartSunday: LocalDate): WeekCell {
    const window = effectiveWindow(course);
    const weekEnd = addDays(weekStartSunday, DAYS_IN_WEEK - 1);
    return {
        id: course.id,
        code: course.code,
        name: course.name,
        room: course.room,
        faculty: course.faculty,
        kind: course.kind,
        start: course.start,
        end: course.end,
        weekdays: [...course.weekdays],
        layout: blockLayout(course),
        noWindow: window === null,
        startsAfterThisWeek: window !== null && window.from > weekEnd,
        finished: window !== null && window.to < weekStartSunday,
        firstDate: firstOccurrenceDate(course),
    };
}

/** One day of the displayed week. */
export interface WeekColumn {
    weekday: Weekday;
    label: string;
    fullLabel: string;
    date: LocalDate;
    cells: WeekCell[];
    /** Minutes of teaching that day, for the "how heavy is Wednesday" line. */
    teachingMinutes: number;
    /** Today, on the real clock the caller supplies. */
    isToday: boolean;
}

export interface WeekView {
    weekStart: LocalDate;
    weekEnd: LocalDate;
    columns: WeekColumn[];
    /** Teaching days with at least one class, so the UI can fold an empty Saturday. */
    activeDays: Weekday[];
    totalCells: number;
    /** Nothing scheduled at all — the empty state decides what that means. */
    isEmpty: boolean;
}

/**
 * The displayed week, from a Sunday-anchored date (`sundayStartOfWeek`) across the
 * campus teaching days Monday to Saturday.
 *
 * A row is listed on every day its `weekdays` covers, even when its term starts
 * next month: hiding it would make the grid silently disagree with the student's
 * timetable, so it is shown and flagged `startsAfterThisWeek` instead. A row whose
 * dates cannot be read at all is flagged `noWindow`, which is what the conflicts
 * banner calls "inert".
 */
export function buildWeekView(
    courses: readonly StoredCourse[],
    weekStartSunday: LocalDate,
    today: LocalDate = weekStartSunday,
): WeekView {
    const buckets = coursesByWeekday(courses);
    const weekEnd = addDays(weekStartSunday, DAYS_IN_WEEK - 1);

    const columns: WeekColumn[] = TEACHING_WEEKDAYS.map((weekday) => {
        const cells = buckets[weekday].map((course) => cellOf(course, weekStartSunday));
        const teachingMinutes = cells.reduce((total, cell) => {
            const start = timeToMinutes(cell.start);
            const end = timeToMinutes(cell.end);
            return start !== null && end !== null && end > start ? total + (end - start) : total;
        }, 0);
        return {
            weekday,
            label: WEEKDAY_LABELS[weekday],
            fullLabel: WEEKDAY_FULL_LABELS[weekday],
            date: addDays(weekStartSunday, weekday),
            cells,
            teachingMinutes,
            isToday: weekdayOf(today) === weekday && addDays(weekStartSunday, weekday) === today,
        };
    });

    const activeDays = columns.filter((column) => column.cells.length > 0).map((column) => column.weekday);
    return {
        weekStart: weekStartSunday,
        weekEnd,
        columns,
        activeDays,
        totalCells: columns.reduce((total, column) => total + column.cells.length, 0),
        isEmpty: activeDays.length === 0,
    };
}

/** The Sunday that starts the week containing `date`. Sunday = 0, so this is a plain subtraction. */
export function sundayStartOfWeek(date: LocalDate): LocalDate {
    return addDays(date, -weekdayOf(date));
}

/** Monday-anchored step from one displayed week to the next or previous. */
export function shiftWeek(weekStartSunday: LocalDate, weeks: number): LocalDate {
    return addDays(weekStartSunday, weeks * DAYS_IN_WEEK);
}

/** `"Mon, Wed"` for the day chip on a course card. */
export function weekdayChips(weekdays: readonly Weekday[]): string {
    return [...new Set(weekdays)]
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((day) => WEEKDAY_LABELS[day])
        .join(', ');
}

/** `"09:00–10:00"`, used on a card and in its aria text. */
export function timeRangeLabel(start: LocalTime, end: LocalTime): string {
    return `${start}–${end}`;
}

/** `"3 h 30 m"`, for a day's load line. */
export function teachingMinutesLabel(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export interface NextClass {
    course: StoredCourse;
    date: LocalDate;
    /** Minutes until it starts; `0` when it is running right now. */
    minutesAway: number;
    isToday: boolean;
    inProgress: boolean;
    /** Day label + time, ready for the wayfinding line. */
    label: string;
}

/**
 * "What is my next class?" — the wayfinding line at the top of the week screen.
 *
 * The clock is injected, so a test can prove it neither picks a class from a
 * finished term nor calls this morning's lecture "next" at 4 pm.
 */
export function nextClass(
    courses: readonly StoredCourse[],
    now: { date: LocalDate; time: LocalTime },
): NextClass | null {
    if (!isLocalDate(now.date)) return null;
    const nowMinutes = timeToMinutes(now.time) ?? 0;

    for (let offset = 0; offset < DAYS_IN_WEEK; offset += 1) {
        const date = addDays(now.date, offset);
        const weekday = weekdayOf(date) as Weekday;
        const candidates = courses
            .filter((course) => course.weekdays.includes(weekday))
            .filter((course) => {
                const window = effectiveWindow(course);
                return window !== null && date >= window.from && date <= window.to;
            })
            .sort(byTimeThenCode);

        for (const course of candidates) {
            const start = timeToMinutes(course.start);
            const end = timeToMinutes(course.end);
            if (start === null || end === null) continue;
            if (offset === 0 && end <= nowMinutes) continue;
            const minutesAway = Math.max(0, offset * 1440 + start - nowMinutes);
            return {
                course,
                date,
                minutesAway,
                isToday: offset === 0,
                inProgress: offset === 0 && nowMinutes >= start,
                label: `${offset === 0 ? 'Today' : WEEKDAY_FULL_LABELS[weekday]} ${course.start}`,
            };
        }
    }
    return null;
}

/** Rows that can never produce a class — no readable window, or no weekday. A warning, not a crash. */
export function inertCourses(courses: readonly StoredCourse[]): StoredCourse[] {
    return courses.filter((course) => effectiveWindow(course) === null || course.weekdays.length === 0);
}

/** Courses whose times fall outside the drawn grid; listed under the grid instead of vanishing. */
export function outsideGridCourses(courses: readonly StoredCourse[]): StoredCourse[] {
    return courses.filter((course) => slotIndexOf(course.start) === null);
}

/**
 * A cell placed in a day column: which grid row it starts on, how many rows it
 * covers, and how wide it is. Two classes that genuinely overlap share the
 * column instead of painting over each other, which is what makes a misread
 * timetable visible rather than invisible.
 */
export interface PlacedCell {
    cell: WeekCell;
    startSlot: number;
    spanSlots: number;
    /** 0-based lane within the cluster. */
    lane: number;
    /** Lanes in this cluster; the cell gets `1 / lanes` of the column width. */
    lanes: number;
}

interface TimedCell {
    cell: WeekCell;
    startSlot: number;
    endSlot: number;
    lane: number;
}

/** Cells that cannot be plotted (no readable start) are returned separately. */
export function placeCellsInColumn(cells: readonly WeekCell[]): { placed: PlacedCell[]; unplotted: WeekCell[] } {
    const timed: TimedCell[] = [];
    const unplotted: WeekCell[] = [];

    for (const cell of cells) {
        const slot = slotIndexOf(cell.start);
        if (slot === null) {
            unplotted.push(cell);
            continue;
        }
        const minutes = timeToMinutes(cell.start);
        const endMinutes = timeToMinutes(cell.end);
        const span = minutes !== null && endMinutes !== null && endMinutes > minutes
            ? Math.ceil((endMinutes - minutes) / GRID_SLOT_MINUTES)
            : 1;
        timed.push({ cell, startSlot: slot, endSlot: slot + Math.max(1, span), lane: 0 });
    }

    timed.sort((a, b) => (a.startSlot - b.startSlot) || (a.endSlot - b.endSlot));

    const placed: PlacedCell[] = [];
    let cluster: TimedCell[] = [];
    let clusterEnd = -1;

    const flush = () => {
        if (cluster.length === 0) return;
        const lanes = Math.max(...cluster.map((item) => item.lane)) + 1;
        for (const item of cluster) {
            placed.push({
                cell: item.cell,
                startSlot: item.startSlot,
                spanSlots: Math.max(1, Math.min(item.endSlot, SLOT_COUNT) - item.startSlot),
                lane: item.lane,
                lanes,
            });
        }
        cluster = [];
    };

    for (const item of timed) {
        if (cluster.length > 0 && item.startSlot >= clusterEnd) flush();
        const busy = new Set(cluster.filter((c) => c.endSlot > item.startSlot).map((c) => c.lane));
        let lane = 0;
        while (busy.has(lane)) lane += 1;
        item.lane = lane;
        cluster.push(item);
        clusterEnd = Math.max(clusterEnd, item.endSlot);
    }
    flush();

    return { placed, unplotted };
}

/** Total class minutes per weekday, for the "busiest day" line under the grid. */
export function minutesByWeekday(courses: readonly StoredCourse[]): Record<Weekday, number> {
    const totals = {} as Record<Weekday, number>;
    for (let day = 0 as Weekday; day < DAYS_IN_WEEK; day = (day + 1) as Weekday) totals[day] = 0;
    for (const course of courses) {
        const start = timeToMinutes(course.start);
        const end = timeToMinutes(course.end);
        if (start === null || end === null || end <= start) continue;
        for (const day of course.weekdays) totals[day] += end - start;
    }
    return totals;
}

const MONTH_ABBREVIATIONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * The campus date and wall-clock time, from an injected epoch.
 *
 * Computed on the server and passed down, because a client component that reads
 * its own clock renders one thing on the server and another on hydration — and a
 * student in a different timezone would see "today" move under them.
 */
export function campusClock(nowMs: number = Date.now()): { date: LocalDate; time: LocalTime } {
    const shifted = new Date(nowMs + IST_OFFSET_MINUTES * 60_000);
    return {
        date: `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`,
        time: `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`,
    };
}

/**
 * `"28 Sep"` from `"YYYY-MM-DD"`.
 *
 * Deliberately not `toLocaleDateString`: the displayed day must not depend on the
 * runtime locale or the host timezone, and a Sunday-anchored ISO string is already
 * the day the student means.
 */
export function formatDayShort(date: LocalDate): string {
    if (!isLocalDate(date)) return date;
    const parts = date.split('-');
    const month = Number(parts[1]) - 1;
    return `${Number(parts[2])} ${MONTH_ABBREVIATIONS[month] ?? parts[1]}`;
}

/** `"28 Sep – 4 Oct 2026"`, the label above the week grid. */
export function formatWeekRange(weekStartSunday: LocalDate): string {
    if (!isLocalDate(weekStartSunday)) return weekStartSunday;
    const end = addDays(weekStartSunday, DAYS_IN_WEEK - 1);
    const sameMonth = weekStartSunday.slice(0, 7) === end.slice(0, 7);
    const left = sameMonth ? `${Number(weekStartSunday.slice(8))} ${MONTH_ABBREVIATIONS[Number(weekStartSunday.slice(5, 7)) - 1] ?? ''}`.trim() : formatDayShort(weekStartSunday);
    return `${left} – ${formatDayShort(end)} ${end.slice(0, 4)}`;
}
