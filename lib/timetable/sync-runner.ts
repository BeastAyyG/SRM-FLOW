import { contentSignature } from './signature';
import { nowIso } from './time';
import type { CourseDraft, CourseSyncRecord, SyncOp, SyncResult, SyncRunSummary, SyncStatusValue } from './types';

/**
 * PURE sync execution against an injected port.
 *
 * The IO shell supplies a port that talks to Google and Supabase; tests supply a
 * fake. Because the port is the only outside world the runner can see, the two
 * invariants the brief cares about — idempotency, and no credential ever reaching
 * a caller — are provable here without any network.
 */

/**
 * The outside world, as far as the runner is concerned. Implementations persist
 * the record they were given; the runner never sees a token or a raw response.
 */
export interface SyncPort {
    create(courseId: string, course: CourseDraft): Promise<string>;
    update(courseId: string, eventId: string, course: CourseDraft): Promise<string>;
    remove(courseId: string, eventId: string): Promise<void>;
}

/** Error carrying a message safe to show; nothing from Google is passed through raw. */
export class SyncOperationError extends Error {
    readonly recoverable: boolean;
    readonly courseId: string;

    constructor(message: string, courseId: string, recoverable = true) {
        super(message);
        this.name = 'SyncOperationError';
        this.courseId = courseId;
        this.recoverable = recoverable;
    }
}

export interface RunOptions {
    /** Called before each op so a UI can show which course is in flight. */
    onProgress?: (courseId: string, op: SyncOp) => void;
    /** Called after each op with its result. */
    onResult?: (result: SyncResult) => void;
    demo?: boolean;
    startedAt?: string;
}

function messageFor(op: SyncOp, eventId: string): string {
    switch (op.kind) {
        case 'create':
            return `Created on your calendar (${shortId(eventId)}).`;
        case 'update':
            return `Updated the existing event (${shortId(eventId)}).`;
        case 'skip':
            return 'Already on your calendar — nothing to change.';
        case 'delete':
            return 'Removed from your calendar.';
    }
}

/** Event ids are long; show enough to recognise, never a token. */
export function shortId(id: string): string {
    return id.length <= 10 ? id : `${id.slice(0, 10)}…`;
}

/**
 * Map a thrown error to a student-readable, recoverable message.
 * Deliberately does not echo the provider response body — that is where tokens
 * and internal URLs live.
 */
export function describeSyncError(error: unknown, courseId: string): SyncResult {
    const status = typeof error === 'object' && error !== null && 'status' in error
        ? Number((error as { status: unknown }).status)
        : undefined;

    let message = 'Could not finish this one. You can retry it without affecting the others.';
    if (status === 401 || status === 403) {
        message = 'Google refused this request — the connection may have been revoked. Reconnect, then retry.';
    } else if (status === 404) {
        message = 'The event is no longer in that calendar. Re-syncing will create a fresh one.';
    } else if (status === 409 || status === 412) {
        message = 'The calendar changed underneath us. Retry this course.';
    } else if (status === 429) {
        message = 'Google is rate-limiting us. Wait a minute and retry this course.';
    } else if (typeof error === 'object' && error !== null && 'name' in error && (error as { name?: string }).name === 'TypeError') {
        message = 'No network to Google. Your timetable is still saved here — use the .ics download meanwhile.';
    }

    return { courseId, outcome: 'failed', eventId: null, message };
}

/** Execute one planned op. Never throws: failures come back as `outcome: 'failed'`. */
export async function executeSyncOp(op: SyncOp, port: SyncPort): Promise<SyncResult> {
    try {
        switch (op.kind) {
            case 'skip':
                return { courseId: op.courseId, outcome: 'skipped', eventId: op.eventId, message: messageFor(op, op.eventId) };
            case 'create': {
                const eventId = await port.create(op.courseId, op.course);
                return { courseId: op.courseId, outcome: 'created', eventId, message: messageFor(op, eventId) };
            }
            case 'update': {
                const eventId = await port.update(op.courseId, op.eventId, op.course);
                return { courseId: op.courseId, outcome: 'updated', eventId, message: messageFor(op, eventId) };
            }
            case 'delete': {
                await port.remove(op.courseId, op.eventId);
                return { courseId: op.courseId, outcome: 'deleted', eventId: null, message: messageFor(op, op.eventId) };
            }
        }
    } catch (error) {
        if (error instanceof SyncOperationError) {
            return { courseId: op.courseId, outcome: 'failed', eventId: null, message: error.message };
        }
        return describeSyncError(error, op.courseId);
    }
}

