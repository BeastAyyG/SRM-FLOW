import { describe, expect, it } from 'vitest';

import { contentSignature } from '@/lib/timetable/signature';
import { planCourseSync, planSync, describePlan, toPlannable } from '@/lib/timetable/sync-plan';
import {
    executeSyncOp,
    recordsFromResults,
    runSyncPlan,
    summarizeSyncResults,
    describeSyncSummary,
    shortId,
    SyncOperationError,
    type SyncPort,
} from '@/lib/timetable/sync-runner';
import type { CourseDraft, CourseSyncRecord, StoredCourse, SyncResult } from '@/lib/timetable/types';

/**
 * INVARIANT 1 of 2: syncing twice must not duplicate anything.
 *
 * This is the property the stored event id exists to provide. It is tested
 * against a fake port that behaves like the real one — it persists whatever the
 * runner tells it to — so the second run sees exactly the state the first run
 * left behind. No network, no Google credentials, same conclusion.
 */

function storedCourse(overrides: Partial<StoredCourse> = {}): StoredCourse {
    return {
        id: '11111111-1111-1111-1111-111111111111',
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
        source: 'manual',
        ...overrides,
    };
}

const COURSE_A = storedCourse({ id: 'course-a' });
const COURSE_B = storedCourse({ id: 'course-b', code: '21BCS303', name: 'DBMS Lab', weekdays: [5], kind: 'lab' });

/** The fake world. Records are keyed by course, exactly like the table. */
class FakeCalendar implements SyncPort {
    readonly calls: { op: string; courseId: string; eventId: string | null }[] = [];
    readonly events = new Map<string, CourseDraft>();
    private counter = 0;

    createEventId(courseId: string): string {
        this.counter += 1;
        return `ev-${courseId.slice(-4)}-${this.counter}`;
    }

    async create(courseId: string, course: CourseDraft): Promise<string> {
        const eventId = this.createEventId(courseId);
        this.calls.push({ op: 'create', courseId, eventId });
        this.events.set(eventId, course);
        return eventId;
    }

    async update(courseId: string, eventId: string, course: CourseDraft): Promise<string> {
        this.calls.push({ op: 'update', courseId, eventId });
        this.events.set(eventId, course);
        return eventId;
    }

    async remove(courseId: string, eventId: string): Promise<void> {
        this.calls.push({ op: 'delete', courseId, eventId });
        this.events.delete(eventId);
    }
}

describe('planSync — the decision table', () => {
    it('plans a create for a course never synced', () => {
        const plan = planSync([toPlannable(COURSE_A)], []);
        expect(plan.ops).toHaveLength(1);
        expect(plan.ops[0].kind).toBe('create');
    });

    it('plans nothing at all when the stored record already matches', () => {
        const signature = contentSignature(COURSE_A.id, COURSE_A);
        const record: CourseSyncRecord = {
            courseId: COURSE_A.id,
            eventId: 'ev-existing',
            calendarId: 'primary',
            signature,
            status: 'synced',
            lastSyncedAt: '2026-08-01T00:00:00.000Z',
            error: null,
        };
        const plan = planSync([toPlannable(COURSE_A)], [record]);
        expect(plan.ops[0].kind).toBe('skip');
        expect(plan.counts).toEqual({ create: 0, update: 0, skip: 1, delete: 0 });
    });

    it('plans an update when a class detail changed', () => {
        const record: CourseSyncRecord = {
            courseId: COURSE_A.id,
            eventId: 'ev-existing',
            calendarId: 'primary',
            signature: contentSignature(COURSE_A.id, COURSE_A),
            status: 'synced',
            lastSyncedAt: null,
            error: null,
        };
        const moved = { ...COURSE_A, room: 'LH-101' };
        expect(planCourseSync(toPlannable(moved), [record]).kind).toBe('update');
    });

    it('plans a create when the stored event id is null (a previous attempt failed)', () => {
        const record: CourseSyncRecord = {
            courseId: COURSE_A.id,
            eventId: null,
            calendarId: null,
            signature: null,
            status: 'error',
            lastSyncedAt: null,
            error: 'Google refused.',
        };
        expect(planCourseSync(toPlannable(COURSE_A), [record]).kind).toBe('create');
    });

    it('plans a retry as an update when an event exists but errored', () => {
        const record: CourseSyncRecord = {
            courseId: COURSE_A.id,
            eventId: 'ev-existing',
            calendarId: 'primary',
            signature: contentSignature(COURSE_A.id, COURSE_A),
            status: 'error',
            lastSyncedAt: null,
            error: 'Rate limited.',
        };
        expect(planCourseSync(toPlannable(COURSE_A), [record]).kind).toBe('update');
    });

    it('plans a delete for a record whose course no longer exists', () => {
        const orphan: CourseSyncRecord = {
            courseId: 'gone',
            eventId: 'ev-orphan',
            calendarId: 'primary',
            signature: 'v1-x',
            status: 'synced',
            lastSyncedAt: null,
            error: null,
        };
        const plan = planSync([toPlannable(COURSE_A)], [orphan]);
        expect(plan.ops.map((o) => o.kind).sort()).toEqual(['create', 'delete']);
        expect(describePlan(plan)).toContain('1 to remove');
    });

    it('leaves a record with no event id alone when its course is deleted', () => {
        const neverSynced: CourseSyncRecord = {
            courseId: 'gone',
            eventId: null,
            calendarId: null,
            signature: null,
            status: 'pending',
            lastSyncedAt: null,
            error: null,
        };
        expect(planSync([], [neverSynced]).ops).toEqual([]);
    });

    it('says so plainly when there is nothing to do', () => {
        const signature = contentSignature(COURSE_A.id, COURSE_A);
        const plan = planSync(
            [toPlannable(COURSE_A)],
            [{ courseId: COURSE_A.id, eventId: 'ev', calendarId: 'primary', signature, status: 'synced', lastSyncedAt: null, error: null }],
        );
        expect(describePlan(plan)).toContain('1 already correct');
    });
});

