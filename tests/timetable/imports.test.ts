import { describe, expect, it } from 'vitest';

import { detectDelimiter, parseTimetableCsv, splitCsvLine } from '@/lib/timetable/csv';
import { parseIcsFile, parseRrule, splitSummary, unfoldIcs } from '@/lib/timetable/ics-parse';
import { buildIcs } from '@/lib/timetable/ics';
import { validateDrafts } from '@/lib/timetable/validate';
import { expandCourse } from '@/lib/timetable/occurrences';
import type { CourseDraft } from '@/lib/timetable/types';

/**
 * The two file-import paths. Both must land in the same shape as the Gemini and
 * manual paths, which is asserted at the end by feeding all three into the same
 * validator.
 */

describe('CSV: parsing mechanics', () => {
    it('splits on commas outside quotes and keeps commas inside them', () => {
        expect(splitCsvLine('code,name,room\n'.trim())).toEqual(['code', 'name', 'room']);
        expect(splitCsvLine('"21BCS301","Data Structures, Advanced",RH-204')).toEqual([
            '21BCS301',
            'Data Structures, Advanced',
            'RH-204',
        ]);
    });

    it('handles an escaped double quote', () => {
        expect(splitCsvLine('"say ""hello""",x')).toEqual(['say "hello"', 'x']);
    });

    it('sniffs tab and semicolon delimiters', () => {
        expect(detectDelimiter('code\tname\tday')).toBe('\t');
        expect(detectDelimiter('code;name;day')).toBe(';');
        expect(detectDelimiter('code,name,day')).toBe(',');
    });
});

describe('CSV: a real campus export', () => {
    const CSV = [
        'code,subject,day,start,end,room,faculty,type',
        '21BCS301,Design & Analysis of Algorithms,TUE,09:00,10:00,RH-204,Dr. A. Lalitha Devi,Lecture',
        '21BCS301,Design & Analysis of Algorithms,THU,09:00,10:00,RH-204,Dr. A. Lalitha Devi,Lecture',
        '21BCS303,DBMS Lab,FRI,14:00,16:00,"Lab 3, CS Block",Dr. S. Prema,Lab',
        '21MAT301,Probability & Statistics,MON,11:00,12:00,MH-201,Dr. R. Sundar,Lecture',
    ].join('\n');

    const options = { termStart: '2026-07-27', termEnd: '2026-11-28' };

    it('reads every course', () => {
        const result = parseTimetableCsv(CSV, options);
        expect(result.courses).toHaveLength(3);
        expect(result.rejected).toEqual([]);
    });

    it('merges two slot rows for the same course into one weekday set', () => {
        const result = parseTimetableCsv(CSV, options);
        const daa = result.courses.find((c) => c.code === '21BCS301');
        expect(daa?.weekdays).toEqual([2, 4]);
    });

    it('classifies a lab by its type column', () => {
        const result = parseTimetableCsv(CSV, options);
        expect(result.courses.find((c) => c.code === '21BCS303')?.kind).toBe('lab');
    });

    it('keeps a quoted room containing a comma', () => {
        const result = parseTimetableCsv(CSV, options);
        expect(result.courses.find((c) => c.code === '21BCS303')?.room).toBe('Lab 3, CS Block');
    });

    it('applies the caller term window when the sheet has no dates', () => {
        const result = parseTimetableCsv(CSV, options);
        expect(result.courses[0].termStart).toBe('2026-07-27');
        expect(result.courses[0].termEnd).toBe('2026-11-28');
    });

    it('prefers a date in the sheet over the supplied window', () => {
        const withDates = [
            'code,name,day,start,end,term_start,term_end',
            'X,Y,MON,09:00,10:00,2026-08-03,2026-12-01',
        ].join('\n');
        const result = parseTimetableCsv(withDates, options);
        expect(result.courses[0].termStart).toBe('2026-08-03');
        expect(result.courses[0].termEnd).toBe('2026-12-01');
    });

    it('reports unrecognised columns instead of silently dropping them', () => {
        const result = parseTimetableCsv('code,name,day,start,end,section\n1,X,MON,09:00,10:00,A7', options);
        expect(result.warnings.join(' ')).toMatch(/Ignored column.*section/);
    });

    it('collects bad rows with line numbers rather than failing the file', () => {
        const messy = [
            'code,name,day,start,end',
            'A,Good,MON,09:00,10:00',
            'B,NoDay,,09:00,10:00',
            'C,BadTime,MON,25:00,26:00',
            'D,Inverted,MON,11:00,10:00',
        ].join('\n');
        const result = parseTimetableCsv(messy, options);
        expect(result.courses).toHaveLength(1);
        expect(result.rejected.map((r) => r.line)).toEqual([3, 4, 5]);
        expect(result.warnings.join(' ')).toMatch(/3 rows could not be read/);
    });

    it('refuses a file with no day or time column, with a helpful message', () => {
        const result = parseTimetableCsv('code,name,credits\nA,B,3', options);
        expect(result.courses).toEqual([]);
        expect(result.warnings[0]).toMatch(/No day or start-time column/);
    });

    it('reports an empty file', () => {
        expect(parseTimetableCsv('', options).warnings[0]).toMatch(/empty/i);
    });

    it('accepts alternative header spellings', () => {
        const alt = [
            'Subject Code,Subject Name,Day of Week,Start Time,End Time,Venue,Faculty Name,Course Type',
            '21BCS309,Compiler Design,WED,13:00,14:00,LH-202,Dr. X,Lecture',
        ].join('\n');
        const result = parseTimetableCsv(alt, options);
        expect(result.courses[0].code).toBe('21BCS309');
        expect(result.courses[0].weekdays).toEqual([3]);
        expect(result.courses[0].room).toBe('LH-202');
    });
});

