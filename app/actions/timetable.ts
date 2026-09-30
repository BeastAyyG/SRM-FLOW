"use server";

import { revalidatePath } from 'next/cache';

import { clientPayload, safeErrorMessage, toCourseSyncView } from '@/lib/timetable/client-view';
import {
    DEMO_BANNER,
    demoConnection,
    demoCourses,
    demoRecords,
    demoSyncResult,
    demoSyncSummary,
    isDemoMode,
} from '@/lib/timetable/demo';
import { findConflicts, describeConflict, type Conflict } from '@/lib/timetable/conflicts';
import { buildIcs } from '@/lib/timetable/ics';
import { parseIcsFile } from '@/lib/timetable/ics-parse';
import { parseTimetableCsv } from '@/lib/timetable/csv';
import { defaultTermWindow } from '@/lib/timetable/term';
import { weekdaysInCourses } from '@/lib/timetable/week-view';
import { validateDrafts, validateField, type FieldIssue } from '@/lib/timetable/validate';
import type { ConnectionView, CourseDraft, CourseSource, CourseSyncRecordView, StoredCourse, SyncRunSummary } from '@/lib/timetable/types';
import { describePlan, planSync, toPlannable } from '@/lib/timetable/sync-plan';
import { MAX_COURSES_PER_STUDENT } from '@/lib/timetable/constants';

/**
 * Server actions for the timetable module.
 *
 * Server actions bypass middleware (Next dispatches by action id, not path), so
 * every action below calls `requireSession()` itself. Nothing here trusts an id
 * it was handed: writes are filtered by the session's own user id, and reads go
 * through owner-scoped queries.
 *
 * Every return value passes through `clientPayload`, and the credential
 * invariant test scans this file.
 */

/** The uniform envelope. `error` is always a sentence a student can act on. */
export interface TimetableActionResult<T> {
    ok: boolean;
    data: T | null;
    error: string | null;
    /** Secondary guidance shown under an error, e.g. "use the grid editor". */
    hint: string | null;
    demo: boolean;
}

function ok<T>(data: T, demo = false): TimetableActionResult<T> {
    return clientPayload({ ok: true, data, error: null, hint: null, demo });
}

function err<T>(error: string, hint: string | null = null, demo = false): TimetableActionResult<T> {
    return clientPayload({ ok: false, data: null, error, hint, demo });
}

/**
 * One place that turns a thrown error into a result. The session error is
 * reported as "sign in", everything else is redacted by `safeErrorMessage`.
 */
async function guard<T>(run: () => Promise<TimetableActionResult<T>>): Promise<TimetableActionResult<T>> {
    try {
        return await run();
    } catch (error) {
        const { SessionUnavailableError } = await import('@/lib/timetable/server/session');
        if (error instanceof SessionUnavailableError) {
            return err<T>(
                error.code === 'no_env' ? 'This deployment is not connected to a database.' : 'Sign in to use your timetable.',
                error.code === 'no_env' ? 'The week view and .ics still work in demo mode.' : null,
            );
        }
        const { ExtractionUnavailableError, describeExtractionFailure } = await import('@/lib/timetable/server/extract');
        if (error instanceof ExtractionUnavailableError) {
            const described = describeExtractionFailure(error);
            return err(described.message, described.hint);
        }
        const described = describeExtractionFailure(error);
        return err(described.message, described.hint);
    }
}

/** Inline field validation for the grid editor, driven on change rather than on submit. */
export async function validateCourseFieldAction(
    field: keyof CourseDraft | 'weekdays',
    draft: Partial<CourseDraft>,
): Promise<FieldIssue | null> {
    const message = validateField(field, draft);
    return message ? { field, message } : null;
}

/**
 * Conflicts are returned twice on purpose: the sentences the banner reads out, and
 * the ids/rows the grid highlights. Deriving the second from the first by matching
 * names would be guesswork, and the pair is already in the `Conflict` object.
 */
function conflictView(subjects: readonly Conflict[]): { texts: string[]; ids: string[] } {
    const ids = new Set<string>();
    for (const conflict of subjects) {
        ids.add(conflict.a);
        ids.add(conflict.b);
    }
    return { texts: subjects.map(describeConflict), ids: [...ids] };
}

function previewConflictRows(subjects: readonly Conflict[], prefix: string): number[] {
    const rows = new Set<number>();
    for (const conflict of subjects) {
        for (const id of [conflict.a, conflict.b]) {
            if (!id.startsWith(prefix)) continue;
            const index = Number(id.slice(prefix.length));
            if (!Number.isNaN(index)) rows.add(index);
        }
    }
    return [...rows].sort((a, b) => a - b);
}

