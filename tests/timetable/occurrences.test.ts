import { describe, expect, it } from 'vitest';

import { expandAll, expandCourse, expandFlat, effectiveWindow, firstOccurrenceDate } from '@/lib/timetable/occurrences';
import type { CourseDraft } from '@/lib/timetable/types';

/**
 * Occurrence expansion.
 *
 * These are the boundary cases the brief names, and the ones a student actually
 * hits: a Tuesday/Thursday lecture across a term, the first and last week, a
 * course that starts mid-term, and a lab on one weekday only.
 *
 * Note nothing here reads the host clock or timezone: `istToEpochMs` works from
 * the fixed +05:30 offset, so the assertions hold under any `TZ`.
 */

const TERM = { termStart: '2026-07-27', termEnd: '2026-11-28' };

function course(overrides: Partial<CourseDraft> = {}): CourseDraft {
    return {
        code: '21BCS301',
        name: 'Design & Analysis of Algorithms',
        room: 'RH-204',
        faculty: 'Dr. A. Lalitha Devi',
        weekdays: [2, 4],
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        ...TERM,
        ...overrides,
    };
}

describe('expandCourse — a Tuesday/Thursday 09:00 lecture across the term window', () => {
    it('produces only Tuesdays and Thursdays', () => {
        const occurrences = expandCourse(course(), { from: '2026-08-01', to: '2026-08-31' });
        expect(occurrences.length).toBeGreaterThan(0);
        for (const occurrence of occurrences) {
            expect([2, 4]).toContain(occurrence.weekday);
        }
    });

    it('produces 8 occurrences for the four weeks of August 2026 (Tue 4, Thu 4)', () => {
        // August 2026: Tuesdays 4, 11, 18, 25 and Thursdays 6, 13, 20, 27.
        const occurrences = expandCourse(course(), { from: '2026-08-01', to: '2026-08-31' });
        expect(occurrences.map((o) => o.date)).toEqual([
            '2026-08-04',
            '2026-08-06',
            '2026-08-11',
            '2026-08-13',
            '2026-08-18',
            '2026-08-20',
            '2026-08-25',
            '2026-08-27',
        ]);
    });

    it('keeps the IST wall clock and converts to the right UTC instant (09:00 IST = 03:30Z)', () => {
        const [first] = expandCourse(course(), { from: '2026-08-04', to: '2026-08-04' });
        expect(first.startUtc).toBe('2026-08-04T03:30:00Z');
        expect(first.endUtc).toBe('2026-08-04T04:30:00Z');
        expect(first.startLocal).toBe('09:00');
        expect(first.endLocal).toBe('10:00');
    });

    it('is ordered by date', () => {
        const occurrences = expandCourse(course(), { from: '2026-08-01', to: '2026-09-30' });
        const dates = occurrences.map((o) => o.date);
        expect([...dates].sort()).toEqual(dates);
    });
});

describe('expandCourse — first-week and last-week boundaries', () => {
    it('includes a class falling exactly on the term start date', () => {
        // 2026-07-27 is a Monday; make the course meet on Mondays to land on day one.
        const occurrences = expandCourse(course({ weekdays: [1] }));
        expect(occurrences[0].date).toBe('2026-07-27');
    });

    it('includes the class on the term end date and stops there', () => {
        // 2026-11-28 is a Saturday.
        const occurrences = expandCourse(course({ weekdays: [6] }));
        const last = occurrences[occurrences.length - 1];
        expect(last.date).toBe('2026-11-28');
        expect(occurrences).toHaveLength(18); // six full months of Saturdays, 2026-08-01 .. 2026-11-28
    });

    it('never emits a class before the term starts', () => {
        // 2026-07-26 is the Sunday in the week *before* a Monday start; the first
        // Sunday inside the term is 2026-08-02.
        const occurrences = expandCourse(course({ weekdays: [0], ...TERM }));
        expect(occurrences[0].date).toBe('2026-08-02');
        for (const occurrence of occurrences) expect(occurrence.date >= '2026-07-27').toBe(true);
    });

    it('clamps to the term when the caller asks for a wider window', () => {
        const occurrences = expandCourse(course({ weekdays: [6] }), { from: '2026-01-01', to: '2027-12-31' });
        expect(occurrences[0].date).toBe('2026-08-01');
        expect(occurrences[occurrences.length - 1].date).toBe('2026-11-28');
    });

    it('returns nothing when the requested window is entirely before the term', () => {
        expect(effectiveWindow(course(), { from: '2026-01-01', to: '2026-02-01' })).toBeNull();
        expect(expandCourse(course(), { from: '2026-01-01', to: '2026-02-01' })).toEqual([]);
    });
});