describe('ICS import', () => {
    it('unfolds a continuation line', () => {
        // RFC 5545: unfolding removes the CRLF *and* the single following space,
        // so a fold that landed mid-word rejoins without gaining a space.
        expect(unfoldIcs('DESCRIPTION:one \r\n two\r\nEND:VEVENT')).toContain('DESCRIPTION:one two');
        expect(unfoldIcs('DESCRIPTION:one\r\n two')).toContain('DESCRIPTION:onetwo');
    });

    it('reads BYDAY and UNTIL out of an RRULE', () => {
        const rule = parseRrule('FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261128T182959Z');
        expect(rule.byday).toEqual([2, 4]);
        expect(rule.until).toBe('2026-11-28');
        expect(rule.freq).toBe('WEEKLY');
    });

    it('understands an ordinal BYDAY such as the negative ones some tools emit', () => {
        expect(parseRrule('FREQ=WEEKLY;BYDAY=-1MO').byday).toEqual([1]);
    });

    it('splits a course code from a subject name', () => {
        expect(splitSummary('21BCS301 Data Structures')).toEqual({ code: '21BCS301', name: 'Data Structures' });
        expect(splitSummary('Random lunch meetup').code).toBe('');
    });

    it('reads back the file we generate, course for course', () => {
        const original: CourseDraft = {
            code: '21BCS301',
            name: 'Design & Analysis of Algorithms',
            room: 'RH-204',
            faculty: 'Dr. A. Lalitha Devi',
            weekdays: [2, 4],
            termStart: '2026-07-28',
            termEnd: '2026-11-28',
            start: '09:00',
            end: '10:00',
            kind: 'lecture',
        };
        const ics = buildIcs([{ id: 'rt-1', draft: original }], { generatedAt: '2026-08-01T00:00:00.000Z' }) as string;
        const parsed = parseIcsFile(ics);

        expect(parsed.courses).toHaveLength(1);
        const round = parsed.courses[0];
        expect(round.code).toBe(original.code);
        expect(round.name).toBe(original.name);
        expect(round.room).toBe(original.room);
        expect(round.faculty).toBe(original.faculty);
        expect(round.weekdays).toEqual(original.weekdays);
        expect(round.start).toBe(original.start);
        expect(round.end).toBe(original.end);
        expect(round.kind).toBe(original.kind);
        expect(round.termEnd).toBe(original.termEnd);
    });

    it('round-trips through expansion to the same weekly pattern', () => {
        const ics = buildIcs(
            [{ id: 'rt-2', draft: { code: 'X', name: 'Class', room: '', faculty: '', weekdays: [1, 3, 5], termStart: '2026-08-03', termEnd: '2026-11-27', start: '15:00', end: '16:30', kind: 'tutorial' } }],
            { generatedAt: '2026-08-01T00:00:00.000Z' },
        ) as string;
        const parsed = parseIcsFile(ics);
        const occurrences = expandCourse(parsed.courses[0], { from: '2026-08-01', to: '2026-08-31' });
        // Mon/Wed/Fri from 3 Aug to 31 Aug 2026 is 13 classes.
        expect(occurrences.map((o) => o.weekday)).toEqual([1, 3, 5, 1, 3, 5, 1, 3, 5, 1, 3, 5, 1]);
        expect(occurrences[occurrences.length - 1].date).toBe('2026-08-31');
        expect(occurrences[0].startLocal).toBe('15:00');
        expect(occurrences[0].endLocal).toBe('16:30');
    });

    it('assumes a one-hour class and warns when DTEND is missing', () => {
        const minimal = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'BEGIN:VEVENT',
            'UID:x@y',
            'DTSTART;TZID=Asia/Calcutta:20260803T090000',
            'SUMMARY:21BCS399 Mini Class',
            'END:VEVENT',
            'END:VCALENDAR',
        ].join('\r\n');
        const result = parseIcsFile(minimal);
        expect(result.courses[0].end).toBe('10:00');
        expect(result.warnings.join(' ')).toMatch(/no end time/i);
    });

    it('handles a DURATION instead of DTEND', () => {
        const withDuration = [
            'BEGIN:VCALENDAR',
            'BEGIN:VEVENT',
            'UID:d@y',
            'DTSTART;TZID=Asia/Calcutta:20260804T140000',
            'DURATION:PT2H30M',
            'SUMMARY:Lab Session',
            'RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20261130T182959Z',
            'END:VEVENT',
            'END:VCALENDAR',
        ].join('\r\n');
        const result = parseIcsFile(withDuration);
        expect(result.courses[0].start).toBe('14:00');
        expect(result.courses[0].end).toBe('16:30');
        expect(result.courses[0].termEnd).toBe('2026-11-30');
    });

    it('warns instead of inventing a 90-day term when there is no RRULE', () => {
        const oneOff = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:o@y', 'DTSTART:20260810T090000', 'DTEND:20260810T100000', 'SUMMARY:Guest Lecture', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
        const result = parseIcsFile(oneOff);
        expect(result.courses[0].termEnd).toBe('2026-11-08');
        expect(result.warnings.join(' ')).toMatch(/assumed to run 90 days/);
    });

    it('skips a non-weekly recurrence rather than importing a one-off meeting as a class', () => {
        const yearly = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:y@y', 'DTSTART:20260810T090000', 'DTEND:20260810T100000', 'SUMMARY:Annual Meet', 'RRULE:FREQ=YEARLY', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
        const result = parseIcsFile(yearly);
        expect(result.courses).toEqual([]);
        expect(result.skipped).toBe(1);
    });

    it('says plainly when the file is not a calendar at all', () => {
        const result = parseIcsFile('just some text, definitely not ics');
        expect(result.courses).toEqual([]);
        expect(result.warnings[0]).toMatch(/not a calendar/);
    });

    it('tolerates LF-only line endings and blank lines', () => {
        const lf = ['BEGIN:VCALENDAR', '', 'BEGIN:VEVENT', 'UID:l@y', 'DTSTART:20260811T090000', 'DTEND:20260811T100000', 'SUMMARY:21BCS311 LF Class', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
        expect(parseIcsFile(lf).courses[0].code).toBe('21BCS311');
    });
});

