import type { ConnectionView, CourseDraft, CourseSyncRecord, StoredCourse, SyncResult, SyncRunSummary } from './types';
import { DEFAULT_TERM_END, DEFAULT_TERM_START } from './term';

/**
 * DEMO GATING — one local module, on purpose.
 *
 * `NEXT_PUBLIC_DEMO_MODE` is not a shared helper on this branch yet (checked:
 * nothing in the repo reads it). Rather than invent a second convention spread
 * across fifteen files, every demo decision in this module goes through here, so
 * re-pointing at the shared helper later is a one-file change.
 *
 * Rules demo mode must obey:
 * - it is always visibly labelled (`demo: true` on every payload it produces);
 * - it never touches the network and never claims to;
 * - a mock sync result is worded as a simulation, so it cannot read as a live sync.
 */

export const DEMO_ENV_VAR = 'NEXT_PUBLIC_DEMO_MODE';

/** Read the flag from any env-shaped object; defaults to off. */
export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
    const raw = (env[DEMO_ENV_VAR] ?? '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

/** The banner text. Every surface that renders demo data shows this. */
export const DEMO_BANNER = 'Demo mode — this timetable is seeded and the calendar sync is simulated. Nothing was sent to Google.';

export const DEMO_SHORT_BANNER = 'Demo data';

/** SRM AP regulation codes, so the seed looks like a real CSE timetable. */
export const DEMO_SEED_COURSES: StoredCourse[] = [
    {
        id: 'demo-21bcs301',
        code: '21BCS301',
        name: 'Design & Analysis of Algorithms',
        room: 'RH-204',
        faculty: 'Dr. A. Lalitha Devi',
        weekdays: [1, 3],
        termStart: DEFAULT_TERM_START,
        termEnd: DEFAULT_TERM_END,
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        source: 'demo',
    },
    {
        id: 'demo-21bcs302',
        code: '21BCS302',
        name: 'Operating Systems',
        room: 'RH-108',
        faculty: 'Dr. K. Bala Murugan',
        weekdays: [2, 4],
        termStart: DEFAULT_TERM_START,
        termEnd: DEFAULT_TERM_END,
        start: '10:00',
        end: '11:00',
        kind: 'lecture',
        source: 'demo',
    },
    {
        id: 'demo-21bcs303',
        code: '21BCS303',
        name: 'Database Management Systems',
        room: 'Lab 3, CS Block',
        faculty: 'Dr. S. Prema',
        weekdays: [5],
        termStart: DEFAULT_TERM_START,
        termEnd: DEFAULT_TERM_END,
        start: '14:00',
        end: '16:00',
        kind: 'lab',
        source: 'demo',
    },
    {
        id: 'demo-21mat301',
        code: '21MAT301',
        name: 'Probability & Statistics',
        room: 'MH-201',
        faculty: 'Dr. R. Sundar',
        weekdays: [1, 2, 3],
        termStart: DEFAULT_TERM_START,
        termEnd: DEFAULT_TERM_END,
        start: '11:00',
        end: '12:00',
        kind: 'lecture',
        source: 'demo',
    },
    {
        id: 'demo-21it8581',
        code: '21IT8581',
        name: 'Technical Communication',
        room: 'RH-301',
        faculty: 'Ms. V. Anitha',
        weekdays: [4],
        termStart: DEFAULT_TERM_START,
        termEnd: DEFAULT_TERM_END,
        start: '15:00',
        end: '16:00',
        kind: 'tutorial',
        source: 'demo',
    },
];

export function demoCourses(): StoredCourse[] {
    return DEMO_SEED_COURSES.map((course) => ({ ...course, weekdays: [...course.weekdays] }));
}

export function demoConnection(): ConnectionView {
    return {
        connected: false,
        calendarId: 'primary',
        calendarLabel: 'demo.student@srmist.edu.in',
        scopes: [],
        connectedAt: null,
        expiresAt: null,
        demo: true,
    };
}

/** Simulated records, so the demo shows what a *second* sync would look like. */
export function demoRecords(courses: readonly StoredCourse[], alreadySynced: boolean): CourseSyncRecord[] {
    return courses.map((course) => ({
        courseId: course.id,
        eventId: alreadySynced ? `demo-event-${course.id}` : null,
        calendarId: alreadySynced ? 'primary' : null,
        signature: null,
        status: alreadySynced ? 'synced' : 'pending',
        lastSyncedAt: alreadySynced ? '2026-01-01T00:00:00.000Z' : null,
        error: null,
    }));
}

const DEMO_SIMULATED_EVENT_PREFIX = 'demo-simulated-';

/**
 * One simulated sync step. The wording is the safety property: it says
 * simulated, and the event id is obviously not a Google id.
 */
export function demoSyncResult(course: CourseDraft & { id: string }, index: number, alreadySynced: boolean): SyncResult {
    const eventId = `${DEMO_SIMULATED_EVENT_PREFIX}${course.id}`;
    return {
        courseId: course.id,
        outcome: alreadySynced ? 'skipped' : index === 4 ? 'failed' : 'created',
        eventId: alreadySynced ? eventId : index === 4 ? null : eventId,
        message: alreadySynced
            ? 'Simulated: would already be on your calendar, so nothing to change.'
            : index === 4
                ? 'Simulated failure — in the live app you would retry just this course, and nothing here was sent to Google.'
                : 'Simulated create — demo mode does not contact Google.',
    };
}

export function demoSyncSummary(results: readonly SyncResult[], startedAt: string): SyncRunSummary {
    const count = (outcome: SyncResult['outcome']) => results.filter((r) => r.outcome === outcome).length;
    return {
        results: [...results],
        created: count('created'),
        updated: count('updated'),
        skipped: count('skipped'),
        failed: count('failed'),
        deleted: count('deleted'),
        startedAt,
        finishedAt: startedAt,
        demo: true,
    };
}

/** Demo mode must never be able to reach a real Google call; this is the guard it hits. */
export class DemoModeError extends Error {
    constructor(action: string) {
        super(`Demo mode: ${action} is simulated and does not contact Google.`);
        this.name = 'DemoModeError';
    }
}

export const DEMO_EVENT_ID_PREFIX = DEMO_SIMULATED_EVENT_PREFIX;

export function isDemoEventId(eventId: string | null): boolean {
    return !!eventId && eventId.startsWith(DEMO_SIMULATED_EVENT_PREFIX);
}
