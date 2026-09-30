import { describe, expect, it } from 'vitest';

import {
    buildEventLocation,
    buildEventPayload,
    buildEventSummary,
    buildIcs,
    escapeIcsText,
    foldIcsLine,
    looksLikeIcs,
    rruleForDraft,
    uidForCourse,
    unescapeIcsText,
    type IcsEventInput,
} from '@/lib/timetable/ics';
import { parseIcsFile } from '@/lib/timetable/ics-parse';
import type { CourseDraft } from '@/lib/timetable/types';

/**
 * ICS output. Every item the brief names is asserted here: CRLF endings,
 * 75-octet folding, escaping of `,` `;` and `\`, a stable UID across
 * regeneration, `TZID=Asia/Calcutta` on `DTSTART`/`DTEND`, a `VTIMEZONE` block,
 * and an `RRULE` that matches the weekday pattern and is terminated by `UNTIL`.
 */

const GENERATED_AT = '2026-08-01T00:00:00.000Z';

function draft(overrides: Partial<CourseDraft> = {}): CourseDraft {
    return {
        code: '21BCS301',
        name: 'Design & Analysis of Algorithms',
        room: 'RH-204',
        faculty: 'Dr. A. Lalitha Devi',
        weekdays: [2, 4],
        termStart: '2026-07-27',
        termEnd: '2026-11-28',
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        ...overrides,
    };
}

function inputs(): IcsEventInput[] {
    return [
        { id: 'course-tu-th', draft: draft() },
        { id: 'course-lab', draft: draft({ code: '21BCS303', name: 'DBMS Lab', weekdays: [5], start: '14:00', end: '16:00', kind: 'lab', room: 'Lab 3' }) },
    ];
}

function bytes(line: string): number {
    return new TextEncoder().encode(line).length;
}

/** Split on CRLF only, so a stray bare LF shows up as part of a line. */
function contentLines(ics: string): string[] {
    expect(ics.endsWith('\r\n')).toBe(true);
    return ics.slice(0, -2).split('\r\n');
}

describe('ICS line endings', () => {
    it('uses CRLF for every line and contains no bare LF', () => {
        const ics = buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string;
        expect(ics).toContain('\r\n');
        // Strip every CRLF: nothing may be left, i.e. no bare LF anywhere.
        expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
        // The document ends with CRLF, so a CRLF split leaves no trailing fragment.
        const parts = ics.split('\r\n');
        expect(parts[parts.length - 1]).toBe('');
        expect(parts.length).toBeGreaterThan(20);
    });
});