describe('expandCourse — a course that starts mid-term', () => {
    it('emits nothing before its own term start, even inside a wider window', () => {
        // 2026-09-15 is itself a Tuesday, so the first class lands on day one of
        // the late start; nothing from July or August appears.
        const late = course({ termStart: '2026-09-15', weekdays: [2, 4] });
        const occurrences = expandCourse(late, { from: '2026-07-27', to: '2026-11-28' });
        expect(occurrences[0].date).toBe('2026-09-15');
        expect(occurrences[1].date).toBe('2026-09-17');
    });

    it('honours a course that also ends early', () => {
        const short = course({ termStart: '2026-09-01', termEnd: '2026-09-30', weekdays: [1] });
        const dates = expandCourse(short).map((o) => o.date);
        expect(dates).toEqual(['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28']);
    });

    it('reports the first real class date rather than the term start', () => {
        expect(firstOccurrenceDate(course({ weekdays: [2], termStart: '2026-07-27' }))).toBe('2026-07-28');
    });
});

describe('expandCourse — a lab on one weekday only', () => {
    it('emits one two-hour occurrence per matching week', () => {
        const lab = course({ code: '21BCS303', weekdays: [5], start: '14:00', end: '16:00', kind: 'lab' });
        const occurrences = expandCourse(lab, { from: '2026-10-01', to: '2026-10-31' });
        expect(occurrences.map((o) => o.date)).toEqual([
            '2026-10-02',
            '2026-10-09',
            '2026-10-16',
            '2026-10-23',
            '2026-10-30',
        ]);
        for (const occurrence of occurrences) {
            expect(occurrence.weekday).toBe(5);
            expect(occurrence.kind).toBe('lab');
            expect(occurrence.startLocal).toBe('14:00');
            expect(occurrence.endLocal).toBe('16:00');
        }
    });

    it('carries the lab room through to the occurrence', () => {
        const lab = course({ weekdays: [3], room: 'Lab 3, CS Block' });
        expect(expandCourse(lab)[0].room).toBe('Lab 3, CS Block');
    });
});

describe('expandCourse — refuses to invent occurrences', () => {
    it('drops an inverted slot instead of looping forever', () => {
        expect(expandCourse(course({ start: '11:00', end: '10:00' }))).toEqual([]);
    });

    it('drops an empty weekday set', () => {
        expect(expandCourse(course({ weekdays: [] }))).toEqual([]);
    });

    it('drops a reversed term', () => {
        expect(expandCourse(course({ termStart: '2026-11-28', termEnd: '2026-07-27' }))).toEqual([]);
    });

    it('bounds a pathological term window rather than allocating without limit', () => {
        const forever = course({ termEnd: '2099-12-31' });
        expect(expandCourse(forever).length).toBeLessThanOrEqual(400);
    });
});

describe('expandAll / expandFlat', () => {
    const withIds = [
        { ...course(), id: 'a' },
        { ...course({ weekdays: [5], start: '14:00', end: '16:00' }), id: 'b' },
    ];

    it('keys the map by course id', () => {
        const map = expandAll(withIds, { from: '2026-08-01', to: '2026-08-31' });
        expect([...map.keys()].sort()).toEqual(['a', 'b']);
        expect(map.get('a')).toHaveLength(8);
        expect(map.get('b')).toHaveLength(4);
    });

    it('sorts the flat list by start instant', () => {
        const flat = expandFlat(withIds, { from: '2026-08-01', to: '2026-08-08' });
        const starts = flat.map((o) => o.startUtc);
        expect([...starts].sort()).toEqual(starts);
    });
});
