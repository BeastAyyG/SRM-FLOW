import type { SupabaseClient } from '@supabase/supabase-js';

import { planCourseSync, planSync, toPlannable, type SyncPlan } from '../sync-plan';
import { runSyncPlan, type SyncPort } from '../sync-runner';
import { contentSignature } from '../signature';
import type { CourseDraft, CourseSyncRecord, StoredCourse, SyncResult, SyncRunSummary } from '../types';
import { isDemoEventId } from '../demo';
import {
    clearCourseSyncRecord,
    getCourseForOwner,
    getConnection,
    listCourses,
    listSyncRecordsForOwner,
    upsertConnection,
    upsertSyncRecord,
} from './repository';
import { getAccessToken, revokeAndForget } from './google-oauth';
import { createEvent, deleteEvent, readPrimaryCalendar, updateEvent } from './google-calendar';

/**
 * IO SHELL — wires the pure planner and runner to Supabase and Google.
 *
 * Everything hard about idempotency lives in `sync-plan.ts` / `sync-runner.ts`;
 * this file only translates between them and the outside world.
 */

export interface SyncContext {
    supabase: SupabaseClient;
    userId: string;
    /** Which calendar to write to. Defaults to the connected one, else primary. */
    calendarId?: string;
}

/** The port the runner drives: each method does one provider call, then persists. */
function buildPort(ctx: SyncContext, calendarId: string): SyncPort {
    return {
        create: async (courseId, course) => {
            guardDemoEvent(ctx, courseId);
            const eventId = await createEvent(ctx.supabase, ctx.userId, calendarId, { id: courseId, draft: course });
            await persist(ctx, courseId, course, eventId, calendarId);
            return eventId;
        },
        update: async (courseId, eventId, course) => {
            guardDemoEvent(ctx, courseId);
            const returned = await updateEvent(ctx.supabase, ctx.userId, calendarId, eventId, { id: courseId, draft: course });
            await persist(ctx, courseId, course, returned, calendarId);
            return returned;
        },
        remove: async (courseId, eventId) => {
            guardDemoEvent(ctx, courseId);
            await deleteEvent(ctx.supabase, ctx.userId, calendarId, eventId);
            await clearCourseSyncRecord(ctx.supabase, courseId);
        },
    };
}

/**
 * A simulated event id must never be sent to Google. If one ever reached this
 * point, it means demo state leaked into a live path — so it stops here loudly.
 */
function guardDemoEvent(ctx: SyncContext, courseId: string): void {
    void courseId;
    if (ctx.userId === DEMO_USER_SENTINEL) throw new Error('Demo mode cannot sync to Google.');
}

/** The demo user id. Real auth UUIDs can never equal it. */
export const DEMO_USER_SENTINEL = 'demo-mode-no-network';

async function persist(
    ctx: SyncContext,
    courseId: string,
    course: CourseDraft,
    eventId: string,
    calendarId: string,
): Promise<void> {
    const record: CourseSyncRecord = {
        courseId,
        eventId,
        calendarId,
        signature: contentSignature(courseId, course),
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        error: null,
    };
    await upsertSyncRecord(ctx.supabase, ctx.userId, record);
}

/** The calendar we write to: the caller's choice, else the connected one, else primary. */
async function resolveCalendarId(ctx: SyncContext, records: readonly CourseSyncRecord[]): Promise<string> {
    if (ctx.calendarId) return ctx.calendarId;
    const fromRecords = records.find((r) => r.calendarId)?.calendarId;
    if (fromRecords && fromRecords !== PRIMARY_DEFAULT) return fromRecords;
    const connection = await getConnection(ctx.supabase, ctx.userId);
    return connection.calendarId || PRIMARY_DEFAULT;
}

/** The current plan for this student, without touching the network. */
export async function buildPlan(ctx: SyncContext): Promise<{ plan: SyncPlan; courses: StoredCourse[]; calendarId: string }> {
    const [courses, records] = await Promise.all([
        listCourses(ctx.supabase, ctx.userId),
        listSyncRecordsForOwner(ctx.supabase, ctx.userId),
    ]);
    const calendarId = await resolveCalendarId(ctx, records);
    return { plan: planSync(courses.map(toPlannable), records), courses, calendarId };
}

const PRIMARY_DEFAULT = 'primary';

