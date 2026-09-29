import {
    daysBetween,
    isLocalDate,
    normalizeDate,
    normalizeTime,
    parseWeekdayTokens,
} from './time';
import { looksLikeCourse, normalizeKind, validateDraft } from './validate';
import type { CourseDraft, Weekday } from './types';

/**
 * PURE Gemini-response parsing.
 *
 * Model output is untrusted input. It is JSON-scraped tolerantly, validated
 * strictly, and either produces a complete reviewable batch or a single
 * recoverable error — never a half-saved timetable. The model is asked for the
 * grid it sees, not for a conclusion; the student confirms every row.
 */

/** What we send. Text and photo paths share it so the two cannot disagree. */
export function buildExtractionPrompt(mode: 'text' | 'image'): string {
    const subject = mode === 'image' ? 'the timetable grid in this photo' : 'the timetable text below';
    return [
        `Extract every class from ${subject}. A timetable grid repeats a course across weekdays; emit ONE object per course with the list of weekdays it meets on.`,
        'Return ONLY a JSON object of this exact shape, no prose, no markdown fence:',
        '{',
        '  "courses": [',
        '    {',
        '      "code": "string, e.g. 21BEC302",',
        '      "name": "string, e.g. Data Structures",',
        '      "room": "string, e.g. RH-304, empty string if not shown",',
        '      "faculty": "string, empty string if not shown",',
        '      "weekdays": ["TUE","THU"] or "TUE,THU",',
        '      "start": "HH:MM 24-hour, e.g. 09:00",',
        '      "end": "HH:MM 24-hour",',
        '      "kind": "lecture" | "lab" | "tutorial",',
        '      "termStart": "YYYY-MM-DD if the timetable shows it, else empty string",',
        '      "termEnd": "YYYY-MM-DD if the timetable shows it, else empty string"',
        '    }',
        '  ],',
        '  "notes": "anything unreadable, as a single string"',
        '}',
        'Rules: never invent a room, faculty or date. If a cell is unclear, use an empty string and mention it in notes.',
        'Times are campus local 24-hour. Labeled "L"/"Lab" rows are kind "lab"; "T"/"Tutorial"/"SLOT" rows are kind "tutorial"; everything else is "lecture".',
    ].join('\n');
}

/** Failure codes so the UI can pick the right recovery action per case. */
export type ExtractionErrorCode = 'empty' | 'not_json' | 'shape' | 'no_valid_courses' | 'term_dates';

export class TimetableExtractionError extends Error {
    readonly code: ExtractionErrorCode;
    readonly recoverable = true;
    /** What the student should do next. Shown verbatim. */
    readonly hint: string;

    constructor(code: ExtractionErrorCode, message: string, hint: string) {
        super(message);
        this.name = 'TimetableExtractionError';
        this.code = code;
        this.hint = hint;
    }
}

/**
 * Pull a JSON document out of a model reply: strips a fenced block, then falls
 * back to the first balanced `{...}` / `[...]` span, ignoring surrounding prose.
 */
export function extractJsonCandidate(raw: string): string | null {
    const text = raw.trim();
    if (!text) return null;

    const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
    if (fence && fence[1].trim()) return fence[1].trim();

    if (text.startsWith('{') || text.startsWith('[')) {
        const balanced = firstBalanced(text);
        if (balanced) return balanced;
    }

    const objStart = text.indexOf('{');
    const arrStart = text.indexOf('[');
    const candidates: number[] = [];
    if (objStart >= 0) candidates.push(objStart);
    if (arrStart >= 0) candidates.push(arrStart);
    if (candidates.length === 0) return null;

    const start = Math.min(...candidates);
    return firstBalanced(text.slice(start)) ?? text.slice(start);
}

/** Balanced-brace scan that respects strings and escapes. */
function firstBalanced(text: string): string | null {
    const open = text[0];
    const close = open === '{' ? '}' : open === '[' ? ']' : null;
    if (!close) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === open) depth += 1;
        else if (ch === close) {
            depth -= 1;
            if (depth === 0) return text.slice(0, i + 1);
        }
    }
    return null;
}

type Json = Record<string, unknown> | unknown[];

function coerceRoot(parsed: Json): Record<string, unknown> {
    if (Array.isArray(parsed)) return { courses: parsed };
    const obj = parsed as Record<string, unknown>;
    // Models sometimes answer with the course list under a labelled key.
    for (const key of Object.keys(obj)) {
        if (/course|timetable|schedule|class|period|subjects?/i.test(key) && Array.isArray(obj[key])) {
            return { ...obj, courses: obj[key] };
        }
    }
    return obj;
}

interface RowResult {
    draft: CourseDraft | null;
    warning: string | null;
}