describe('signature — what counts as "changed"', () => {
    it('is stable for the same course', () => {
        expect(contentSignature(COURSE_A.id, COURSE_A)).toBe(contentSignature(COURSE_A.id, COURSE_A));
    });

    it('changes when the room changes', () => {
        expect(contentSignature(COURSE_A.id, { ...COURSE_A, room: 'LH-9' })).not.toBe(contentSignature(COURSE_A.id, COURSE_A));
    });

    it('changes when a weekday is added', () => {
        expect(contentSignature(COURSE_A.id, { ...COURSE_A, weekdays: [2, 4, 6] })).not.toBe(contentSignature(COURSE_A.id, COURSE_A));
    });

    it('changes when the term end changes', () => {
        expect(contentSignature(COURSE_A.id, { ...COURSE_A, termEnd: '2026-12-05' })).not.toBe(contentSignature(COURSE_A.id, COURSE_A));
    });

    it('does not change when only provenance changes', () => {
        const relabelled: CourseDraft = { ...COURSE_A, source: 'demo' } as CourseDraft;
        expect(contentSignature(COURSE_A.id, relabelled)).toBe(contentSignature(COURSE_A.id, COURSE_A));
    });

    it('is a short stable string, not the payload itself', () => {
        const signature = contentSignature(COURSE_A.id, COURSE_A);
        expect(signature).toMatch(/^v1-[0-9a-f]{8}$/);
    });
});

