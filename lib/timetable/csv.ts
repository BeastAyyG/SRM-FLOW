import { normalizeKind } from './validate';
import { isLocalDate, normalizeDate, normalizeTime, parseWeekdayTokens, timeToMinutes } from './time';
import type { CourseDraft, Weekday } from './types';

/**
 * PURE CSV reader for the "I have a spreadsheet" path.
 *
 * Campus timetables arrive as spreadsheets far more often than as calendar
 * files, and the column names are never stable, so the header is matched by
 * alias and the result is reported back to the student for correction.
 */

export interface CsvParseResult {
    courses: CourseDraft[];
    warnings: string[];
    headers: string[];
    /** Rows the reader could not use, with the 1-based line number for the message. */
    rejected: { line: number; reason: string }[];
}

type ColumnKey = 'code' | 'name' | 'room' | 'faculty' | 'weekday' | 'start' | 'end' | 'kind' | 'termStart' | 'termEnd';

const ALIASES: Record<ColumnKey, readonly RegExp[]> = {
    code: [/^code$/i, /course\s*code/i, /subject\s*code/i, /^regulation$/i, /^id$/i],
    name: [/^name$/i, /subject/i, /course(?!.*code)/i, /^title$/i],
    room: [/^room(\s*(no|number|name))?$\w*/i, /venue/i, /location/i, /^classroom$/i, /slot\s*room/i],
    faculty: [/facult/i, /instructor/i, /staff/i, /teacher/i, /faculty\s*name/i],
    weekday: [/^day(\s*(of\s*week|name|code))?$/i, /weekday/i, /^days$/i],
    start: [/^start(\s*time)?$/i, /^from$/i, /start\s*hour/i, /^slot\s*start$/i, /begin/i],
    end: [/^end(\s*time)?$/i, /^to$/i, /end\s*hour/i, /^slot\s*end$/i, /finish/i],
    kind: [/^type$/i, /^kind$/i, /category/i, /mode/i, /course\s*type/i, /^module$/i],
    termStart: [/term\s*start/i, /start\s*date/i, /^from(\s*date)?$/i, /semester\s*start/i],
    termEnd: [/term\s*end/i, /end\s*date/i, /^to(\s*date)?$/i, /semester\s*end/i],
};

/** RFC 4180-ish field splitter, with delimiter sniffing and quote handling. */
export function splitCsvLine(line: string, delimiter = ','): string[] {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (line[i + 1] === '"') {
                    current += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
            continue;
        }
        if (ch === '"') inQuotes = true;
        else if (ch === delimiter) {
            out.push(current);
            current = '';
        } else current += ch;
    }
    out.push(current);
    return out.map((f) => f.trim());
}

/** Sniff comma / semicolon / tab from the header row. */
export function detectDelimiter(headerLine: string): string {
    const counts: Record<string, number> = {
        ',': (headerLine.match(/,/g) ?? []).length,
        '\t': (headerLine.match(/\t/g) ?? []).length,
        ';': (headerLine.match(/;/g) ?? []).length,
    };
    let best = ',';
    let bestCount = 0;
    for (const [delim, count] of Object.entries(counts)) {
        if (count > bestCount) {
            best = delim;
            bestCount = count;
        }
    }
    return best;
}

function mapHeaders(headers: readonly string[]): (ColumnKey | null)[] {
    return headers.map((raw) => {
        // `term_start`, `Term-Start` and `Term Start` are the same column.
        const header = raw.replace(/^"|"$/g, '').trim().replace(/[_-]+/g, ' ');
        if (!header) return null;
        for (const [key, patterns] of Object.entries(ALIASES) as [ColumnKey, readonly RegExp[]][]) {
            if (patterns.some((re) => re.test(header))) return key;
        }
        return null;
    });
}

interface MergeKey {
    code: string;
    name: string;
    start: string;
    end: string;
    room: string;
    kind: CourseDraft['kind'];
}

function keyOf(row: MergeKey): string {
    return [row.code.toLowerCase(), row.name.toLowerCase(), row.start, row.end, row.room.toLowerCase(), row.kind].join('|');
}

/**
 * Parse a timetable CSV.
 *
 * Two shapes are accepted: one row per course with a multi-day column
 * (`days = "TUE,THU"`), and one row per weekly slot for the same course — the
 * latter is merged into one draft with a weekday set, because the storage shape
 * is one row per course.
 */
