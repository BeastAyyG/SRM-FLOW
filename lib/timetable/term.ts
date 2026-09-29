import { addDays, pad2, weekdayOf } from './time';
import type { LocalDate, Weekday } from './types';

/**
 * PURE term-calendar helpers.
 *
 * SRM AP runs odd/even semesters on fixed windows, and there is no API to read
 * them, so the student (or the demo) supplies the dates. Everything that needs a
 * default term gets it from here rather than inventing a date at the call site.
 */

/** A plausible current academic window: odd semester 2026. */
export const DEFAULT_TERM_START: LocalDate = '2026-07-27';
export const DEFAULT_TERM_END: LocalDate = '2026-12-05';

/** How many weeks of a term we push by default; the whole window is cheap for Google. */
export const MAX_SYNC_WEEKS = 24;

/** The teaching-week count a semester normally has. */
export const STANDARD_TEACHING_WEEKS = 16;

/** Today's date in IST, from an injected epoch so tests are deterministic. */
export function istToday(nowMs: number = Date.now()): LocalDate {
    const shifted = new Date(nowMs + 330 * 60_000);
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** The Sunday that starts the week containing `date`. */
export function weekStart(date: LocalDate): LocalDate {
    return addDays(date, -weekdayOf(date));
}

/** The seven dates of a week, Sunday first. */
export function weekDates(start: LocalDate): LocalDate[] {
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export const WEEK_INDEX_SPAN = 7;

/** Which teaching week of the term a date is in; 0 before the term, -1 sentinel avoided. */
export function weekNumberOf(date: LocalDate, termStart: LocalDate): number {
    const firstMonday = firstTeachingWeekStart(termStart);
    const target = weekStart(date);
    if (target < firstMonday) return 0;
    const days = Math.round((Date.UTC(...splitIso(target)) - Date.UTC(...splitIso(firstMonday))) / 86_400_000);
    return Math.floor(days / WEEK_INDEX_SPAN) + 1;
}

function splitIso(date: LocalDate): [number, number, number] {
    const [y, m, d] = date.split('-').map(Number);
    return [y, m - 1, d];
}

/**
 * The Monday on or after `termStart`. Semester start dates land on all kinds of
 * days, and a "week 1" that begins mid-week is more confusing than helpful.
 */
export function firstTeachingWeekStart(termStart: LocalDate): LocalDate {
    const day = weekdayOf(termStart);
    if (day === 0) return addDays(termStart, 1);
    if (day === 1) return termStart;
    return addDays(termStart, 8 - day);
}

/** Does this date fall inside the term at all? */
export function isInTerm(date: LocalDate, termStart: LocalDate, termEnd: LocalDate): boolean {
    return date >= termStart && date <= termEnd;
}

/** Clamp a display window so a 2-year term cannot render 700 rows. */
export function clampWindow(from: LocalDate, to: LocalDate, maxDays: number): { from: LocalDate; to: LocalDate } {
    const distance = Math.round((Date.UTC(...splitIso(to)) - Date.UTC(...splitIso(from))) / 86_400_000);
    if (distance <= maxDays) return { from, to };
    return { from, to: addDays(from, maxDays) };
}

/** The default capture window for a new timetable. */
export function defaultTermWindow(nowMs: number = Date.now()): { termStart: LocalDate; termEnd: LocalDate } {
    const today = istToday(nowMs);
    if (today > DEFAULT_TERM_END || today < DEFAULT_TERM_START) {
        // Outside the known window: assume the next odd semester, unchanged.
        return { termStart: DEFAULT_TERM_START, termEnd: DEFAULT_TERM_END };
    }
    return { termStart: today, termEnd: DEFAULT_TERM_END };
}

/** Weekday set for a week, used by the ICS preview and the planner summary. */
export function weekdaysInWindow(dates: readonly LocalDate[]): Weekday[] {
    const set = new Set<Weekday>();
    for (const date of dates) set.add(weekdayOf(date));
    return [...set].sort() as Weekday[];
}
