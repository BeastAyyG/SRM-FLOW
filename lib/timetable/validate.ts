import { MAX_COURSES_PER_STUDENT } from './constants';
import { isLocalDate, timeToMinutes, weekdayOf } from './time';
import type { CourseDraft, CourseKind, CourseSource, Weekday } from './types';

/**
 * PURE validation + normalisation. Every capture path (Gemini, .ics, CSV, manual
 * grid, demo seed) funnels through here before anything is saved, so the three
 * inputs really do land in one shape.
 *
 * Validation is designed to be driven per-field from the editor, not only on
 * submit — the brief's "inline, not on submit" rule.
 */

export type FieldIssue = { field: keyof CourseDraft | 'weekdays'; message: string };

export interface DraftValidation {
    ok: boolean;
    issues: FieldIssue[];
    /** Normalised copy; `null` when the draft is not storable. */
    value: CourseDraft | null;
}

export const COURSE_KIND_VALUES: readonly CourseKind[] = ['lecture', 'lab', 'tutorial'];
export const SOURCE_VALUES: readonly CourseSource[] = ['gemini', 'ics', 'csv', 'manual', 'demo'];

const SHORT_TEXT = 120;

function clean(value: unknown, max = SHORT_TEXT): string {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

export function normalizeKind(value: unknown): CourseKind {
    const text = clean(value).toLowerCase();
    if (COURSE_KIND_VALUES.includes(text as CourseKind)) return text as CourseKind;
    if (/lab|practical|workshop/.test(text)) return 'lab';
    if (/tutorial|tut|seminar|discussion/.test(text)) return 'tutorial';
    return 'lecture';
}

export function normalizeWeekdays(value: unknown): Weekday[] {
    const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,/;&+]+/) : [value];
    const days = new Set<Weekday>();
    for (const item of raw) {
        const n = typeof item === 'number' ? item : Number(item);
        if (Number.isInteger(n) && n >= 0 && n <= 6) days.add(n as Weekday);
    }
    return [...days].sort() as Weekday[];
}

/** Does the declared weekday set actually match the weekday of `termStart`? Used by the editor's warning tier. */
export function weekdayMismatch(draft: CourseDraft): boolean {
    if (!isLocalDate(draft.termStart) || draft.weekdays.length === 0) return false;
    return !draft.weekdays.includes(weekdayOf(draft.termStart));
}

export interface ValidateOptions {
    /**
     * Capture paths may legitimately produce a row with no term dates yet (a
     * campus grid rarely prints them), so they validate with this off and let the
     * student set the window. Saving always goes through the strict path.
     */
    requireTermDates?: boolean;
}

/**
 * Validate one draft. `issues` is ordered so the first entry is the most useful
 * thing to show under the offending field.
 */
export function validateDraft(input: Partial<CourseDraft>, options: ValidateOptions = {}): DraftValidation {
    const requireTermDates = options.requireTermDates !== false;
    const issues: FieldIssue[] = [];

    const name = clean(input.name);
    const code = clean(input.code);
    const room = clean(input.room, 60);
    const faculty = clean(input.faculty, 80);
    const kind = normalizeKind(input.kind);
    const weekdays = normalizeWeekdays(input.weekdays);
    const termStart = isLocalDate(input.termStart) ? input.termStart : '';
    const termEnd = isLocalDate(input.termEnd) ? input.termEnd : '';
    const start = timeToMinutes(input.start ?? '') !== null ? (input.start as string) : '';
    const end = timeToMinutes(input.end ?? '') !== null ? (input.end as string) : '';

    if (!name && !code) issues.push({ field: 'name', message: 'Give the course a name or a code — one of the two is required.' });
    if (weekdays.length === 0) issues.push({ field: 'weekdays', message: 'Pick at least one weekday.' });
    if (requireTermDates && !termStart) issues.push({ field: 'termStart', message: 'Term start date is missing or not YYYY-MM-DD.' });
    if (requireTermDates && !termEnd) issues.push({ field: 'termEnd', message: 'Term end date is missing or not YYYY-MM-DD.' });
    if (termStart && termEnd && termEnd < termStart) {
        issues.push({ field: 'termEnd', message: 'Term ends before it starts.' });
    }
    if (!start) issues.push({ field: 'start', message: 'Start time must be HH:MM (24-hour).' });
    if (!end) issues.push({ field: 'end', message: 'End time must be HH:MM (24-hour).' });
    if (start && end) {
        const s = timeToMinutes(start);
        const e = timeToMinutes(end);
        if (s !== null && e !== null && e <= s) {
            issues.push({ field: 'end', message: 'The class ends at or before it starts.' });
        } else if (s !== null && e !== null && e - s > 300) {
            issues.push({ field: 'end', message: 'That is more than 5 hours — check the slot.' });
        }
    }

    const ok = issues.length === 0;
    const value: CourseDraft | null = ok
        ? { code, name, room, faculty, weekdays, termStart, termEnd, start, end, kind }
        : null;

    return { ok, issues, value };
}

export interface BulkValidation {
    ok: boolean;
    drafts: CourseDraft[];
    /** Aligned with the input index, so an error can be shown next to the right row. */
    perRow: FieldIssue[][];
    errors: string[];
    warnings: string[];
}

/** Validate a whole captured batch, including the cross-row rules. */
export function validateDrafts(rows: readonly Partial<CourseDraft>[]): BulkValidation {
    const drafts: CourseDraft[] = [];
    const perRow: FieldIssue[][] = [];
    const errors: string[] = [];
    const warnings: string[] = [];

    rows.forEach((row, index) => {
        const result = validateDraft(row);
        perRow.push(result.issues);
        if (result.value) drafts.push(result.value);
        else errors.push(`Row ${index + 1}: ${result.issues.map((i) => i.message).join(' ')}`);
    });

    if (rows.length > MAX_COURSES_PER_STUDENT) {
        errors.push(`That is ${rows.length} courses; the limit is ${MAX_COURSES_PER_STUDENT}.`);
    }

    const seen = new Map<string, number>();
    drafts.forEach((draft, index) => {
        const key = `${draft.code}|${draft.weekdays.join(',')}|${draft.start}`;
        const previous = seen.get(key);
        if (previous !== undefined) {
            warnings.push(`Row ${index + 1} looks like a duplicate of row ${previous + 1}.`);
        }
        seen.set(key, index);
        if (weekdayMismatch(draft)) {
            warnings.push(
                `${draft.code || draft.name} starts on ${draft.termStart}, which is not one of its weekdays. The first class may be later than you expect.`,
            );
        }
    });

    return { ok: errors.length === 0 && drafts.length > 0, drafts, perRow, errors, warnings };
}

/**
 * Is this row worth showing in a review list at all?
 * A gemini row with no name and no code is noise, not a course.
 */
export function looksLikeCourse(row: Partial<CourseDraft>): boolean {
    return Boolean(clean(row.name) || clean(row.code));
}

/** Field-level helper for the editor, so it can validate on every keystroke. */
export function validateField(field: keyof CourseDraft | 'weekdays', draft: Partial<CourseDraft>): string | null {
    const found = validateDraft(draft).issues.find((i) => i.field === field);
    return found ? found.message : null;
}