export function parseTimetableCsv(text: string, options: { termStart?: string; termEnd?: string } = {}): CsvParseResult {
    const warnings: string[] = [];
    const rejected: { line: number; reason: string }[] = [];

    const body = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!body) {
        return { courses: [], warnings: ['The file was empty.'], headers: [], rejected };
    }

    const lines = body.split('\n').filter((l) => l.trim() !== '');
    const delimiter = detectDelimiter(lines[0]);
    const headers = splitCsvLine(lines[0], delimiter);
    const columns = mapHeaders(headers);

    if (!columns.includes('weekday') && !columns.includes('start')) {
        return {
            courses: [],
            headers,
            rejected,
            warnings: [
                'No day or start-time column was recognised. Expected headers like: code, name / subject, day, start, end, room, faculty, type.',
            ],
        };
    }
    if (!columns.includes('name') && !columns.includes('code')) {
        warnings.push('Neither a name nor a code column was found — rows will be labelled by room only.');
    }

    const merged = new Map<string, { draft: CourseDraft; weekdays: Set<Weekday> }>();
    const unmatched = headers.filter((h, i) => columns[i] === null && h.trim() !== '');
    if (unmatched.length > 0) {
        warnings.push(`Ignored column${unmatched.length === 1 ? '' : 's'}: ${unmatched.join(', ')}.`);
    }

    for (let index = 1; index < lines.length; index += 1) {
        const line = lines[index];
        const lineNo = index + 1;
        const cells = splitCsvLine(line, delimiter);
        const get = (key: ColumnKey): string => {
            const at = columns.indexOf(key);
            return at >= 0 ? (cells[at] ?? '') : '';
        };

        const weekdays = parseWeekdayTokens(get('weekday'));
        const start = normalizeTime(get('start'));
        const end = normalizeTime(get('end'));
        const name = get('name').replace(/^"|"$/g, '').trim();
        const code = get('code').replace(/^"|"$/g, '').trim();

        if (!name && !code) {
            rejected.push({ line: lineNo, reason: 'no course name or code' });
            continue;
        }
        if (weekdays.length === 0) {
            rejected.push({ line: lineNo, reason: `"${get('weekday') || '(blank)'}" is not a weekday we could read` });
            continue;
        }
        if (!start || !end) {
            rejected.push({ line: lineNo, reason: 'start/end times were missing or not HH:MM' });
            continue;
        }
        if ((timeToMinutes(start) as number) >= (timeToMinutes(end) as number)) {
            rejected.push({ line: lineNo, reason: 'the slot ends at or before it starts' });
            continue;
        }

        const termStart = firstUsableDate(get('termStart'), options.termStart);
        const termEnd = firstUsableDate(get('termEnd'), options.termEnd, termStart ?? undefined);
        if (!termStart || !termEnd) {
            rejected.push({ line: lineNo, reason: 'no usable term dates, and none were supplied' });
            continue;
        }

        const key = keyOf({ code, name, start, end, room: get('room'), kind: normalizeKind(get('kind') || 'lecture') });
        const existing = merged.get(key);
        if (existing) {
            for (const day of weekdays) existing.weekdays.add(day);
            continue;
        }
        merged.set(key, {
            draft: {
                code,
                name,
                room: get('room'),
                faculty: get('faculty'),
                weekdays,
                termStart,
                termEnd: termEnd < termStart ? termStart : termEnd,
                start,
                end,
                kind: normalizeKind(get('kind') || 'lecture'),
            },
            weekdays: new Set<Weekday>(weekdays),
        });
    }

    const courses: CourseDraft[] = [];
    for (const { draft, weekdays } of merged.values()) {
        courses.push({ ...draft, weekdays: [...weekdays].sort() as Weekday[] });
    }

    if (rejected.length > 0) {
        warnings.push(
            `${rejected.length} row${rejected.length === 1 ? '' : 's'} could not be read: ` +
            rejected.slice(0, 3).map((r) => `line ${r.line} (${r.reason})`).join(', ') +
            (rejected.length > 3 ? ', …' : '.'),
        );
    }
    if (courses.length === 0) {
        warnings.push('Nothing usable was found in that file. The manual grid editor is always available.');
    }

    return { courses, warnings, headers, rejected };
}

function firstUsableDate(...values: (string | undefined)[]): string | null {
    for (const value of values) {
        const normalized = normalizeDate(value ?? '');
        if (normalized && isLocalDate(normalized)) return normalized;
    }
    return null;
}
