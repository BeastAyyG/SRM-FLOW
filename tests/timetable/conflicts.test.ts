import { describe, expect, it } from 'vitest';

import { describeConflict, findConflicts, intervalOverlap, overlapsExternal } from '@/lib/timetable/conflicts';
import type { CourseDraft } from '@/lib/timetable/types';

/**
 * Conflict detection: two overlapping slots must be reported, identical
 * back-to-back slots must not be.
 */

const TERM = { termStart: '2026-07-27', termEnd: '2026-11-28' };

function course(overrides: Partial<CourseDraft> = {}): CourseDraft {
    return {
        code: 'A',
        name: 'Course A',
        room: 'RH-204',
        faculty: '',
        weekdays: [2],
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        ...TERM,
        ...overrides,
    };
}

describe('intervalOverlap', () => {
    it('reports a genuine overlap', () => {
        expect(intervalOverlap('09:00', '10:00', '09:30', '10:30')).toEqual({ start: 570, end: 600 });
    });

    it('does not report back-to-back slots', () => {
        expect(intervalOverlap('09:00', '10:00', '10:00', '11:00')).toBeNull();
    });

    it('does not report identical slots that merely touch at both ends', () => {
        expect(intervalOverlap('09:00', '09:00', '09:00', '09:00')).toBeNull();
    });

    it('reports full containment', () => {
        expect(intervalOverlap('09:00', '12:00', '10:00', '11:00')).toEqual({ start: 600, end: 660 });
    });

    it('returns null for an unreadable time', () => {
        expect(intervalOverlap('25:00', '26:00', '09:00', '10:00')).toBeNull();
    });
});

describe('findConflicts', () => {
    it('reports two courses overlapping on a shared weekday', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ code: 'A', weekdays: [2, 4], start: '09:00', end: '10:00' }) },
            { id: 'b', draft: course({ code: 'B', weekdays: [2, 4], start: '09:30', end: '10:30' }) },
        ]);
        // One conflict per shared weekday: Tuesday and Thursday.
        expect(conflicts).toHaveLength(2);
        expect(conflicts.map((c) => c.weekday)).toEqual([2, 4]);
        expect(conflicts[0].minutes).toBe(30);
        expect(conflicts[0].overlapStart).toBe('09:30');
        expect(conflicts[0].overlapEnd).toBe('10:00');
    });

    it('does not flag identical back-to-back slots', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ start: '09:00', end: '10:00' }) },
            { id: 'b', draft: course({ code: 'B', start: '10:00', end: '11:00' }) },
        ]);
        expect(conflicts).toEqual([]);
    });

    it('does not flag the same time on different weekdays', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ weekdays: [2] }) },
            { id: 'b', draft: course({ code: 'B', weekdays: [4] }) },
        ]);
        expect(conflicts).toEqual([]);
    });

    it('does not flag overlapping times whose terms do not overlap', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ termEnd: '2026-10-01' }) },
            { id: 'b', draft: course({ code: 'B', termStart: '2026-10-15', termEnd: '2026-12-20' }) },
        ]);
        expect(conflicts).toEqual([]);
    });

    it('is stable regardless of the order the rows arrive in', () => {
        const a = { id: 'a', draft: course({ code: 'A' }) };
        const b = { id: 'b', draft: course({ code: 'B', start: '09:30', end: '10:30' }) };
        const forward = findConflicts([a, b]);
        const backward = findConflicts([b, a]);
        expect(backward).toEqual(forward);
        expect(forward[0].a).toBe('a');
        expect(forward[0].b).toBe('b');
    });

    it('marks a same-room clash, which is the usual sign of a misread grid', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ room: 'RH-204' }) },
            { id: 'b', draft: course({ code: 'B', room: 'rh-204', start: '09:30', end: '10:30' }) },
        ]);
        expect(conflicts[0].sameRoom).toBe(true);
    });

    it('describes a conflict in a sentence a student can act on', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course({ code: '21BCS301', name: 'DAA', room: 'RH-204' }) },
            { id: 'b', draft: course({ code: '21BCS302', name: 'OS', room: 'LH-101', start: '09:30', end: '10:30' }) },
        ]);
        expect(describeConflict(conflicts[0])).toBe(
            '21BCS301 DAA and 21BCS302 OS overlap on Tuesday 09:30–10:00 (30 min).',
        );
        // Same room is the classic sign of a misread grid, so it is called out.
        const clash = findConflicts([
            { id: 'a', draft: course({ code: 'A', name: 'Alpha', room: 'RH-204' }) },
            { id: 'b', draft: course({ code: 'B', name: 'Beta', room: 'RH-204', start: '09:30', end: '10:30' }) },
        ]);
        expect(describeConflict(clash[0])).toContain('same room');
    });

    it('returns nothing for a single course', () => {
        expect(findConflicts([{ id: 'a', draft: course() }])).toEqual([]);
    });

    it('copes with a timetable containing itself twice', () => {
        const conflicts = findConflicts([
            { id: 'a', draft: course() },
            { id: 'b', draft: course() },
        ]);
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0].minutes).toBe(60);
    });
});

describe('overlapsExternal', () => {
    const draft = course({ weekdays: [2] });

    it('flags a clash with an existing calendar appointment', () => {
        expect(
            overlapsExternal(draft, { start: '09:30', end: '11:00', weekdays: [2], summary: 'Doctor' }),
        ).toBe(true);
    });

    it('ignores an appointment on another day', () => {
        expect(
            overlapsExternal(draft, { start: '09:30', end: '11:00', weekdays: [3], summary: 'Doctor' }),
        ).toBe(false);
    });
});