describe('INVARIANT: the sync is idempotent', () => {
    it('a second run of the whole sync creates nothing new', async () => {
        const port = new FakeCalendar();
        const courses = [COURSE_A, COURSE_B];

        const plan1 = planSync(courses.map(toPlannable), []);
        const summary1 = await runSyncPlan(plan1.ops, port);
        const records1 = recordsFromResults(plan1.ops, summary1.results, [], 'primary');

        expect(summary1.created).toBe(2);
        expect(port.calls.filter((c) => c.op === 'create')).toHaveLength(2);
        expect(port.events.size).toBe(2);

        const plan2 = planSync(courses.map(toPlannable), records1);
        const summary2 = await runSyncPlan(plan2.ops, port);

        expect(plan2.counts).toEqual({ create: 0, update: 0, skip: 2, delete: 0 });
        expect(summary2.created).toBe(0);
        expect(summary2.updated).toBe(0);
        expect(summary2.skipped).toBe(2);
        expect(port.calls.filter((c) => c.op === 'create')).toHaveLength(2);
        expect(port.events.size).toBe(2);
    });

    it('repeated runs stay a no-op and the event ids never change', async () => {
        const port = new FakeCalendar();
        const courses = [COURSE_A, COURSE_B];

        const first = await runSyncPlan(planSync(courses.map(toPlannable), []).ops, port);
        let records = recordsFromResults(planSync(courses.map(toPlannable), []).ops, first.results, [], 'primary');
        const ids1 = records.map((r) => r.eventId).sort();
        expect(port.events.size).toBe(2);

        for (let run = 0; run < 3; run += 1) {
            const plan = planSync(courses.map(toPlannable), records);
            const summary = await runSyncPlan(plan.ops, port);
            records = recordsFromResults(plan.ops, summary.results, records, 'primary');
            expect(summary.created).toBe(0);
            expect(summary.updated).toBe(0);
            expect(summary.deleted).toBe(0);
        }

        expect(records.map((r) => r.eventId).sort()).toEqual(ids1);
        expect(port.events.size).toBe(2);
    });

    it('the same course synced twice through the planner produces one event id', async () => {
        const port = new FakeCalendar();
        const plan = planSync([toPlannable(COURSE_A)], []);
        const first = await runSyncPlan(plan.ops, port);
        const records = recordsFromResults(plan.ops, first.results, [], 'primary');

        const second = await runSyncPlan(planSync([toPlannable(COURSE_A)], records).ops, port);
        expect(second.results[0].outcome).toBe('skipped');
        expect(second.results[0].eventId).toBe(records[0].eventId);
    });

    it('an edit produces exactly one update and reuses the event id', async () => {
        const port = new FakeCalendar();
        const plan = planSync([toPlannable(COURSE_A)], []);
        const created = await runSyncPlan(plan.ops, port);
        const records = recordsFromResults(plan.ops, created.results, [], 'primary');
        const eventId = records[0].eventId as string;

        const edited = { ...COURSE_A, room: 'LH-101' };
        const nextPlan = planSync([toPlannable(edited)], records);
        expect(nextPlan.counts.update).toBe(1);

        const updated = await runSyncPlan(nextPlan.ops, port);
        expect(port.events.size).toBe(1);
        expect(port.events.get(eventId)).toBeDefined();
        expect(updated.results[0].outcome).toBe('updated');
        expect(updated.results[0].eventId).toBe(eventId);
    });

    it('deleting a course removes its event and leaves no orphan', async () => {
        const port = new FakeCalendar();
        const initial = await runSyncPlan(planSync([toPlannable(COURSE_A), toPlannable(COURSE_B)], []).ops, port);
        const records = recordsFromResults(
            planSync([toPlannable(COURSE_A), toPlannable(COURSE_B)], []).ops,
            initial.results,
            [],
            'primary',
        );
        expect(port.events.size).toBe(2);

        const cleanup = planSync([toPlannable(COURSE_A)], records);
        const removed = await runSyncPlan(cleanup.ops, port);
        expect(removed.deleted).toBe(1);
        expect(port.events.size).toBe(1);

        const after = recordsFromResults(cleanup.ops, removed.results, records, 'primary');
        const bRecord = after.find((r) => r.courseId === COURSE_B.id);
        expect(bRecord?.eventId).toBeNull();
        expect(bRecord?.status).toBe('removed');
    });

    it('a failure on one course does not stop the others and keeps the record retryable', async () => {
        const port = new FakeCalendar();
        const failing: SyncPort = {
            create: async (courseId) => {
                if (courseId === COURSE_A.id) throw new SyncOperationError('Google refused.', courseId);
                return port.create(courseId, COURSE_A);
            },
            update: (courseId, eventId, course) => port.update(courseId, eventId, course),
            remove: (courseId, eventId) => port.remove(courseId, eventId),
        };

        const plan = planSync([toPlannable(COURSE_A), toPlannable(COURSE_B)], []);
        const summary = await runSyncPlan(plan.ops, failing);

        expect(summary.failed).toBe(1);
        expect(summary.created).toBe(1);
        expect(summary.results[0].message).toBe('Google refused.');

        const records = recordsFromResults(plan.ops, summary.results, [], 'primary');
        expect(records[0].status).toBe('error');
        expect(records[0].eventId).toBeNull();
        // The failed course is planned as a create again, so retrying works.
        expect(planCourseSync(toPlannable(COURSE_A), records).kind).toBe('create');
        // ...and the succeeded one is never re-created.
        expect(planCourseSync(toPlannable(COURSE_B), records).kind).toBe('skip');
    });
});

describe('summary bookkeeping', () => {
    it('a skip op touches the provider not at all', async () => {
        const port = new FakeCalendar();
        const signature = contentSignature(COURSE_A.id, COURSE_A);
        const records: CourseSyncRecord[] = [
            { courseId: COURSE_A.id, eventId: 'ev-existing', calendarId: 'primary', signature, status: 'synced', lastSyncedAt: null, error: null },
        ];
        const op = planCourseSync(toPlannable(COURSE_A), records);
        expect(op.kind).toBe('skip');

        const result: SyncResult = await executeSyncOp(op, port);
        expect(result.outcome).toBe('skipped');
        expect(result.eventId).toBe('ev-existing');
        expect(port.calls).toEqual([]);
    });

    it('counts each outcome once', () => {
        const summary = summarizeSyncResults(
            [
                { courseId: 'a', outcome: 'created', eventId: 'e1', message: '' },
                { courseId: 'b', outcome: 'skipped', eventId: 'e2', message: '' },
                { courseId: 'c', outcome: 'failed', eventId: null, message: 'nope' },
            ],
            { startedAt: '2026-08-01T00:00:00.000Z', finishedAt: '2026-08-01T00:00:05.000Z' },
        );
        expect(summary.created).toBe(1);
        expect(summary.skipped).toBe(1);
        expect(summary.failed).toBe(1);
        expect(summary.updated).toBe(0);
        expect(describeSyncSummary(summary)).toBe('1 created, 1 unchanged, 1 failed.');
    });

    it('says "nothing needed changing" for an empty run', () => {
        expect(describeSyncSummary(summarizeSyncResults([], { startedAt: 'x' }))).toBe('Nothing needed changing.');
    });

    it('shortens long event ids without inventing text', () => {
        expect(shortId('short')).toBe('short');
        expect(shortId('0123456789abcdefghij')).toBe('0123456789…');
    });
});
