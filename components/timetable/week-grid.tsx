'use client';

import { useEffect, useMemo, useState } from 'react';

import { GRID_SLOT_MINUTES } from '@/lib/timetable/constants';
import {
    buildWeekView,
    formatDayShort,
    formatWeekRange,
    gridSlots,
    placeCellsInColumn,
    shiftWeek,
    sundayStartOfWeek,
    teachingMinutesLabel,
} from '@/lib/timetable/week-view';
import type { SyncStatusValue } from '@/lib/timetable/types';
import type { StoredCourse } from '@/lib/timetable/types';

import { CourseCard } from './course-card';
import { FOCUS_CLASS, PRESS_CLASS, SectionTitle, SURFACE_CLASS } from './shared';

/** Slot height in rem, so a larger system font enlarges the grid instead of breaking it. */
const SLOT_HEIGHT_REM = 2.75;

interface WeekGridProps {
    courses: StoredCourse[];
    /** Today in campus time, computed on the server so the client clock cannot disagree. */
    today: string;
    nowTime: string;
    conflictIds: readonly string[];
    statusFor: (courseId: string) => SyncStatusValue | undefined;
}

export function WeekGrid({ courses, today, nowTime, conflictIds, statusFor }: WeekGridProps) {
    const [weekStart, setWeekStart] = useState(() => sundayStartOfWeek(today));

    // A timetable is only useful if it opens on the week you are in; if the term
    // moved under the student, "Today" is one tap away and never hidden.
    useEffect(() => {
        setWeekStart(sundayStartOfWeek(today));
    }, [today]);

    const view = useMemo(() => buildWeekView(courses, weekStart, today), [courses, weekStart, today]);
    const slots = useMemo(() => gridSlots(), []);
    const conflicts = useMemo(() => new Set(conflictIds), [conflictIds]);
    const nowMinutes = Number(nowTime.slice(0, 2)) * 60 + Number(nowTime.slice(3, 5));
    const showNowLine = weekStart === sundayStartOfWeek(today) && nowMinutes >= 8 * 60 && nowMinutes <= 18 * 60;

    return (
        <section aria-labelledby="week-heading" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
                <SectionTitle
                    id="week-heading"
                    hint={`${view.totalCells} class${view.totalCells === 1 ? '' : 'es'} this week. Times are IST, rooms as they were captured.`}
                >
                    Your week
                </SectionTitle>
                <WeekNavigation
                    weekStart={weekStart}
                    today={today}
                    label={formatWeekRange(weekStart)}
                    onChange={setWeekStart}
                />
            </div>

            {/* Desktop: the grid. Mobile: one day at a time, because six columns of
                text at 390px is unreadable rather than dense. */}
            <div className={`${SURFACE_CLASS} hidden overflow-hidden p-0 md:block`}>
                <GridBody
                    view={view}
                    slots={slots}
                    conflicts={conflicts}
                    statusFor={statusFor}
                    nowMinutes={showNowLine ? nowMinutes : null}
                />
            </div>

            <div className="md:hidden">
                <DayByDayList view={view} conflicts={conflicts} statusFor={statusFor} />
            </div>

            {view.isEmpty ? (
                <p className="text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                    Nothing is scheduled in {formatWeekRange(weekStart)}. If your classes are in a different week, use
                    the arrows above; if you have not added them yet, capture the timetable below.
                </p>
            ) : null}
        </section>
    );
}

function WeekNavigation({
    weekStart,
    today,
    label,
    onChange,
}: {
    weekStart: string;
    today: string;
    label: string;
    onChange: (weekStart: string) => void;
}) {
    const isCurrentWeek = weekStart === sundayStartOfWeek(today);
    return (
        <div className="flex items-center gap-1.5">
            <button
                type="button"
                aria-label="Previous week"
                onClick={() => onChange(shiftWeek(weekStart, -1))}
                className={`${FOCUS_CLASS} ${PRESS_CLASS} h-9 w-9 rounded-[var(--radius-md)] border border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)] hover:text-[var(--text-primary)]`}
            >
                ‹
            </button>
            <span className="min-w-[9.5rem] text-center font-mono text-[0.8125rem] text-[var(--text-secondary)]">
                {label}
            </span>
            <button
                type="button"
                aria-label="Next week"
                onClick={() => onChange(shiftWeek(weekStart, 1))}
                className={`${FOCUS_CLASS} ${PRESS_CLASS} h-9 w-9 rounded-[var(--radius-md)] border border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)] hover:text-[var(--text-primary)]`}
            >
                ›
            </button>
            <button
                type="button"
                disabled={isCurrentWeek}
                onClick={() => onChange(sundayStartOfWeek(today))}
                className={`${FOCUS_CLASS} ${PRESS_CLASS} btn-ghost text-[0.75rem] disabled:opacity-40`}
            >
                Today
            </button>
        </div>
    );
}

interface BodyProps {
    view: ReturnType<typeof buildWeekView>;
    slots: ReturnType<typeof gridSlots>;
    conflicts: Set<string>;
    statusFor: (courseId: string) => SyncStatusValue | undefined;
    nowMinutes: number | null;
}