/** One model row -> `CourseDraft`, with a warning instead of a throw when it is unusable. */
function rowToDraft(row: unknown, term: { termStart?: string; termEnd?: string }): RowResult {
    if (typeof row !== 'object' || row === null) {
        return { draft: null, warning: 'An entry was not an object, so it was skipped.' };
    }
    const r = row as Record<string, unknown>;
    const pick = (...keys: string[]): unknown => {
        for (const key of keys) {
            const hit = Object.keys(r).find((k) => k.toLowerCase().replace(/[\s_-]/g, '') === key.toLowerCase());
            if (hit !== undefined && r[hit] !== undefined && r[hit] !== null && r[hit] !== '') return r[hit];
        }
        return undefined;
    };

    const weekdays = parseWeekdayTokens(pick('weekdays', 'day', 'days', 'weekday', 'meetingDays'));
    const start = normalizeTime(pick('start', 'startTime', 'from', 'start_time', 'startTimeIST') ?? '');
    const end = normalizeTime(pick('end', 'endTime', 'to', 'end_time', 'endTimeIST') ?? '');
    const name = String(pick('name', 'subject', 'title', 'courseName', 'course') ?? '').trim();
    const code = String(pick('code', 'courseCode', 'id', 'regulation', 'subjectCode') ?? '').trim();

    if (!looksLikeCourse({ name, code })) {
        return { draft: null, warning: 'Skipped a row with neither a course name nor a code.' };
    }
    if (weekdays.length === 0) {
        return { draft: null, warning: `Skipped ${code || name}: no weekday we could read.` };
    }
    if (!start || !end) {
        return { draft: null, warning: `Skipped ${code || name}: start/end time was missing or unreadable.` };
    }

    // A campus grid rarely carries dates, so the term window the caller supplied
    // is applied here — before validation — and only where the row left it blank.
    const readStart = normalizeDate(pick('termStart', 'startDate', 'termStartDate') ?? '') ?? '';
    const readEnd = normalizeDate(pick('termEnd', 'endDate', 'termEndDate') ?? '') ?? '';
    const fallbackStart = isLocalDate(term.termStart ?? '') ? (term.termStart as string) : '';
    const fallbackEnd = isLocalDate(term.termEnd ?? '') ? (term.termEnd as string) : '';

    const draft: Partial<CourseDraft> = {
        code,
        name,
        room: String(pick('room', 'venue', 'location', 'roomNo') ?? '').trim(),
        faculty: String(pick('faculty', 'staff', 'instructor', 'facultyName') ?? '').trim(),
        weekdays: weekdays as Weekday[],
        start,
        end,
        kind: normalizeKind(pick('kind', 'type', 'category') ?? 'lecture'),
        termStart: isLocalDate(readStart) ? readStart : fallbackStart,
        termEnd: isLocalDate(readEnd) ? readEnd : fallbackEnd,
    };

    // Term dates are the one field a campus grid legitimately omits; keep the row
    // and warn, so the student sets the window in review instead of re-shooting.
    const validation = validateDraft(draft, { requireTermDates: false });
    if (!validation.value) {
        return { draft: null, warning: `Skipped ${code || name}: ${validation.issues.map((i) => i.message).join(' ')}` };
    }
    const value = validation.value;
    const missingDates = !isLocalDate(value.termStart) || !isLocalDate(value.termEnd);
    return {
        draft: value,
        warning: missingDates
            ? `${code || name} has no term dates we could read. Set the term before saving.`
            : null,
    };
}

export interface ExtractionResult {
    courses: CourseDraft[];
    /** Read by the review step. Never presented as authoritative. */
    warnings: string[];
    /** Model's own hedge, surfaced to the student verbatim. */
    modelNotes: string;
}

/**
 * Parse a Gemini reply into reviewable drafts.
 *
 * Throws `TimetableExtractionError` (always `recoverable`) on an unusable reply;
 * returns nothing partial on a syntactically fine but empty extraction.
 */
export function parseTimetableExtraction(raw: string, options: { termStart?: string; termEnd?: string } = {}): ExtractionResult {
    if (typeof raw !== 'string' || !raw.trim()) {
        throw new TimetableExtractionError(
            'empty',
            'The model returned nothing.',
            'Try again, or use the grid editor — it always works.',
        );
    }

    const candidate = extractJsonCandidate(raw);
    if (!candidate) {
        throw new TimetableExtractionError(
            'not_json',
            'The reply was not JSON, so nothing was imported.',
            'Paste the timetable text again, or fix the row in the grid editor.',
        );
    }

    let parsed: Json;
    try {
        parsed = JSON.parse(candidate) as Json;
    } catch {
        throw new TimetableExtractionError(
            'not_json',
            'The reply looked like JSON but did not parse. Nothing was saved.',
            'Retry the extraction, or enter the timetable by hand.',
        );
    }

    if (typeof parsed !== 'object' || parsed === null) {
        throw new TimetableExtractionError('shape', 'The reply was not a timetable object.', 'Retry the extraction.');
    }

    const root = coerceRoot(parsed);
    const rows = Array.isArray(root.courses) ? root.courses : null;
    if (!rows) {
        throw new TimetableExtractionError(
            'shape',
            'The reply had no course list in it.',
            'Retry, or use the grid editor and add the rows yourself.',
        );
    }

    const courses: CourseDraft[] = [];
    const warnings: string[] = [];
    for (const row of rows) {
        const { draft, warning } = rowToDraft(row, options);
        if (draft) courses.push(draft);
        if (warning) warnings.push(warning);
    }

    const notes = typeof root.notes === 'string' ? root.notes.trim() : '';
    if (notes) warnings.push(`Model note: ${notes}`);

    if (courses.length === 0) {
        throw new TimetableExtractionError(
            'no_valid_courses',
            rows.length === 0
                ? 'No classes were found in that timetable.'
                : `The reply listed ${rows.length} rows but none had a readable day and time.`,
            warnings[0] ?? 'Check the photo is in focus, or enter the timetable by hand.',
        );
    }

    // Rows kept without usable term dates are reported, not silently dropped:
    // the student can fix them in the review step, and nothing expands until they do.
    const blind = courses.filter((c) => !isLocalDate(c.termStart) || !isLocalDate(c.termEnd) || daysBetween(c.termStart, c.termEnd) < 0);
    if (blind.length > 0) {
        warnings.push(
            `${blind.length} course${blind.length === 1 ? '' : 's'} have no usable term dates. Set the term before saving — otherwise nothing expands.`,
        );
    }

    return { courses, warnings, modelNotes: notes };
}