/** Full sync. Returns per-course results; a failure never aborts the batch. */
export async function syncAll(ctx: SyncContext): Promise<SyncRunSummary> {
    const { plan, calendarId } = await buildPlan(ctx);
    const port = buildPort(ctx, calendarId);
    return runSyncPlan(plan.ops, port);
}

/**
 * Sync one course. This is what the UI calls in a loop, so a long run shows real
 * per-course progress and a failure can be retried on its own.
 */
export async function syncOne(ctx: SyncContext, courseId: string): Promise<SyncResult> {
    const course = await getCourseForOwner(ctx.supabase, ctx.userId, courseId);
    if (!course) return { courseId, outcome: 'failed', eventId: null, message: 'That course is no longer in your timetable.' };

    const records = await listSyncRecordsForOwner(ctx.supabase, ctx.userId);
    const op = planCourseSync(toPlannable(course), records);
    const calendarId = await resolveCalendarId(ctx, records);
    const eventId = op.kind === 'update' || op.kind === 'delete' || op.kind === 'skip' ? op.eventId : null;

    if (isDemoEventId(eventId)) {
        return { courseId, outcome: 'failed', eventId: null, message: 'That entry is simulated demo data and cannot be synced.' };
    }

    const port = buildPort(ctx, calendarId);
    const [result] = (await runSyncPlan([op], port)).results;
    return result ?? { courseId, outcome: 'skipped', eventId: null, message: 'Nothing to do.' };
}

/**
 * Delete a course, removing its event first.
 * Order matters: the sync row cascades away with the course, so once the course
 * is gone we no longer know what to un-publish.
 */
export async function deleteCourseWithCleanup(
    ctx: SyncContext,
    courseId: string,
    removeCourse: () => Promise<boolean>,
): Promise<{ removedEvent: boolean; error: string | null }> {
    const records = await listSyncRecordsForOwner(ctx.supabase, ctx.userId);
    const record = records.find((r) => r.courseId === courseId);

    if (record?.eventId && !isDemoEventId(record.eventId)) {
        try {
            await deleteEvent(ctx.supabase, ctx.userId, record.calendarId ?? PRIMARY_DEFAULT, record.eventId);
            return { removedEvent: true, error: null };
        } catch (error) {
            // The class is still deleted locally; the orphan is reported so the
            // student can remove it by hand rather than being told it is clean.
            const message = error instanceof Error ? error.message : 'unknown';
            const removed = await removeCourse();
            return { removedEvent: false, error: removed ? `The class was removed from SRM FLOW, but its calendar event was not: ${message}` : message };
        }
    }

    await removeCourse();
    return { removedEvent: record?.eventId === null, error: null };
}

/**
 * Disconnect. Deletes every event we created, then revokes and forgets the
 * tokens. One obvious action, per the consent requirements.
 *
 * A provider failure on one event does not abort the rest, and the tokens are
 * dropped regardless: leaving a student connected-but-half-cleaned is worse.
 */
export async function disconnect(
    ctx: SyncContext,
): Promise<{ removed: number; failed: { eventId: string; message: string }[]; revoked: boolean }> {
    const records = await listSyncRecordsForOwner(ctx.supabase, ctx.userId);
    const owned = records.filter((r) => r.eventId && !isDemoEventId(r.eventId));
    const failed: { eventId: string; message: string }[] = [];
    let removed = 0;

    // Delete the events while the token still exists.
    for (const record of owned) {
        try {
            await deleteEvent(ctx.supabase, ctx.userId, record.calendarId ?? PRIMARY_DEFAULT, record.eventId as string);
            removed += 1;
        } catch (error) {
            failed.push({ eventId: record.eventId as string, message: error instanceof Error ? error.message : 'unknown' });
        }
    }

    const result = await revokeAndForget(ctx.supabase, ctx.userId);
    return { removed, failed, revoked: result.ok };
}

/**
 * Ask Google which calendar we are about to write to, and record it. Called on
 * the callback and again on the sync screen, so the consent wording stays true
 * even if the student changes their default calendar elsewhere.
 */
export async function confirmTargetCalendar(ctx: SyncContext): Promise<{ id: string; label: string; timeZone: string } | null> {
    const token = await getAccessToken(ctx.supabase, ctx.userId);
    if (!token) return null;
    const info = await readPrimaryCalendar(ctx.supabase, ctx.userId);
    await upsertConnection(ctx.supabase, ctx.userId, {
        calendarId: info.id,
        calendarLabel: info.label,
        grantedScopes: '',
    });
    return info;
}
