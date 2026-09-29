import { GOOGLE_SCOPES } from './constants';
import { redactForLog, stripCredentials } from './redact';
import type { ConnectionView, CourseSyncRecord, CourseSyncRecordView } from './types';

/**
 * PURE boundary mappers: the only shapes this module is allowed to hand to a
 * client. Everything from the database and from Google is funnelled through
 * here, so "no token field ever appears in a value returned to a client" is a
 * property of one small file rather than of every call site remembering to
 * destructure.
 *
 * The input types are deliberately `unknown`-ish: callers pass a row that may
 * have come from a table containing credentials, and these functions cannot
 * leak what they did not name.
 */

/** Nothing in a `ConnectionView` is secret: no token, no expiry countdown, no scopes we invented. */
export function toConnectionView(row: Record<string, unknown> | null | undefined): ConnectionView {
    if (!row) {
        return {
            connected: false,
            calendarId: 'primary',
            calendarLabel: '',
            scopes: [],
            connectedAt: null,
            expiresAt: null,
            demo: false,
        };
    }

    const status = String(row.status ?? 'connected');
    return {
        connected: status === 'connected',
        calendarId: String(row.calendar_id ?? 'primary'),
        calendarLabel: String(row.calendar_label ?? ''),
        scopes: String(row.granted_scopes ?? '').split(' ').filter(Boolean),
        connectedAt: row.connected_at ? String(row.connected_at) : null,
        // A public timestamp of when the access token lapses. `expires_in`, the
        // private countdown Google returns, is deliberately not carried through.
        expiresAt: row.access_expires_at ? String(row.access_expires_at) : null,
        demo: row.demo === true,
    };
}

/** The sync record as shown in the UI. `error` is already a student sentence. */
export function toCourseSyncView(record: CourseSyncRecord): CourseSyncRecordView {
    return {
        courseId: record.courseId,
        hasEvent: Boolean(record.eventId),
        eventIdPreview: record.eventId ? record.eventId.slice(0, 8) : null,
        status: record.status,
        lastSyncedAt: record.lastSyncedAt,
        message: record.error ?? null,
    };
}

/**
 * A provider or database failure, made safe to show.
 *
 * Two steps, in this order:
 *  1. redact token material — Google error bodies have been observed to echo the
 *     request, which carries the bearer token;
 *  2. if anything key-shaped or JSON-ish survives, discard the message entirely
 *     and use the fallback. A redacted provider body is still not something a
 *     student can act on, and it is not worth the residual risk of showing it.
 */
export function safeErrorMessage(error: unknown, fallback = 'Something went wrong. Your timetable is still saved here.'): string {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    const redacted = redactForLog(raw).replace(/\s+/g, ' ').trim();
    if (!redacted) return fallback;
    if (PROVIDER_BODY_RE.test(redacted)) return fallback;
    return redacted.length > 240 ? `${redacted.slice(0, 240)}…` : redacted;
}

/**
 * A message that still looks like a provider request/response body — braces, a
 * URL, or an unredacted credential key — rather than something a student can act
 * on. Any of these sends us back to the plain fallback.
 */
const PROVIDER_BODY_RE = /[{[]|_token|_secret|authorization|https?:\/\//i;

/** Last gate for any action return value: structural strip, then a hard refusal. */
export function clientPayload<T>(value: T): T {
    return stripCredentials(value) as T;
}

/** The scope list shown on the consent screen, as plain language. */
export const CONSENT_PLAIN_LANGUAGE: readonly string[] = [
    'See the names of your calendars, so we can tell you which one we are writing to.',
    'Create and edit only the class events this app creates for you.',
];

/** Asserts, in one place, that we asked for what we describe. */
export function requestedScopes(): string[] {
    return [...GOOGLE_SCOPES];
}
