import { timeToMinutes } from './time';
import { effectiveWindow } from './occurrences';
import { WEEKDAY_FULL_LABELS } from './constants';
import type { CourseDraft, Weekday } from './types';

/**
 * PURE conflict detection.
 *
 * Two courses conflict when they share a weekday, their times genuinely overlap,
 * and their term windows overlap. "Genuinely overlap" is strict inequality, so
 * identical back-to-back slots (`09:00–10:00` then `10:00–11:00`) are never
 * flagged, and neither is the same room twice in a week.
 */

export interface Conflict {
    /** Course ids, always the smaller first so the pair is stable. */
    a: string;
    b: string;
    aName: string;
    bName: string;
    weekday: Weekday;
    /** `"HH:MM"` of the shared interval. */
    overlapStart: string;
    overlapEnd: string;
    minutes: number;
    sameRoom: boolean;
}

export interface ConflictSubject {
    id: string;
    draft: CourseDraft;
}

function minutesToLabel(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Do the inclusive term date ranges touch? */
function termsOverlap(a: CourseDraft, b: CourseDraft): boolean {
    return a.termStart <= b.termEnd && b.termStart <= a.termEnd;
}

/**
 * The overlap of two `[start, end)` minute intervals.
 * `null` when they merely touch (back-to-back) or do not meet at all.
 */
export function intervalOverlap(
    aStart: string,
    aEnd: string,
    bStart: string,
    bEnd: string,
): { start: number; end: number } | null {
    const as = timeToMinutes(aStart);
    const ae = timeToMinutes(aEnd);
    const bs = timeToMinutes(bStart);
    const be = timeToMinutes(bEnd);
    if (as === null || ae === null || bs === null || be === null) return null;

    const start = Math.max(as, bs);
    const end = Math.min(ae, be);
    return end > start ? { start, end } : null;
}

export function findConflicts(subjects: readonly ConflictSubject[]): Conflict[] {
    const conflicts: Conflict[] = [];

    for (let i = 0; i < subjects.length; i += 1) {
        for (let j = i + 1; j < subjects.length; j += 1) {
            const left = subjects[i];
            const right = subjects[j];
            if (!termsOverlap(left.draft, right.draft)) continue;

            const shared = left.draft.weekdays.filter((d) => right.draft.weekdays.includes(d));
            if (shared.length === 0) continue;

            const overlap = intervalOverlap(
                left.draft.start,
                left.draft.end,
                right.draft.start,
                right.draft.end,
            );
            if (!overlap) continue;

            const [a, b] = left.id < right.id ? [left, right] : [right, left];
            const aDraft = a === left ? left.draft : right.draft;
            const bDraft = a === left ? right.draft : left.draft;

            for (const weekday of shared) {
                conflicts.push({
                    a: a.id,
                    b: b.id,
                    aName: `${aDraft.code} ${aDraft.name}`.trim(),
                    bName: `${bDraft.code} ${bDraft.name}`.trim(),
                    weekday,
                    overlapStart: minutesToLabel(overlap.start),
                    overlapEnd: minutesToLabel(overlap.end),
                    minutes: overlap.end - overlap.start,
                    sameRoom:
                        aDraft.room.trim().toLowerCase() === bDraft.room.trim().toLowerCase() &&
                        aDraft.room.trim() !== '',
                });
            }
        }
    }

    return conflicts.sort((x, y) => {
        if (x.weekday !== y.weekday) return x.weekday - y.weekday;
        if (x.overlapStart !== y.overlapStart) return x.overlapStart < y.overlapStart ? -1 : 1;
        return x.a.localeCompare(y.a);
    });
}

/** Human sentence for the review step and the editor. */
export function describeConflict(conflict: Conflict): string {
    return (
        `${conflict.aName || 'Course'} and ${conflict.bName || 'Course'} overlap on ` +
        `${WEEKDAY_FULL_LABELS[conflict.weekday]} ${conflict.overlapStart}–${conflict.overlapEnd} ` +
        `(${conflict.minutes} min)` +
        (conflict.sameRoom ? ' — same room, so one of them is a misread.' : '.')
    );
}

/**
 * Does this course overlap a Google event the user already has?
 * Used to warn before a sync; a timetable class that lands on an existing
 * appointment is legal, but the student should know.
 */
export function overlapsExternal(
    draft: CourseDraft,
    external: { start: string; end: string; weekdays: readonly Weekday[]; summary: string },
): boolean {
    if (!draft.weekdays.some((d) => external.weekdays.includes(d))) return false;
    return intervalOverlap(draft.start, draft.end, external.start, external.end) !== null;
}

/** Whether a course produces any occurrence at all — the "this row is inert" check. */
export function hasNoOccurrences(draft: CourseDraft): boolean {
    return effectiveWindow(draft) === null || draft.weekdays.length === 0;
}
