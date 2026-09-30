import { describe, expect, it } from 'vitest';

import {
    blockLayout,
    buildWeekView,
    campusClock,
    coursesByWeekday,
    formatDayShort,
    formatWeekRange,
    gridSlotCount,
    gridSlots,
    inertCourses,
    minutesByWeekday,
    nextClass,
    outsideGridCourses,
    placeCellsInColumn,
    shiftWeek,
    slotIndexOf,
    sundayStartOfWeek,
    teachingMinutesLabel,
    timeRangeLabel,
    weekdayChips,
    weekdaysInCourses,
} from '@/lib/timetable/week-view';
import type { CourseDraft, StoredCourse, Weekday } from '@/lib/timetable/types';

/**
 * The week-view model, as pure logic.
 *
 * This is the file the grid's arithmetic comes from, so the things a screenshot
 * cannot prove — which slot a 09:10 class lands in, whether an overlap shares a
 * column or hides behind it, whether "next class" skips a lecture that already
 * ended — are proved here instead.
 *
 * The grid draws 08:00–18:00 in half-hour rows, so `SLOT_COUNT` is 20 and slot 0
 * is 08:00.
 */

/** 2026-09-27 is a Sunday; that week runs Mon 28 … Sat 3 Oct. */
const SUNDAY = '2026-09-27';
const WEDNESDAY = '2026-09-30';

function course(overrides: Partial<StoredCourse> = {}): StoredCourse {
    return {
        id: 'c1',
        code: '21BCS301',
        name: 'Design and Analysis of Algorithms',
        room: 'RH-204',
        faculty: 'Dr. A. Lalitha Devi',
        weekdays: [1, 3] as Weekday[],
        termStart: '2026-07-27',
        termEnd: '2026-12-05',
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        source: 'manual',
        ...overrides,
    };
}

describe('slot geometry', () => {
    it('draws twenty half-hour rows from 08:00 to 17:30', () => {
        const slots = gridSlots();
        expect(slots).toHaveLength(gridSlotCount());
        expect(gridSlotCount()).toBe(20);
        expect(slots[0].label).toBe('08:00');
        expect(slots[slots.length - 1].label).toBe('17:30');
    });

    it('puts a 09:10 class in the 09:00 row rather than pushing it down a row', () => {
        expect(slotIndexOf('08:00')).toBe(0);
        expect(slotIndexOf('09:10')).toBe(2);
        expect(slotIndexOf('09:30')).toBe(3);
    });

    it('refuses to plot outside the drawn day, which is what the list under the grid is for', () => {
        expect(slotIndexOf('07:30')).toBeNull();
        expect(slotIndexOf('18:00')).toBeNull();
        expect(slotIndexOf('23:00')).toBeNull();
        expect(slotIndexOf('not a time')).toBeNull();
    });

    it('rounds a span up to whole slots and never below one', () => {
        expect(blockLayout({ start: '09:00', end: '10:00' } as CourseDraft)).toMatchObject({ startSlot: 2, spanSlots: 2 });
        expect(blockLayout({ start: '09:00', end: '09:20' } as CourseDraft)).toMatchObject({ startSlot: 2, spanSlots: 1 });
        expect(blockLayout({ start: '14:00', end: '16:30' } as CourseDraft)).toMatchObject({ startSlot: 12, spanSlots: 5 });
    });

    it('clips a class that runs past the bottom of the grid and says so', () => {
        const layout = blockLayout({ start: '17:30', end: '19:00' } as CourseDraft);
        expect(layout.startSlot).toBe(19);
        expect(layout.spanSlots).toBe(1);
        expect(layout.clippedBelow).toBe(true);
    });
});