describe('ICS line folding', () => {
    it('keeps every content line at or under 75 octets', () => {
        const ics = buildIcs(
            [{ id: 'x', draft: draft({ name: 'Advanced Object Oriented Programming with Design Patterns in Java', room: 'Very Large Lecture Hall, Computer Science Block, ground floor, SRM AP' }) }],
            { generatedAt: GENERATED_AT },
        ) as string;
        for (const line of contentLines(ics)) {
            expect(bytes(line)).toBeLessThanOrEqual(75);
        }
    });

    it('starts each continuation with exactly one space', () => {
        const long = `SUMMARY:${'A'.repeat(200)}`;
        const folded = foldIcsLine(long);
        const parts = folded.split('\r\n');
        expect(parts.length).toBeGreaterThan(1);
        for (const part of parts.slice(1)) expect(part.startsWith(' ')).toBe(true);
    });

    it('does not fold a short line', () => {
        expect(foldIcsLine('SUMMARY:DAA')).toBe('SUMMARY:DAA');
    });

    it('measures the limit in octets, not characters', () => {
        // 60 three-byte characters = 180 octets, which must fold.
        const wide = '中'.repeat(60);
        const folded = foldIcsLine(`SUMMARY:${wide}`);
        for (const part of folded.split('\r\n')) expect(bytes(part)).toBeLessThanOrEqual(75);
        // Unfolding returns the original exactly, with no CJK character mangled.
        expect(folded.split('\r\n').map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(`SUMMARY:${wide}`);
    });

    it('round-trips a folded DESCRIPTION through the parser', () => {
        const ics = buildIcs(
            [{ id: 'z', draft: draft({ name: 'Design & Analysis of Algorithms', faculty: 'Dr. A. Lalitha Devi' }) }],
            { generatedAt: GENERATED_AT },
        ) as string;
        const parsed = parseIcsFile(ics);
        expect(parsed.courses[0].faculty).toBe('Dr. A. Lalitha Devi');
        expect(parsed.courses[0].name).toBe('Design & Analysis of Algorithms');
    });
});

describe('ICS text escaping', () => {
    it('escapes comma, semicolon and backslash', () => {
        expect(escapeIcsText('Lab 3; Rack\\2, CS Block')).toBe('Lab 3\\; Rack\\\\2\\, CS Block');
    });

    it('escapes newlines as \\n', () => {
        expect(escapeIcsText('line one\nline two')).toBe('line one\\nline two');
    });

    it('never double-escapes the backslash added for a comma', () => {
        expect(escapeIcsText('a\\,b')).toBe('a\\\\\\,b');
    });

    it('round-trips through unescape', () => {
        const raw = 'Room 5; Bench\\3, Lab-A';
        expect(unescapeIcsText(escapeIcsText(raw))).toBe(raw);
    });

    it('carries the punctuation through into the file and back out again', () => {
        const tricky = 'Data Structures; Algorithms, Graphs\\Trees';
        const ics = buildIcs([{ id: 'esc', draft: draft({ name: tricky, room: 'RH-1; 2, Block C' }) }], {
            generatedAt: GENERATED_AT,
        }) as string;

        // The raw punctuation must not appear unescaped in a SUMMARY/LOCATION line.
        const summaryLine = contentLines(ics).find((l) => l.startsWith('SUMMARY')) as string;
        expect(summaryLine).toContain('\\;');
        expect(summaryLine).toContain('\\,');
        expect(summaryLine).toContain('\\\\');

        const parsed = parseIcsFile(ics);
        expect(parsed.courses[0].name).toBe(tricky);
        expect(parsed.courses[0].room).toBe('RH-1; 2, Block C');
    });
});

describe('ICS UID stability', () => {
    it('is the same across regenerations at different times', () => {
        const first = buildIcs(inputs(), { generatedAt: '2026-08-01T00:00:00.000Z' }) as string;
        const second = buildIcs(inputs(), { generatedAt: '2026-09-15T11:22:33.000Z' }) as string;
        const uidsOf = (ics: string) => contentLines(ics).filter((l) => l.startsWith('UID:'));
        expect(uidsOf(second)).toEqual(uidsOf(first));
    });

    it('does not change when only a non-identity field is edited', () => {
        expect(uidForCourse('abc')).toBe(uidForCourse('abc'));
        expect(uidForCourse('abc')).not.toBe(uidForCourse('abd'));
    });

    it('embeds the course id and nothing time-varying', () => {
        const uid = uidForCourse('11111111-2222-3333-4444-555555555555');
        expect(uid).toBe('dhaal-timetable-11111111-2222-3333-4444-555555555555@timetable.dhaal.app');
        expect(uid).not.toMatch(/\d{8}T\d{6}/);
    });
});

describe('ICS timezones', () => {
    it('emits a VTIMEZONE block for Asia/Calcutta', () => {
        const ics = buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string;
        expect(ics).toContain('BEGIN:VTIMEZONE');
        expect(ics).toContain('TZID:Asia/Calcutta');
        expect(ics).toContain('TZOFFSETFROM:+0530');
        expect(ics).toContain('TZOFFSETTO:+0530');
        expect(ics).toContain('END:VTIMEZONE');
    });

    it('carries TZID on DTSTART and DTEND', () => {
        const ics = buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string;
        const lines = contentLines(ics);
        expect(lines.some((l) => l.startsWith('DTSTART;TZID=Asia/Calcutta:'))).toBe(true);
        expect(lines.some((l) => l.startsWith('DTEND;TZID=Asia/Calcutta:'))).toBe(true);
        expect(ics).not.toMatch(/^DTSTART:[0-9T]*Z$/m);
    });

    it('uses the first real class date as DTSTART, not a term start on the wrong weekday', () => {
        // Term starts Monday 2026-07-27; the course meets Tue/Thu, so DTSTART is 28 Jul.
        const lines = contentLines(buildIcs([inputs()[0]], { generatedAt: GENERATED_AT }) as string);
        expect(lines).toContain('DTSTART;TZID=Asia/Calcutta:20260728T090000');
        expect(lines).toContain('DTEND;TZID=Asia/Calcutta:20260728T100000');
    });

    it('emits DTSTAMP in UTC', () => {
        const lines = contentLines(buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string);
        expect(lines).toContain('DTSTAMP:20260801T000000Z');
    });
});

describe('ICS recurrence', () => {
    it('matches the Tuesday/Thursday pattern and terminates at the term end', () => {
        const ics = buildIcs([inputs()[0]], { generatedAt: GENERATED_AT }) as string;
        // 2026-11-28 23:59 IST == 18:29 UTC on the same day.
        expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261128T182959Z');
    });

    it('matches a single-weekday lab', () => {
        expect(rruleForDraft(draft({ weekdays: [5] }))).toContain('BYDAY=FR');
        expect(rruleForDraft(draft({ weekdays: [1] }))).toContain('BYDAY=MO');
    });

    it('orders BYDAY Monday-first and drops duplicates', () => {
        expect(rruleForDraft(draft({ weekdays: [6, 1, 1] }))).toContain('BYDAY=MO,SA');
    });

    it('emits one RRULE per event and one VEVENT per course', () => {
        const ics = buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string;
        expect(contentLines(ics).filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(2);
        expect(contentLines(ics).filter((l) => l.startsWith('RRULE:'))).toHaveLength(2);
    });
});

describe('ICS document shape', () => {
    it('opens with VCALENDAR and closes it', () => {
        const ics = buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string;
        const lines = contentLines(ics);
        expect(lines[0]).toBe('BEGIN:VCALENDAR');
        expect(lines[lines.length - 1]).toBe('END:VCALENDAR');
        expect(looksLikeIcs(ics)).toBe(true);
    });

    it('declares VERSION and PRODID before any component', () => {
        const lines = contentLines(buildIcs(inputs(), { generatedAt: GENERATED_AT }) as string);
        expect(lines[1]).toBe('VERSION:2.0');
        expect(lines[2]).toBe('PRODID:-//SRM FLOW//SRM AP Timetable//EN');
    });

    it('returns null rather than an empty calendar', () => {
        expect(buildIcs([], { generatedAt: GENERATED_AT })).toBeNull();
        expect(buildIcs([{ id: 'bad', draft: draft({ termStart: '2026-11-28', termEnd: '2026-07-27' }) }])).toBeNull();
        expect(buildIcs([{ id: 'bad', draft: draft({ weekdays: [] }) }])).toBeNull();
    });

    it('renders a readable summary and location', () => {
        expect(buildEventSummary(draft())).toBe('21BCS301 Design & Analysis of Algorithms');
        // LOCATION is the room alone; the kind lives in DESCRIPTION, so a
        // re-import cannot mistake the label for part of the room name.
        expect(buildEventLocation(draft({ kind: 'lab', room: 'Lab 3' }))).toBe('Lab 3');
        expect(buildEventLocation(draft({ kind: 'tutorial', room: '' }))).toBe('');
    });

    it('builds a Google payload whose recurrence matches the ICS one', () => {
        const payload = buildEventPayload(inputs()[0]) as Record<string, unknown>;
        expect(payload.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261128T182959Z']);
        const start = payload.start as { dateTime: string; timeZone: string };
        expect(start.timeZone).toBe('Asia/Calcutta');
        expect(start.dateTime).toBe('2026-07-28T09:00:00+05:30');
        expect(payload.reminders).toEqual({ useDefault: true });
    });
});