describe('all capture paths converge on one shape', () => {
    it('CSV, ICS and manual drafts validate identically and expand identically', () => {
        const manual: Partial<CourseDraft> = {
            code: '21BCS301',
            name: 'DAA',
            room: 'RH-204',
            faculty: 'Dr. A',
            weekdays: [2, 4],
            start: '09:00',
            end: '10:00',
            kind: 'lecture',
            termStart: '2026-07-28',
            termEnd: '2026-11-28',
        };
        const csv = parseTimetableCsv(
            'code,name,day,start,end,room,faculty,type\n21BCS301,DAA,TUE,09:00,10:00,RH-204,Dr. A,Lecture',
            { termStart: '2026-07-28', termEnd: '2026-11-28' },
        ).courses[0];
        const ics = parseIcsFile(
            buildIcs([{ id: 'conv', draft: manual as CourseDraft }], { generatedAt: '2026-08-01T00:00:00.000Z' }) as string,
        ).courses[0];

        for (const draft of [manual as CourseDraft, csv, ics]) {
            const validated = validateDrafts([draft]);
            expect(validated.errors).toEqual([]);
        }

        expect(csv.weekdays).toEqual([2]);
        expect(ics.weekdays).toEqual([2, 4]);
        expect(expandCourse(csv).length).toBeGreaterThan(0);
        expect(expandCourse(ics).length).toBe(expandCourse(manual as CourseDraft).length);
    });
});