export interface TimetableSnapshot {
    courses: StoredCourse[];
    records: CourseSyncRecordView[];
    connection: ConnectionView;
    termStart: string;
    termEnd: string;
    /** What the next sync would do, computed locally, shown before it is run. */
    planSummary: string;
    conflicts: string[];
    /** The courses behind those sentences, so the grid can mark them. */
    conflictIds: string[];
    demo: boolean;
    banner: string | null;
}

/** Everything the Timetable screen needs, in one read. */
export async function getTimetableAction(): Promise<TimetableActionResult<TimetableSnapshot>> {
    return guard(async () => {
        if (isDemoMode()) {
            const courses = demoCourses();
            const records = demoRecords(courses, false);
            const demoConflicts = conflictView(findConflicts(courses.map((c) => ({ id: c.id, draft: c }))));
            return ok<TimetableSnapshot>({
                courses,
                records: records.map(toCourseSyncView),
                connection: demoConnection(),
                termStart: courses[0].termStart,
                termEnd: courses[0].termEnd,
                planSummary: describePlan(planSync(courses.map(toPlannable), records)),
                conflicts: demoConflicts.texts,
                conflictIds: demoConflicts.ids,
                demo: true,
                banner: DEMO_BANNER,
            }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { listCourses, listSyncRecordsForOwner, getConnection, getSettings } = await import('@/lib/timetable/server/repository');

        const [courses, records, connection, settings] = await Promise.all([
            listCourses(supabase, userId),
            listSyncRecordsForOwner(supabase, userId),
            getConnection(supabase, userId),
            getSettings(supabase, userId),
        ]);

        const fallback = defaultTermWindow();
        const conflicts = conflictView(findConflicts(courses.map((c) => ({ id: c.id, draft: c }))));
        return ok<TimetableSnapshot>({
            courses,
            records: records.map(toCourseSyncView),
            connection,
            termStart: settings.termStart ?? fallback.termStart,
            termEnd: settings.termEnd ?? fallback.termEnd,
            planSummary: describePlan(planSync(courses.map(toPlannable), records)),
            conflicts: conflicts.texts,
            conflictIds: conflicts.ids,
            demo: false,
            banner: null,
        });
    });
}

export interface CapturePreview {
    source: CourseSource;
    drafts: CourseDraft[];
    warnings: string[];
    conflicts: string[];
    /** Which rows of `drafts` the conflicts are about, so the editor can mark them. */
    conflictRows: number[];
    /** Never empty: the review step is mandatory for every capture path. */
    notice: string;
}

const CAPATION_NOTICE = 'Check every row before saving. An extraction is a guess, not an answer.';

/** Preview rows have no id yet, so conflicts address them through this stable prefix. */
const PREVIEW_ID_PREFIX = 'preview-row-';

/** Shared by all three capture paths: parse, validate, preview. Nothing is saved here. */
function previewOf(source: CourseSource, drafts: readonly CourseDraft[], warnings: readonly string[]): CapturePreview {
    const validation = validateDrafts(drafts);
    const rows = validation.drafts.length > 0 ? validation.drafts : drafts.map((d) => d);
    const found = validation.drafts.length > 0
        ? findConflicts(rows.map((draft, index) => ({ id: `${PREVIEW_ID_PREFIX}${index}`, draft })))
        : findConflicts(drafts.map((draft, index) => ({ id: `${PREVIEW_ID_PREFIX}${index}`, draft })));
    const conflicts = conflictView(found);
    return {
        source,
        drafts: rows,
        warnings: [...warnings, ...validation.warnings],
        conflicts: conflicts.texts,
        conflictRows: previewConflictRows(found, PREVIEW_ID_PREFIX),
        notice: CAPATION_NOTICE,
    };
}

/** Path 1a: Gemini from pasted text. */
export async function extractFromTextAction(
    pasted: string,
    term?: { termStart: string; termEnd: string },
): Promise<TimetableActionResult<CapturePreview>> {
    return guard(async () => {
        if (isDemoMode()) {
            return ok(previewOf('gemini', demoCourses(), ['Demo mode: this is the seeded timetable, not a reading of your text.']), true);
        }
        const { extractFromText } = await import('@/lib/timetable/server/extract');
        const result = await extractFromText(pasted, term ?? defaultTermWindow());
        return ok(previewOf('gemini', result.courses, result.warnings));
    });
}

/** Path 1b: Gemini from a photo of the grid. */
export async function extractFromImageAction(formData: FormData): Promise<TimetableActionResult<CapturePreview>> {
    return guard(async () => {
        if (isDemoMode()) {
            return ok(previewOf('gemini', demoCourses(), ['Demo mode: the photo was not sent anywhere. This is the seeded timetable.']), true);
        }
        const file = formData.get('image');
        if (!(file instanceof File) || file.size === 0) {
            return err<CapturePreview>('No photo was attached.', 'Take a clearer photo, or paste the timetable as text.');
        }
        const termField = formData.get('term');
        const term = typeof termField === 'string' ? safeParseTerm(termField) : defaultTermWindow();

        const { extractFromImage } = await import('@/lib/timetable/server/extract');
        const result = await extractFromImage(file, term);
        return ok(previewOf('gemini', result.courses, result.warnings));
    });
}

function safeParseTerm(raw: string): { termStart: string; termEnd: string } {
    try {
        const parsed = JSON.parse(raw) as { termStart?: unknown; termEnd?: unknown };
        if (typeof parsed.termStart === 'string' && typeof parsed.termEnd === 'string') {
            return { termStart: parsed.termStart, termEnd: parsed.termEnd };
        }
    } catch {
        // A malformed term field is not worth failing the capture over.
    }
    return defaultTermWindow();
}

/** Path 2: an .ics or CSV file the student already has. */
export async function importFileAction(fileContent: string, fileName: string): Promise<TimetableActionResult<CapturePreview>> {
    return guard(async () => {
        if (isDemoMode()) {
            return ok(previewOf('ics', demoCourses(), ['Demo mode: the file was parsed locally; nothing was uploaded.']), true);
        }
        if (!fileContent.trim()) return err<CapturePreview>('That file was empty.', 'Export the timetable again, or use the grid editor.');
        if (fileContent.length > 2_000_000) return err<CapturePreview>('That file is too large.', 'Export only your own timetable.');

        const term = defaultTermWindow();
        const isIcs = /\.ics$/i.test(fileName) || fileContent.includes('BEGIN:VCALENDAR');

        if (isIcs) {
            const parsed = parseIcsFile(fileContent);
            if (parsed.courses.length === 0) {
                return err<CapturePreview>(parsed.warnings[0] ?? 'No events were found in that calendar.', 'Try the CSV export or the grid editor.');
            }
            return ok(previewOf('ics', parsed.courses, parsed.warnings));
        }

        const parsed = parseTimetableCsv(fileContent, term);
        if (parsed.courses.length === 0) {
            return err<CapturePreview>(parsed.warnings[0] ?? 'Nothing usable was found in that file.', 'The grid editor is always available.');
        }
        return ok(previewOf('csv', parsed.courses, parsed.warnings));
    });
}

/** Path 3, and the correction step for paths 1 and 2: save a reviewed batch. */
export async function saveTimetableAction(
    drafts: readonly CourseDraft[],
    source: CourseSource,
): Promise<TimetableActionResult<{ courses: StoredCourse[] }>> {
    return guard(async () => {
        const validation = validateDrafts(drafts);
        if (!validation.ok) {
            return err<{ courses: StoredCourse[] }>(
                validation.errors[0] ?? 'Some rows are not ready to save.',
                'Fix the highlighted fields — nothing was saved.',
            );
        }
        if (validation.drafts.length > MAX_COURSES_PER_STUDENT) {
            return err<{ courses: StoredCourse[] }>(`That is more than ${MAX_COURSES_PER_STUDENT} courses.`, 'Remove a few and save again.');
        }

        if (isDemoMode()) {
            return ok<{ courses: StoredCourse[] }>({ courses: validation.drafts.map((draft, i) => ({ ...draft, id: `demo-review-${i}`, source: 'demo' })) }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { insertCourses, listCourses } = await import('@/lib/timetable/server/repository');

        const inserted = await insertCourses(supabase, userId, validation.drafts, source);
        const courses = await listCourses(supabase, userId);
        revalidatePath('/timetable');
        return ok<{ courses: StoredCourse[] }>({ courses: inserted.length > 0 ? courses : inserted });
    });
}

/** Save one edited row (the grid editor's per-row save). */
export async function updateCourseAction(
    id: string,
    draft: CourseDraft,
): Promise<TimetableActionResult<StoredCourse | null>> {
    return guard(async () => {
        const validation = validateDrafts([draft]);
        if (!validation.ok) {
            return err<StoredCourse | null>(validation.errors[0] ?? 'That row is not valid.', 'Fix the highlighted field.');
        }
        if (isDemoMode()) {
            return ok<StoredCourse | null>({ ...validation.drafts[0], id, source: 'demo' }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { updateCourse } = await import('@/lib/timetable/server/repository');
        const updated = await updateCourse(supabase, userId, id, validation.drafts[0]);
        if (!updated) return err<StoredCourse | null>('That course is no longer in your timetable.', 'Reload the page.');
        revalidatePath('/timetable');
        return ok<StoredCourse | null>(updated);
    });
}

/**
 * Delete a class, and its calendar event first.
 * The event has to go before the row, because the sync record cascades away with
 * the course and afterwards we would no longer know what to un-publish.
 */
export async function deleteCourseAction(id: string): Promise<TimetableActionResult<{ removedEvent: boolean; note: string | null }>> {
    return guard(async () => {
        if (isDemoMode()) {
            return ok({ removedEvent: false, note: 'Demo mode: the class was removed from the screen only.' }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { deleteCourse } = await import('@/lib/timetable/server/repository');
        const { deleteCourseWithCleanup } = await import('@/lib/timetable/server/sync');

        const result = await deleteCourseWithCleanup({ supabase, userId }, id, () => deleteCourse(supabase, userId, id));
        revalidatePath('/timetable');
        return ok({ removedEvent: result.removedEvent, note: result.error });
    });
}

/** The sync-preview result, named so both branches widen `demo` to `boolean`. */
export interface SyncPreview {
    summary: string;
    demo: boolean;
}

/** Ask what the next sync would do, without doing it. */
export async function previewSyncAction(): Promise<TimetableActionResult<SyncPreview>> {
    return guard<SyncPreview>(async () => {
        if (isDemoMode()) {
            const courses = demoCourses();
            return ok<SyncPreview>({ summary: describePlan(planSync(courses.map(toPlannable), demoRecords(courses, false))), demo: true }, true);
        }
        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { buildPlan } = await import('@/lib/timetable/server/sync');
        const { plan } = await buildPlan({ supabase, userId });
        return ok<SyncPreview>({ summary: describePlan(plan), demo: false });
    });
}

/**
 * Sync every course in one call. The UI prefers `syncCourseAction`, which gives
 * real per-course progress; this is the whole-batch path used after a connect.
 */
export async function syncTimetableAction(): Promise<TimetableActionResult<SyncRunSummary>> {
    return guard(async () => {
        if (isDemoMode()) {
            const courses = demoCourses();
            const already = false;
            const results = courses.map((course, index) => demoSyncResult(course, index, already));
            return ok(demoSyncSummary(results, new Date().toISOString()), true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { syncAll } = await import('@/lib/timetable/server/sync');
        const summary = await syncAll({ supabase, userId });
        revalidatePath('/timetable');
        return ok(summary);
    });
}

/** One course, so a long run can show progress and retry a single failure. */
export async function syncCourseAction(courseId: string): Promise<TimetableActionResult<SyncRunSummary['results'][number]>> {
    return guard(async () => {
        if (isDemoMode()) {
            const courses = demoCourses();
            const index = courses.findIndex((c) => c.id === courseId);
            const course = courses[index] ?? courses[0];
            return ok(demoSyncResult(course, index, false), true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { syncOne } = await import('@/lib/timetable/server/sync');
        return ok(await syncOne({ supabase, userId }, courseId));
    });
}

export interface ConnectStart {
    url: string;
    /** What the consent screen is about to say, shown before we leave the app. */
    lines: string[];
}

/** Ask for access at the moment it is needed — this is the only entry to OAuth. */
export async function startGoogleConnectAction(returnPath?: string): Promise<TimetableActionResult<ConnectStart>> {
    return guard<ConnectStart>(async () => {
        if (isDemoMode()) {
            return ok<ConnectStart>({
                url: '',
                lines: ['Demo mode: there is no Google connection. The buttons below are simulated.'],
            }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { startAuthorization } = await import('@/lib/timetable/server/google-oauth');
        const { rememberReturnPath } = await import('@/lib/timetable/server/session');
        const courses = await listCoursesForPlan(supabase, userId);

        const start = await startAuthorization(supabase, userId);
        // Where the callback sends the student back to. Validated server-side, so a
        // crafted value cannot turn the callback into an open redirect.
        await rememberReturnPath(returnPath);
        const { consentSummary } = await import('@/lib/timetable/google-auth');
        return ok<ConnectStart>({
            url: start.url,
            lines: consentSummary({
                calendarLabel: '',
                courseCount: courses.length,
                weekdays: weekdaysInCourses(courses),
            }),
        });
    });
}

async function listCoursesForPlan(
    supabase: import('@supabase/supabase-js').SupabaseClient,
    userId: string,
): Promise<StoredCourse[]> {
    const { listCourses } = await import('@/lib/timetable/server/repository');
    return listCourses(supabase, userId);
}

/**
 * Disconnect: one obvious action that removes our events, revokes the tokens at
 * Google and clears the stored state.
 */
export async function disconnectGoogleAction(): Promise<TimetableActionResult<{ removed: number; failed: number; note: string | null }>> {
    return guard(async () => {
        if (isDemoMode()) {
            return ok({ removed: 0, failed: 0, note: 'Demo mode: nothing was connected, so nothing was revoked.' }, true);
        }

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { disconnect } = await import('@/lib/timetable/server/sync');
        const { clearCredentialNonce } = await import('@/lib/timetable/server/session');

        const result = await disconnect({ supabase, userId });
        await clearCredentialNonce();
        revalidatePath('/timetable');

        return ok({
            removed: result.removed,
            failed: result.failed.length,
            note: result.failed.length > 0
                ? `${result.failed.length} event${result.failed.length === 1 ? '' : 's'} could not be removed from Google. Delete them in Google Calendar, or revoke access there entirely.`
                : null,
        });
    });
}

/**
 * The .ics download. Built from the same pure generator the sync uses, so the
 * offline path and the live path cannot disagree.
 */
export async function buildIcsForDownloadAction(): Promise<TimetableActionResult<{ text: string; fileName: string; events: number }>> {
    return guard(async () => {
        const courses = isDemoMode() ? demoCourses() : await loadCoursesForIcs();
        const ics = buildIcs(courses.map((c) => ({ id: c.id, draft: c })));
        if (!ics) {
            return err<{ text: string; fileName: string; events: number }>(
                'There is nothing to export yet.',
                'Add at least one class with a weekday, a time and a term window.',
            );
        }
        return ok({ text: ics, fileName: 'srm-flow-timetable.ics', events: courses.length });
    });
}

async function loadCoursesForIcs(): Promise<StoredCourse[]> {
    const { requireSession } = await import('@/lib/timetable/server/session');
    const { supabase, userId } = await requireSession();
    const { listCourses } = await import('@/lib/timetable/server/repository');
    return listCourses(supabase, userId);
}

/** Save the term window the capture paths fill in. */
export async function saveTermWindowAction(termStart: string, termEnd: string): Promise<TimetableActionResult<null>> {
    return guard(async () => {
        const validation = validateDrafts([
            {
                code: 'TERM',
                name: 'Term window',
                room: '',
                faculty: '',
                weekdays: [1],
                start: '09:00',
                end: '10:00',
                kind: 'lecture',
                termStart,
                termEnd,
            },
        ]);
        if (!validation.ok) return err<null>(validation.errors[0] ?? 'Those dates do not work.', null);
        if (isDemoMode()) return ok(null, true);

        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { saveSettings } = await import('@/lib/timetable/server/repository');
        await saveSettings(supabase, userId, { termStart, termEnd });
        revalidatePath('/timetable');
        return ok(null);
    });
}

/**
 * The connection state as displayed, for the callback redirect's status line.
 * `repository.getConnection` already returns the client-safe view, so it must not
 * be re-mapped here: feeding a `ConnectionView` back through `toConnectionView`
 * reads no `status` column and would report *connected* for an absent row.
 */
export async function getConnectionStatusAction(): Promise<TimetableActionResult<ConnectionView>> {
    return guard<ConnectionView>(async () => {
        if (isDemoMode()) return ok(demoConnection(), true);
        const { requireSession } = await import('@/lib/timetable/server/session');
        const { supabase, userId } = await requireSession();
        const { getConnection } = await import('@/lib/timetable/server/repository');
        return ok<ConnectionView>(await getConnection(supabase, userId));
    });
}

/** Kept for the invariants test: an action that must never surface a token. */
export async function safeErrorAction(message: string): Promise<TimetableActionResult<null>> {
    return err<null>(safeErrorMessage(new Error(message)));
}