describe('weekdaysInCourses and bucketing', () => {
    it('deduplicates and returns calendar order', () => {
        expect(weekdaysInCourses([course({ weekdays: [3, 1] }), course({ id: 'c2', weekdays: [1, 5] })])).toEqual([1, 3, 5]);
    });

    it('returns nothing for an empty timetable, which is not the same as an error', () => {
        expect(weekdaysInCourses([])).toEqual([]);
    });

    it('buckets per day and sorts each bucket by time, then code', () => {
        const buckets = coursesByWeekday([
            course({ id: 'late', start: '14:00' }),
            course({ id: 'mat', code: '21MAT301', start: '09:00' }),
            course({ id: 'cs', code: '21BCS302', start: '09:00' }),
        ]);
        // 09:00 pairs break on the code, so the order does not depend on input order.
        expect(buckets[1].map((entry) => entry.id)).toEqual(['cs', 'mat', 'late']);
        expect(buckets[0]).toEqual([]);
        expect(buckets[2]).toEqual([]);
    });
});

describe('buildWeekView', () => {
    it('lays the six campus days Mon-Sat across the displayed week', () => {
        const view = buildWeekView([course()], SUNDAY, WEDNESDAY);
        expect(view.columns.map((column) => column.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
        expect(view.columns.map((column) => column.date)).toEqual([
            '2026-09-28',
            '2026-09-29',
            '2026-09-30',
            '2026-10-01',
            '2026-10-02',
            '2026-10-03',
        ]);
        expect(view.weekEnd).toBe('2026-10-03');
    });

    it('lists a Tuesday/Thursday lecture on exactly those two days', () => {
        const view = buildWeekView([course({ weekdays: [2, 4] })], SUNDAY, WEDNESDAY);
        const withCells = view.columns.filter((column) => column.cells.length > 0).map((column) => column.label);
        expect(withCells).toEqual(['Tue', 'Thu']);
        expect(view.activeDays).toEqual([2, 4]);
    });

    it('marks today even on a day with nothing on it', () => {
        const view = buildWeekView([course({ weekdays: [2, 4] })], SUNDAY, WEDNESDAY);
        expect(view.columns.find((column) => column.label === 'Wed')?.isToday).toBe(true);
        expect(view.columns.find((column) => column.label === 'Wed')?.cells).toEqual([]);
    });

    it('marks only the one real today, and only in the week it belongs to', () => {
        const view = buildWeekView([course()], SUNDAY, WEDNESDAY);
        const todays = view.columns.filter((column) => column.isToday).map((column) => column.label);
        expect(todays).toEqual(['Wed']);
        // The same Monday column, one week later: no day claims to be today.
        expect(buildWeekView([course()], SUNDAY, '2026-10-05').columns.some((column) => column.isToday)).toBe(false);
    });

    it('shows a class whose term starts next month rather than hiding it, and labels it', () => {
        const later = course({ termStart: '2026-11-02', termEnd: '2026-12-05' });
        const view = buildWeekView([later], SUNDAY, WEDNESDAY);
        const cells = view.columns.flatMap((column) => column.cells);
        expect(cells.length).toBeGreaterThan(0);
        expect(cells.every((cell) => cell.startsAfterThisWeek)).toBe(true);
        expect(cells[0].firstDate).toBe('2026-11-02');
    });

    it('flags a class whose term has already ended', () => {
        const over = course({ termStart: '2026-01-05', termEnd: '2026-04-30' });
        const cells = buildWeekView([over], SUNDAY, WEDNESDAY).columns.flatMap((column) => column.cells);
        expect(cells.every((cell) => cell.finished)).toBe(true);
    });

    it('flags a row with unusable dates as having no window, instead of rendering a phantom class', () => {
        const broken = course({ termStart: '', termEnd: '' });
        const cells = buildWeekView([broken], SUNDAY, WEDNESDAY).columns.flatMap((column) => column.cells);
        expect(cells.every((cell) => cell.noWindow)).toBe(true);
        expect(inertCourses([broken])).toHaveLength(1);
        expect(inertCourses([course()])).toHaveLength(0);
    });

    it('counts a day minutes and total cells, and calls an empty week empty', () => {
        const view = buildWeekView([course({ start: '09:00', end: '10:00' }), course({ id: 'c2', start: '10:00', end: '12:30' })], SUNDAY, WEDNESDAY);
        const monday = view.columns[0];
        // Both rows meet Monday: 60 min plus 150 min.
        expect(monday.teachingMinutes).toBe(210);
        expect(view.totalCells).toBe(4);
        expect(view.isEmpty).toBe(false);
        expect(buildWeekView([], SUNDAY, WEDNESDAY).isEmpty).toBe(true);
    });

    it('keeps Sunday out of the week, because SRM AP teaches Mon-Sat', () => {
        const sundayOnly = course({ weekdays: [0] });
        const view = buildWeekView([sundayOnly], SUNDAY, WEDNESDAY);
        expect(view.columns.flatMap((column) => column.cells)).toEqual([]);
        // The row is not lost: the list view still has it, and the weekday set knows it.
        expect(weekdaysInCourses([sundayOnly])).toEqual([0]);
    });
});

describe('placeCellsInColumn', () => {
    const cellsOf = (...starts: [string, string][]) =>
        buildWeekView(
            starts.map(([start, end], index) => course({ id: `c${index}`, weekdays: [1], start, end })),
            SUNDAY,
        ).columns[0].cells;

    it('gives back-to-back classes the full width, one after the other', () => {
        const { placed } = placeCellsInColumn(cellsOf(['09:00', '10:00'], ['10:00', '11:00']));
        expect(placed.map((item) => [item.startSlot, item.spanSlots, item.lanes])).toEqual([
            [2, 2, 1],
            [4, 2, 1],
        ]);
    });

    it('splits the column when two classes genuinely overlap, so both stay visible', () => {
        const { placed } = placeCellsInColumn(cellsOf(['09:00', '10:30'], ['10:00', '11:00']));
        expect(placed).toHaveLength(2);
        expect(placed[0].lanes).toBe(2);
        expect(placed[1].lanes).toBe(2);
        expect(placed.map((item) => item.lane)).toEqual([0, 1]);
    });

    it('keeps a chained overlap in one cluster so widths do not change mid-column', () => {
        // 09:00-10:00 and 10:00-11:00 do not touch, but 09:30-10:30 overlaps both,
        // so all three share one cluster of two lanes: a card that narrowed halfway
        // down the column would read as a rendering fault.
        const { placed } = placeCellsInColumn(cellsOf(['09:00', '10:00'], ['09:30', '10:30'], ['10:00', '11:00']));
        expect(placed.map((item) => item.lane)).toEqual([0, 1, 0]);
        expect(placed.map((item) => item.lanes)).toEqual([2, 2, 2]);
    });

    it('does not share a column width with a class that finished before the next started', () => {
        const { placed } = placeCellsInColumn(cellsOf(['09:00', '10:00'], ['11:00', '12:00']));
        expect(placed.map((item) => [item.lane, item.lanes])).toEqual([[0, 1], [0, 1]]);
    });

    it('returns unplotable cells separately instead of dropping them', () => {
        const { placed, unplotted } = placeCellsInColumn(cellsOf(['09:00', '10:00'], ['07:00', '08:00']));
        expect(placed).toHaveLength(1);
        expect(unplotted).toHaveLength(1);
        expect(unplotted[0].start).toBe('07:00');
        expect(outsideGridCourses([course({ start: '07:00', end: '08:00' })])).toHaveLength(1);
    });
});

describe('nextClass', () => {
    const mondayClass = course({ id: 'mon', weekdays: [1], start: '09:00', end: '10:00' });
    const wednesday = course({ id: 'wed', weekdays: [3], start: '11:00', end: '12:00' });

    it('names today class when it has not started', () => {
        const next = nextClass([mondayClass, wednesday], { date: '2026-09-28', time: '08:00' });
        expect(next?.course.id).toBe('mon');
        expect(next?.isToday).toBe(true);
        expect(next?.minutesAway).toBe(60);
        expect(next?.inProgress).toBe(false);
        expect(next?.label).toBe('Today 09:00');
    });

    it('treats a class running right now as the next one, not the previous one', () => {
        const next = nextClass([mondayClass], { date: '2026-09-28', time: '09:30' });
        expect(next?.course.id).toBe('mon');
        expect(next?.inProgress).toBe(true);
        expect(next?.minutesAway).toBe(0);
    });

    it('moves on to the next day once today classes are finished', () => {
        const next = nextClass([mondayClass, wednesday], { date: '2026-09-28', time: '18:00' });
        expect(next?.course.id).toBe('wed');
        expect(next?.isToday).toBe(false);
        expect(next?.date).toBe('2026-09-30');
        expect(next?.label).toBe('Wednesday 11:00');
    });

    it('ignores a class outside its own term window', () => {
        const ended = course({ id: 'done', weekdays: [3], start: '11:00', end: '12:00', termStart: '2026-01-05', termEnd: '2026-04-30' });
        expect(nextClass([mondayClass, ended], { date: '2026-09-28', time: '18:00' })).toBeNull();
    });

    it('gives up after seven days rather than reaching into next month', () => {
        const farFuture = course({ id: 'later', weekdays: [1], termStart: '2026-12-01', termEnd: '2026-12-31' });
        expect(nextClass([farFuture], { date: '2026-09-28', time: '08:00' })).toBeNull();
    });

    it('returns nothing for an empty timetable', () => {
        expect(nextClass([], { date: WEDNESDAY, time: '08:00' })).toBeNull();
    });
});

describe('labels and clocks', () => {
    it('formats a day without the host locale or timezone', () => {
        expect(formatDayShort('2026-09-28')).toBe('28 Sep');
        expect(formatDayShort('not-a-date')).toBe('not-a-date');
    });

    it('formats a week range once, naming the year only at the end', () => {
        expect(formatWeekRange(SUNDAY)).toBe('27 Sep – 3 Oct 2026');
        expect(formatWeekRange('2026-10-04')).toBe('4 Oct – 10 Oct 2026');
    });

    it('orders weekday chips Monday first, the way a timetable is read', () => {
        expect(weekdayChips([5, 1])).toBe('Mon, Fri');
        expect(weekdayChips([6, 0])).toBe('Sat, Sun');
        expect(weekdayChips([2, 2, 4])).toBe('Tue, Thu');
    });

    it('describes a day of teaching in the units a student cares about', () => {
        expect(teachingMinutesLabel(60)).toBe('1 h');
        expect(teachingMinutesLabel(90)).toBe('1 h 30 min');
        expect(teachingMinutesLabel(25)).toBe('25 min');
        expect(timeRangeLabel('09:00', '10:00')).toBe('09:00–10:00');
    });

    it('shifts a whole week at a time', () => {
        expect(shiftWeek(SUNDAY, 1)).toBe('2026-10-04');
        expect(shiftWeek(SUNDAY, -1)).toBe('2026-09-20');
        expect(sundayStartOfWeek(WEDNESDAY)).toBe(SUNDAY);
        expect(sundayStartOfWeek(SUNDAY)).toBe(SUNDAY);
    });

    it('sums minutes per weekday including days with nothing on them', () => {
        const totals = minutesByWeekday([course({ weekdays: [1, 3] })]);
        expect(totals[1]).toBe(60);
        expect(totals[3]).toBe(60);
        expect(totals[5]).toBe(0);
    });

    it('reads the campus clock from an injected instant, not the host timezone', () => {
        // 04:00 UTC is 09:30 IST on the same day.
        expect(campusClock(Date.UTC(2026, 8, 30, 4, 0, 0))).toEqual({ date: '2026-09-30', time: '09:30' });
        // 19:00 UTC on 30 Sep is already 00:30 on 1 Oct in Chennai.
        expect(campusClock(Date.UTC(2026, 8, 30, 19, 0, 0))).toEqual({ date: '2026-10-01', time: '00:30' });
    });
});