/** Run a whole plan, reporting per-op. Sequential on purpose: Google throttles parallel writes. */
export async function runSyncPlan(
    ops: readonly SyncOp[],
    port: SyncPort,
    options: RunOptions = {},
): Promise<SyncRunSummary> {
    const results: SyncResult[] = [];
    const startedAt = options.startedAt ?? nowIso();

    for (const op of ops) {
        options.onProgress?.(op.courseId, op);
        const result = await executeSyncOp(op, port);
        results.push(result);
        options.onResult?.(result);
    }

    return summarizeSyncResults(results, {
        startedAt,
        finishedAt: nowIso(),
        demo: options.demo === true,
    });
}

/**
 * Turn results into the new stored records.
 * Exported and pure so the IO shell stays a thin translation layer.
 */
export function recordsFromResults(
    ops: readonly SyncOp[],
    results: readonly SyncResult[],
    previous: readonly CourseSyncRecord[],
    calendarId: string | null,
): CourseSyncRecord[] {
    const byCourse = new Map(previous.map((r) => [r.courseId, r]));
    const out: CourseSyncRecord[] = [];

    for (const result of results) {
        const op = ops.find((o) => o.courseId === result.courseId);
        const before = byCourse.get(result.courseId);
        // Only create/update carry a course body; skip keeps the stored signature.
        let signature = before?.signature ?? '';
        if (op && (op.kind === 'create' || op.kind === 'update')) {
            signature = contentSignature(op.courseId, op.course);
        }

        const status: SyncStatusValue =
            result.outcome === 'failed' ? 'error' : result.outcome === 'deleted' ? 'removed' : 'synced';

        out.push({
            courseId: result.courseId,
            eventId: result.outcome === 'deleted' ? null : result.eventId,
            calendarId,
            signature: result.outcome === 'failed' ? (before?.signature ?? null) : signature,
            status,
            lastSyncedAt: result.outcome === 'failed' ? (before?.lastSyncedAt ?? null) : nowIso(),
            error: result.outcome === 'failed' ? result.message : null,
        });
    }
    return out;
}

export function summarizeSyncResults(
    results: readonly SyncResult[],
    meta: { startedAt: string; finishedAt?: string; demo?: boolean } = { startedAt: '' },
): SyncRunSummary {
    const count = (outcome: SyncResult['outcome']) => results.filter((r) => r.outcome === outcome).length;
    return {
        results: [...results],
        created: count('created'),
        updated: count('updated'),
        skipped: count('skipped'),
        failed: count('failed'),
        deleted: count('deleted'),
        startedAt: meta.startedAt || nowIso(),
        finishedAt: meta.finishedAt ?? nowIso(),
        demo: meta.demo === true,
    };
}

/** One-line human summary for the status tier of feedback. */
export function describeSyncSummary(summary: SyncRunSummary): string {
    const bits: string[] = [];
    if (summary.created) bits.push(`${summary.created} created`);
    if (summary.updated) bits.push(`${summary.updated} updated`);
    if (summary.deleted) bits.push(`${summary.deleted} removed`);
    if (summary.skipped) bits.push(`${summary.skipped} unchanged`);
    if (summary.failed) bits.push(`${summary.failed} failed`);
    if (bits.length === 0) return 'Nothing needed changing.';
    return `${bits.join(', ')}.`;
}

/** Anything the client may render must pass this; asserted in the invariants test. */
export function summaryIsClientSafe(summary: SyncRunSummary): boolean {
    const text = JSON.stringify(summary);
    return !/access[_-]?token|refresh[_-]?token|id[_-]?token|bearer|ya29\./i.test(text);
}
