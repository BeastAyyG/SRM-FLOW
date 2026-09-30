import { describe, expect, it } from 'vitest';

import {
    buildExtractionPrompt,
    extractJsonCandidate,
    parseTimetableExtraction,
    TimetableExtractionError,
} from '@/lib/timetable/gemini-parse';
import { validateDrafts } from '@/lib/timetable/validate';

/**
 * Gemini-response parsing.
 *
 * The model output is untrusted input. The contract under test: tolerant of a
 * fenced block, of extra prose, and of a missing field; and a garbage answer
 * yields one clear recoverable error, never a half-saved timetable.
 */

const GOOD_BODY = JSON.stringify({
    courses: [
        {
            code: '21BCS301',
            name: 'Design & Analysis of Algorithms',
            room: 'RH-204',
            faculty: 'Dr. A. Lalitha Devi',
            weekdays: ['TUE', 'THU'],
            start: '09:00',
            end: '10:00',
            kind: 'lecture',
            termStart: '2026-07-27',
            termEnd: '2026-11-28',
        },
    ],
});

describe('extractJsonCandidate', () => {
    it('takes the object out of a fenced json block', () => {
        expect(extractJsonCandidate('```json\n{"a":1}\n```')).toBe('{"a":1}');
    });

    it('takes the object out of a fence with no language tag', () => {
        expect(extractJsonCandidate('```\n{"a":1}\n```')).toBe('{"a":1}');
    });

    it('finds the object when the model wrapped it in prose', () => {
        const raw = `Sure! Here is the timetable I read from the photo:\n\n${GOOD_BODY}\n\nLet me know if you want changes.`;
        const candidate = extractJsonCandidate(raw);
        expect(candidate).not.toBeNull();
        expect(() => JSON.parse(candidate as string)).not.toThrow();
        expect(JSON.parse(candidate as string).courses).toHaveLength(1);
    });

    it('handles an array answer', () => {
        expect(extractJsonCandidate('[{"a":1},{"b":2}]')).toBe('[{"a":1},{"b":2}]');
    });

    it('ignores braces inside strings when finding the balance point', () => {
        const raw = '{"note":"a }} inside a string","courses":[]}';
        expect(extractJsonCandidate(raw)).toBe(raw);
    });

    it('returns null on prose with no JSON at all', () => {
        expect(extractJsonCandidate('I could not read that photo, sorry.')).toBeNull();
    });
});

describe('parseTimetableExtraction — the happy paths', () => {
    it('parses a bare JSON reply', () => {
        const result = parseTimetableExtraction(GOOD_BODY);
        expect(result.courses).toHaveLength(1);
        expect(result.courses[0].weekdays).toEqual([2, 4]);
        expect(result.courses[0].room).toBe('RH-204');
    });

    it('parses a fenced reply identically to a bare one', () => {
        const fenced = parseTimetableExtraction('```json\n' + GOOD_BODY + '\n```');
        const bare = parseTimetableExtraction(GOOD_BODY);
        expect(fenced.courses).toEqual(bare.courses);
    });

    it('parses a reply with prose either side of the JSON', () => {
        const result = parseTimetableExtraction(`Reading the grid:\n\`\`\`json\n${GOOD_BODY}\n\`\`\`\nDone.`);
        expect(result.courses[0].code).toBe('21BCS301');
    });

    it('accepts alternative key spellings the model likes to use', () => {
        const variant = JSON.stringify({
            timetable: [
                {
                    SubjectCode: '21BCS302',
                    Subject: 'Operating Systems',
                    Day: 'Mon,Wed',
                    'Start Time': '11:00',
                    'End Time': '12:00',
                    Room: 'RH-108',
                    Type: 'Lecture',
                },
            ],
        });
        const result = parseTimetableExtraction(variant);
        expect(result.courses[0].code).toBe('21BCS302');
        expect(result.courses[0].weekdays).toEqual([1, 3]);
        expect(result.courses[0].start).toBe('11:00');
    });

    it('accepts a weekday written as "TTh" or as numbers', () => {
        const asPair = JSON.stringify({ courses: [{ name: 'X', day: 'TTh', start: '09:00', end: '10:00', termStart: '2026-01-01', termEnd: '2026-02-01' }] });
        expect(parseTimetableExtraction(asPair).courses[0].weekdays).toEqual([2, 4]);

        const asNumbers = JSON.stringify({ courses: [{ name: 'X', day: [2, 4], start: '09:00', end: '10:00', termStart: '2026-01-01', termEnd: '2026-02-01' }] });
        expect(parseTimetableExtraction(asNumbers).courses[0].weekdays).toEqual([2, 4]);
    });
});

