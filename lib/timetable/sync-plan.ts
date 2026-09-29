import { contentSignature } from './signature';
import { COURSE_KIND_VALUES, normalizeWeekdays, SOURCE_VALUES } from './validate';
import type { CourseDraft, CourseSyncRecord, CourseSource, StoredCourse, SyncOp } from './types';

/**
 * PURE sync planning.
 *
 * This function is the whole idempotency story: given what the student has and
 * what we already pushed, decide create / update / skip / delete. It performs no
 * IO, so "running the sync twice creates nothing new" is a unit test and not an
 * integration hope.
 */

export interface PlannableCourse {
    id: string;
    draft: CourseDraft;
}

export interface PlanOptions {
    /**
     * When false, a course with no stored record is planned as `create` even if
     * one exists — used only by the "rebuild everything" action.
     */
    reuseExisting?: boolean;
    /** Courses to force a patch for, e.g. after the student edits a room. */
    forceUpdateIds?: readonly string[];
}

export interface SyncPlan {
    ops: SyncOp[];
    /** Diagnostic counts, shown verbatim before the user confirms a long run. */
    counts: { create: number; update: number; skip: number; delete: number };
}

function recordFor(records: readonly CourseSyncRecord[], courseId: string): CourseSyncRecord | undefined {
    return records.find((r) => r.courseId === courseId);
}

function signatureMatches(record: CourseSyncRecord | undefined, id: string, draft: CourseDraft): boolean {
    if (!record?.signature) return false;
    return record.signature === contentSignature(id, draft);
}

/** The single-course decision, exposed so the per-course action can call it alone. */
export function planCourseSync(
    course: PlannableCourse,
    records: readonly CourseSyncRecord[],
    options: PlanOptions = {},
): SyncOp {
    const { reuseExisting = true, forceUpdateIds = [] } = options;
    const record = recordFor(records, course.id);
    const forced = forceUpdateIds.includes(course.id);

    if (!record || !record.eventId) {
        return {
            kind: 'create',
            courseId: course.id,
            course: course.draft,
            reason: record?.eventId ? 'Stored event id was cleared.' : 'Never synced.',
        };
    }
    if (!reuseExisting) {
        return { kind: 'create', courseId: course.id, course: course.draft, reason: 'Rebuild requested.' };
    }
    if (forced) {
        return { kind: 'update', courseId: course.id, course: course.draft, eventId: record.eventId, reason: 'Re-sync requested.' };
    }
    if (record.status === 'error') {
        return { kind: 'update', courseId: course.id, course: course.draft, eventId: record.eventId, reason: 'Retrying a failed push.' };
    }
    if (!signatureMatches(record, course.id, course.draft)) {
        return { kind: 'update', courseId: course.id, course: course.draft, eventId: record.eventId, reason: 'Class details changed.' };
    }
    return { kind: 'skip', courseId: course.id, eventId: record.eventId, reason: 'Already matches Google.' };
}

/**
 * Full plan: every course, plus cleanup for records whose course is gone
 * (deleted directly, or deleted in the same save that rewrote the timetable).
 */
export function planSync(
    courses: readonly PlannableCourse[],
    records: readonly CourseSyncRecord[],
    options: PlanOptions = {},
): SyncPlan {
    const ops: SyncOp[] = [];
    const liveIds = new Set(courses.map((c) => c.id));

    for (const course of courses) {
        ops.push(planCourseSync(course, records, options));
    }

    for (const record of records) {
        if (liveIds.has(record.courseId)) continue;
        if (record.eventId) {
            ops.push({
                kind: 'delete',
                courseId: record.courseId,
                eventId: record.eventId,
                reason: 'Course removed from the timetable.',
            });
        }
    }

    return { ops, counts: countOps(ops) };
}

export function countOps(ops: readonly SyncOp[]): SyncPlan['counts'] {
    const counts = { create: 0, update: 0, skip: 0, delete: 0 };
    for (const op of ops) counts[op.kind] += 1;
    return counts;
}

/**
 * What the consent-adjacent preview shows before a long run: no magic, just the
 * counts the planner produced.
 */
export function describePlan(plan: SyncPlan): string {
    const { create, update, skip, delete: remove } = plan.counts;
    const bits: string[] = [];
    if (create) bits.push(`${create} to create`);
    if (update) bits.push(`${update} to update`);
    if (skip) bits.push(`${skip} already correct`);
    if (remove) bits.push(`${remove} to remove`);
    return bits.length ? bits.join(', ') : 'Nothing to do.';
}

/** Row -> plannable shape, used by the IO shell. Kept pure so it is testable. */
export function toPlannable(course: StoredCourse): PlannableCourse {
    return { id: course.id, draft: courseDraftOf(course) };
}

/** Strip identity and provenance: the fields that actually reach Google. */
export function courseDraftOf(course: StoredCourse): CourseDraft {
    return {
        code: course.code,
        name: course.name,
        room: course.room,
        faculty: course.faculty,
        weekdays: normalizeWeekdays(course.weekdays),
        termStart: course.termStart,
        termEnd: course.termEnd,
        start: course.start,
        end: course.end,
        kind: course.kind,
    };
}

/** Defensive read of a Supabase row: an unknown kind or weekday must not crash a sync. */
export function storedCourseFromRow(row: Record<string, unknown>): StoredCourse {
    const kindRaw = typeof row.kind === 'string' ? row.kind : 'lecture';
    const kind = (COURSE_KIND_VALUES as readonly string[]).includes(kindRaw)
        ? (kindRaw as CourseDraft['kind'])
        : 'lecture';

    const sourceRaw = typeof row.source === 'string' ? row.source : 'manual';
    const source = (SOURCE_VALUES as readonly string[]).includes(sourceRaw)
        ? (sourceRaw as CourseSource)
        : 'manual';

    return {
        id: String(row.id ?? ''),
        code: String(row.code ?? ''),
        name: String(row.name ?? ''),
        room: String(row.room ?? ''),
        faculty: String(row.faculty ?? ''),
        weekdays: normalizeWeekdays(row.weekdays ?? []),
        termStart: String(row.term_start ?? ''),
        termEnd: String(row.term_end ?? ''),
        start: String(row.start_time ?? '').slice(0, 5),
        end: String(row.end_time ?? '').slice(0, 5),
        kind,
        source,
    };
}