function GridBody({ view, slots, conflicts, statusFor, nowMinutes }: BodyProps) {
    const columnHeight = `calc(${SLOT_HEIGHT_REM}rem * ${slots.length})`;
    return (
        <div className="grid grid-cols-[4.5rem_repeat(6,minmax(0,1fr))]">
            <TimeGutter slots={slots} heightRem={SLOT_HEIGHT_REM} />
            {view.columns.map((column) => {
                const { placed, unplotted } = placeCellsInColumn(column.cells);
                return (
                    <div
                        key={column.weekday}
                        className="border-l border-[var(--glass-border)]"
                        aria-label={`${column.fullLabel} ${formatDayShort(column.date)}`}
                    >
                        <DayHeader
                            label={column.label}
                            date={formatDayShort(column.date)}
                            minutes={column.teachingMinutes}
                            isToday={column.isToday}
                        />
                        <div className="relative" style={{ height: columnHeight }}>
                            <SlotLines count={slots.length} />
                            {nowMinutes !== null && column.isToday ? (
                                <NowLine minutes={nowMinutes} slotHeight={SLOT_HEIGHT_REM} />
                            ) : null}
                            {placed.map((item) => (
                                <div
                                    key={item.cell.id}
                                    className="absolute p-[3px]"
                                    style={{
                                        top: `calc(${SLOT_HEIGHT_REM}rem * ${item.startSlot})`,
                                        height: `calc(${SLOT_HEIGHT_REM}rem * ${item.spanSlots})`,
                                        left: `${(item.lane / item.lanes) * 100}%`,
                                        width: `${(1 / item.lanes) * 100}%`,
                                    }}
                                >
                                    <CourseCard
                                        course={item.cell}
                                        cell={item.cell}
                                        conflicted={conflicts.has(item.cell.id)}
                                        status={statusFor(item.cell.id)}
                                        dense
                                    />
                                </div>
                            ))}
                            {unplotted.map((cell) => (
                                <div key={cell.id} className="px-1 pb-1" style={{ marginTop: `calc(${SLOT_HEIGHT_REM}rem * ${slots.length})` }}>
                                    <CourseCard course={cell} cell={cell} conflicted={conflicts.has(cell.id)} status={statusFor(cell.id)} dense />
                                </div>
                            ))}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function DayHeader({ label, date, minutes, isToday }: { label: string; date: string; minutes: number; isToday: boolean }) {
    return (
        <div
            className={`flex flex-col gap-0.5 border-b border-[var(--glass-border)] px-2 py-2 ${isToday ? 'bg-[var(--bg-hover)]' : 'bg-[var(--bg-surface)]'}`}
        >
            <span className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                {label}
                {isToday ? <span className="ml-1 font-normal normal-case tracking-normal text-[var(--brand-light)]">today</span> : null}
            </span>
            <span className="font-mono text-[0.6875rem] text-[var(--text-subtle)]">{date}</span>
            {minutes > 0 ? (
                <span className="text-[0.6875rem] text-[var(--text-muted)]">{teachingMinutesLabel(minutes)}</span>
            ) : null}
        </div>
    );
}

function TimeGutter({ slots, heightRem }: { slots: ReturnType<typeof gridSlots>; heightRem: number }) {
    return (
        <div aria-hidden="true">
            <div className="h-[3.0625rem]" />
            <div className="relative">
                {slots.map((slot) => (
                    <div
                        key={slot.index}
                        className="pr-1 text-right font-mono text-[0.625rem] leading-[0.875rem] text-[var(--text-subtle)]"
                        style={{ height: `${heightRem}rem` }}
                    >
                        {slot.minutes % 60 === 0 ? slot.label : ''}
                    </div>
                ))}
            </div>
        </div>
    );
}

function SlotLines({ count }: { count: number }) {
    return (
        <>
            {Array.from({ length: count }, (_, index) => (
                <div
                    key={index}
                    aria-hidden="true"
                    className="absolute left-0 right-0 border-t border-[var(--glass-border)] opacity-60"
                    style={{ top: `${SLOT_HEIGHT_REM * index}rem`, height: `${SLOT_HEIGHT_REM}rem` }}
                />
            ))}
        </>
    );
}

function NowLine({ minutes, slotHeight }: { minutes: number; slotHeight: number }) {
    const offsetFromGridStart = minutes - 8 * 60;
    const rem = (offsetFromGridStart / GRID_SLOT_MINUTES) * slotHeight;
    return (
        <div
            aria-hidden="true"
            className="absolute left-0 right-0 z-10 border-t-2 border-[var(--brand)]"
            style={{ top: `${rem}rem` }}
        />
    );
}

function DayByDayList({ view, conflicts, statusFor }: Omit<BodyProps, 'slots' | 'nowMinutes'>) {
    const active = view.columns.filter((column) => column.cells.length > 0);
    if (active.length === 0) {
        return (
            <div className={`${SURFACE_CLASS} text-[0.8125rem] text-[var(--text-muted)]`}>
                No classes in {formatWeekRange(view.weekStart)}.
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-3">
            {active.map((column) => (
                <section key={column.weekday} className={`${SURFACE_CLASS} p-0`} aria-label={column.fullLabel}>
                    <h3 className="border-b border-[var(--glass-border)] px-3 py-2 text-[0.8125rem] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                        {column.fullLabel} · {formatDayShort(column.date)}
                        <span className="ml-2 font-normal normal-case tracking-normal text-[var(--text-subtle)]">
                            {teachingMinutesLabel(column.teachingMinutes)}
                        </span>
                    </h3>
                    <ul className="flex flex-col gap-2 p-3">
                        {column.cells.map((cell) => (
                            <li key={cell.id}>
                                <CourseCard
                                    course={cell}
                                    weekday={column.weekday}
                                    conflicted={conflicts.has(cell.id)}
                                    status={statusFor(cell.id)}
                                />
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}