describe('parseTimetableExtraction — missing fields degrade, they do not crash', () => {
    it('defaults room, faculty and kind when the grid omits them', () => {
        const sparse = JSON.stringify({
            courses: [{ code: '21BCS309', name: 'Maths III', weekdays: ['MON'], start: '13:00', end: '14:00' }],
        });
        const result = parseTimetableExtraction(sparse, { termStart: '2026-07-27', termEnd: '2026-11-28' });
        expect(result.courses[0].room).toBe('');
        expect(result.courses[0].faculty).toBe('');
        expect(result.courses[0].kind).toBe('lecture');
    });

    it('fills the term window the caller supplies when the model left it blank', () => {
        const sparse = JSON.stringify({
            courses: [{ code: 'X', name: 'Y', weekdays: ['MON'], start: '13:00', end: '14:00' }],
        });
        const result = parseTimetableExtraction(sparse, { termStart: '2026-07-27', termEnd: '2026-11-28' });
        expect(result.courses[0].termStart).toBe('2026-07-27');
        expect(result.courses[0].termEnd).toBe('2026-11-28');
    });

    it('never overwrites a date the model actually read', () => {
        const withDates = JSON.stringify({
            courses: [{ code: 'X', name: 'Y', weekdays: ['MON'], start: '13:00', end: '14:00', termStart: '2026-08-03', termEnd: '2026-12-01' }],
        });
        const result = parseTimetableExtraction(withDates, { termStart: '2026-07-27', termEnd: '2026-11-28' });
        expect(result.courses[0].termStart).toBe('2026-08-03');
        expect(result.courses[0].termEnd).toBe('2026-12-01');
    });

    it('survives one unusable row in an otherwise good batch, and says so', () => {
        const mixed = JSON.stringify({
            courses: [
                { code: 'A', name: 'Good', weekdays: ['MON'], start: '09:00', end: '10:00', termStart: '2026-07-27', termEnd: '2026-11-28' },
                { code: 'B', name: 'No time', weekdays: ['TUE'], termStart: '2026-07-27', termEnd: '2026-11-28' },
            ],
        });
        const result = parseTimetableExtraction(mixed);
        expect(result.courses).toHaveLength(1);
        expect(result.courses[0].code).toBe('A');
        expect(result.warnings.join(' ')).toMatch(/21BCS309|No time|start\/end time/i);
    });

    it('passes the model own hedge through as a warning, not as an answer', () => {
        const withNotes = JSON.stringify({
            courses: [{ code: 'A', name: 'Good', weekdays: ['MON'], start: '09:00', end: '10:00', termStart: '2026-07-27', termEnd: '2026-11-28' }],
            notes: 'The Wednesday 2pm cell was cut off in the photo.',
        });
        const result = parseTimetableExtraction(withNotes);
        expect(result.modelNotes).toContain('cut off');
        expect(result.warnings.join(' ')).toContain('cut off');
    });
});

describe('parseTimetableExtraction — garbage produces one recoverable error', () => {
    const cases: [string, string][] = [
        ['empty string', ''],
        ['whitespace only', '   \n  '],
        ['plain prose', 'I am sorry, I cannot read this image.'],
        ['truncated JSON', '{"courses": [{"code": "A", "name":'],
        ['JSON of the wrong shape', '{"timetable": "not a list"}'],
        ['an empty course list', '{"courses": []}'],
        ['a course list of nothing usable', '{"courses": [{"foo":"bar"},{"baz":1}]}'],
    ];

    for (const [label, raw] of cases) {
        it(`rejects ${label} with a TimetableExtractionError`, () => {
            expect(() => parseTimetableExtraction(raw)).toThrow(TimetableExtractionError);
        });
    }

    it('carries a student-facing message and a next step, not a stack trace', () => {
        try {
            parseTimetableExtraction('total garbage, not json');
            throw new Error('should have thrown');
        } catch (error) {
            expect(error).toBeInstanceOf(TimetableExtractionError);
            const typed = error as TimetableExtractionError;
            expect(typed.recoverable).toBe(true);
            expect(typed.code).toBe('not_json');
            expect(typed.hint.length).toBeGreaterThan(10);
            expect(typed.hint.toLowerCase()).toContain('grid editor');
        }
    });

    it('distinguishes "nothing found" from "not JSON"', () => {
        expect(() => parseTimetableExtraction('{"courses": []}')).toThrow(TimetableExtractionError);
        try {
            parseTimetableExtraction('{"courses": []}');
        } catch (error) {
            expect((error as TimetableExtractionError).code).toBe('no_valid_courses');
        }
    });

    it('produces no partial result on failure — nothing is saved', () => {
        let captured: unknown = 'unset';
        try {
            captured = parseTimetableExtraction('```json\n{"courses": [{"code":"A","name":"B"}]}\n```');
        } catch (error) {
            captured = error;
        }
        // A row with no day and no time is not a timetable: error, not a partial save.
        expect(captured).toBeInstanceOf(TimetableExtractionError);
    });

    it('a parsed batch always survives the same validator the manual editor uses', () => {
        const result = parseTimetableExtraction(GOOD_BODY);
        const validated = validateDrafts(result.courses);
        expect(validated.ok).toBe(true);
        expect(validated.errors).toEqual([]);
    });
});

describe('buildExtractionPrompt', () => {
    it('asks for the shape the parser reads', () => {
        const prompt = buildExtractionPrompt('image');
        expect(prompt).toContain('"courses"');
        expect(prompt).toContain('weekdays');
        expect(prompt).toContain('HH:MM');
    });

    it('tells the model not to invent facts', () => {
        expect(buildExtractionPrompt('text')).toMatch(/never invent/i);
    });

    it('differentiates the photo path from the text path', () => {
        const image = buildExtractionPrompt('image');
        const text = buildExtractionPrompt('text');
        expect(image).not.toBe(text);
        expect(image).toContain('photo');
        expect(text).toContain('text below');
    });
});
