/**
 * Shared vocabulary for the timetable module.
 *
 * PURE: nothing here imports IO, so unit tests can import these shapes without
 * reaching `lib/supabase.ts` / `lib/supabase-server.ts` (see `tests/setup.ts`,
 * which has no env stubs).
 */

/** A class session type. Drives the colour token used in the week grid. */
export type CourseKind = 'lecture' | 'lab' | 'tutorial';

/** How a course got into the system. Never implies authority — the user always confirms. */
export type CourseSource = 'gemini' | 'ics' | 'csv' | 'manual' | 'demo';

/** `0 = Sunday … 6 = Saturday`, matching `Date.prototype.getDay()`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Wall-clock time in campus local time (IST), `"HH:MM"` 24-hour. */
export type LocalTime = string;

/** Calendar date, `"YYYY-MM-DD"`. */
export type LocalDate = string;

/**
 * The shape all three capture paths converge on, before it is stored.
 * A course meets weekly on every day in `weekdays`, which is why a
 * Tuesday/Thursday lecture is one row and not two.
 */
export interface CourseDraft {
    code: string;
    name: string;
    room: string;
    faculty: string;
    weekdays: Weekday[];
    /** Inclusive. */
    termStart: LocalDate;
    /** Inclusive. */
    termEnd: LocalDate;
    /** Inclusive `"HH:MM"`. */
    start: LocalTime;
    /** Exclusive `"HH:MM"`. */
    end: LocalTime;
    kind: CourseKind;
}

/** A stored course: the draft, plus its identity and provenance. */
export interface StoredCourse extends CourseDraft {
    id: string;
    source: CourseSource;
}

/** A single dated instance of a weekly class, computed for a term window. */
export interface Occurrence {
    courseId: string;
    courseCode: string;
    courseName: string;
    kind: CourseKind;
    room: string;
    faculty: string;
    weekday: Weekday;
    date: LocalDate;
    /** ISO-8601 with `Z` (UTC) — computed with the fixed IST offset. */
    startUtc: string;
    endUtc: string;
    /** `"HH:MM"` campus-local, for display. */
    startLocal: LocalTime;
    endLocal: LocalTime;
}

/**
 * A sync record as it may be shown. The full event id is withheld: it is long,
 * meaningless to a student, and the closer thing to a handle we have.
 */
export interface CourseSyncRecordView {
    courseId: string;
    hasEvent: boolean;
    /** First 8 characters only, for "is this the one I created" recognition. */
    eventIdPreview: string | null;
    status: SyncStatusValue;
    lastSyncedAt: string | null;
    /** Already a student-readable sentence, never a provider response body. */
    message: string | null;
}

/** What the client is told about one course's place in a sync run. */
export type SyncOutcome = 'created' | 'updated' | 'skipped' | 'failed' | 'deleted';

/** Per-course sync status as stored. */
export type SyncStatusValue = 'pending' | 'synced' | 'error' | 'removed';

/**
 * The stored sync record for one course. `eventId` is what makes a second
 * sync run an update (or a no-op) instead of a duplicate.
 */
export interface CourseSyncRecord {
    courseId: string;
    eventId: string | null;
    calendarId: string | null;
    /** Hash of the course fields last pushed; unchanged means "skip". */
    signature: string | null;
    status: SyncStatusValue;
    lastSyncedAt: string | null;
    error: string | null;
}

/** What the user sees about their Google connection. Never contains a token. */
export interface ConnectionView {
    connected: boolean;
    /** `"primary"` or a calendar id we were told to write to. */
    calendarId: string;
    /** Human label from the calendar list, e.g. "my.name@gmail.com". */
    calendarLabel: string;
    scopes: string[];
    connectedAt: string | null;
    /** Epoch ms of access-token expiry, so the UI can say "will refresh". */
    expiresAt: string | null;
    demo: boolean;
}

/** One step the runner must take. Produced by the pure planner. */
export type SyncOp =
    | { kind: 'create'; courseId: string; course: CourseDraft; reason: string }
    | { kind: 'update'; courseId: string; course: CourseDraft; eventId: string; reason: string }
    | { kind: 'skip'; courseId: string; eventId: string; reason: string }
    | { kind: 'delete'; courseId: string; eventId: string; reason: string };

/** Result of executing one op. This is what reaches the client. */
export interface SyncResult {
    courseId: string;
    outcome: SyncOutcome;
    eventId: string | null;
    message: string;
}

/** Aggregate of a run, safe to hand to a client component. */
export interface SyncRunSummary {
    results: SyncResult[];
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    deleted: number;
    startedAt: string;
    finishedAt: string;
    demo: boolean;
}

/** The payload a capture path hands to the review step before anything is saved. */
export interface CaptureResult {
    source: CourseSource;
    drafts: CourseDraft[];
    /** Non-fatal problems the user should read before confirming. */
    warnings: string[];
}
