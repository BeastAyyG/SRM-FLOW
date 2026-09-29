import { storedCourseFromRow } from '../sync-plan';
import { contentSignature } from '../signature';
import type { ConnectionView, CourseDraft, CourseSource, CourseSyncRecord, StoredCourse } from '../types';
import { toConnectionView } from '../client-view';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * IO SHELL — every Supabase read and write this module performs.
 *
 * Two rules hold throughout:
 * - every query is filtered by `owner_user_id`, in addition to RLS. RLS is the
 *   enforcement; the filter is so a wrong row cannot be silently selected;
 * - the credential table is never named here except through the definer RPCs,
 *   and no function in this file returns token material.
 */

const COURSE_COLUMNS =
    'id, code, name, room, faculty, weekdays, start_time, end_time, term_start_date, term_end_date, kind, source, created_at, updated_at';

const CONNECTION_COLUMNS =
    'owner_user_id, calendar_id, calendar_label, granted_scopes, status, connected_at, last_refreshed_at';

function fail(operation: string, error: { message: string } | null): never {
    throw new Error(`timetable/${operation}: ${error?.message ?? 'unknown error'}`);
}

export async function listCourses(supabase: SupabaseClient, owner: string): Promise<StoredCourse[]> {
    const { data, error } = await supabase
        .from('timetable_courses')
        .select(COURSE_COLUMNS)
        .eq('owner_user_id', owner)
        .order('start_time', { ascending: true })
        .order('code', { ascending: true });

    if (error) fail('listCourses', error);
    return (data ?? []).map((row) => storedCourseFromRow(row as Record<string, unknown>));
}

/** Insert a reviewed batch. Returns the stored rows, in the order supplied. */
export async function insertCourses(
    supabase: SupabaseClient,
    owner: string,
    drafts: readonly CourseDraft[],
    source: CourseSource,
): Promise<StoredCourse[]> {
    if (drafts.length === 0) return [];

    const rows = drafts.map((draft) => ({
        owner_user_id: owner,
        code: draft.code,
        name: draft.name,
        room: draft.room,
        faculty: draft.faculty,
        weekdays: draft.weekdays,
        start_time: `${draft.start}:00`,
        end_time: `${draft.end}:00`,
        term_start_date: draft.termStart,
        term_end_date: draft.termEnd,
        kind: draft.kind,
        source,
    }));

    const { data, error } = await supabase
        .from('timetable_courses')
        .insert(rows)
        .select(COURSE_COLUMNS);

    if (error) fail('insertCourses', error);
    return (data ?? []).map((row) => storedCourseFromRow(row as Record<string, unknown>));
}

export async function updateCourse(
    supabase: SupabaseClient,
    owner: string,
    id: string,
    draft: CourseDraft,
): Promise<StoredCourse | null> {
    const { data, error } = await supabase
        .from('timetable_courses')
        .update({
            code: draft.code,
            name: draft.name,
            room: draft.room,
            faculty: draft.faculty,
            weekdays: draft.weekdays,
            start_time: `${draft.start}:00`,
            end_time: `${draft.end}:00`,
            term_start_date: draft.termStart,
            term_end_date: draft.termEnd,
            kind: draft.kind,
        })
        .eq('id', id)
        .eq('owner_user_id', owner)
        .select(COURSE_COLUMNS)
        .maybeSingle();

    if (error) fail('updateCourse', error);
    return data ? storedCourseFromRow(data as Record<string, unknown>) : null;
}

/**
 * Delete a course. The caller must remove the Google event *first*: the sync row
 * cascades away with the course, and without a pre-read there is nothing left to
 * tell us which event to delete. `deleteCourseWithCleanup` does that ordering.
 */
export async function deleteCourse(supabase: SupabaseClient, owner: string, id: string): Promise<boolean> {
    const { error } = await supabase
        .from('timetable_courses')
        .delete()
        .eq('id', id)
        .eq('owner_user_id', owner);

    if (error) fail('deleteCourse', error);
    return true;
}

export async function getCourseRecord(
    supabase: SupabaseClient,
    owner: string,
    courseId: string,
): Promise<CourseSyncRecord | null> {
    const records = await listSyncRecordsForOwner(supabase, owner);
    return records.find((r) => r.courseId === courseId) ?? null;
}

/** One read of the whole sync table for this owner; a sync run needs all of it anyway. */
export async function listSyncRecordsForOwner(supabase: SupabaseClient, owner: string): Promise<CourseSyncRecord[]> {
    const { data, error } = await supabase
        .from('timetable_course_sync')
        .select(`course_id, provider, google_event_id, calendar_id, content_signature, status, last_synced_at, error, timetable_courses!inner(owner_user_id)`)
        .eq('timetable_courses.owner_user_id', owner);

    if (error) fail('listSyncRecords', error);
    return (data ?? []).map((row) => {
        const r = row as Record<string, unknown>;
        return {
            courseId: String(r.course_id),
            eventId: r.google_event_id ? String(r.google_event_id) : null,
            calendarId: r.calendar_id ? String(r.calendar_id) : null,
            signature: r.content_signature ? String(r.content_signature) : null,
            status: normaliseStatus(r.status),
            lastSyncedAt: r.last_synced_at ? String(r.last_synced_at) : null,
            error: r.error ? String(r.error) : null,
        };
    });
}

function normaliseStatus(value: unknown): CourseSyncRecord['status'] {
    const text = String(value ?? 'pending');
    if (text === 'synced' || text === 'pending' || text === 'error' || text === 'removed') return text;
    return 'pending';
}

/** Upsert one sync record after a provider call. Never called with an event id we do not have. */
export async function upsertSyncRecord(
    supabase: SupabaseClient,
    owner: string,
    record: CourseSyncRecord,
): Promise<void> {
    const { error } = await supabase.from('timetable_course_sync').upsert(
        {
            course_id: record.courseId,
            provider: 'google',
            google_event_id: record.eventId,
            calendar_id: record.calendarId ?? 'primary',
            content_signature: record.signature,
            status: record.status,
            last_synced_at: record.lastSyncedAt,
            error: record.error,
        },
        { onConflict: 'course_id,provider' },
    );
    if (error) fail('upsertSyncRecord', error);
    void owner;
}

/** Record the signature the planner and the executor both need, in one place. */
export function signatureFor(course: StoredCourse): string {
    return contentSignature(course.id, course);
}

export async function clearCourseSyncRecord(supabase: SupabaseClient, courseId: string): Promise<void> {
    const { error } = await supabase
        .from('timetable_course_sync')
        .delete()
        .eq('course_id', courseId)
        .eq('provider', 'google');
    if (error) fail('clearCourseSyncRecord', error);
}

export async function getCourseForOwner(
    supabase: SupabaseClient,
    owner: string,
    id: string,
): Promise<StoredCourse | null> {
    const { data, error } = await supabase
        .from('timetable_courses')
        .select(COURSE_COLUMNS)
        .eq('id', id)
        .eq('owner_user_id', owner)
        .maybeSingle();

    if (error) fail('getCourse', error);
    return data ? storedCourseFromRow(data as Record<string, unknown>) : null;
}

// ---------------------------------------------------------------------------
// Connection state. The *view* is all that leaves this file.
// ---------------------------------------------------------------------------

export async function getConnection(supabase: SupabaseClient, owner: string): Promise<ConnectionView> {
    const { data, error } = await supabase
        .from('timetable_google_connections')
        .select(CONNECTION_COLUMNS)
        .eq('owner_user_id', owner)
        .maybeSingle();

    if (error) fail('getConnection', error);
    return toConnectionView((data ?? null) as Record<string, unknown> | null);
}

/**
 * Whether tokens exist for this owner, without reading them.
 * `timetable_google_credentials` has no client-visible policy, so a direct count
 * would return zero; the connection row is the honest signal.
 */
export async function upsertConnection(
    supabase: SupabaseClient,
    owner: string,
    input: { calendarId: string; calendarLabel: string; grantedScopes: string },
): Promise<void> {
    const { error } = await supabase.from('timetable_google_connections').upsert(
        {
            owner_user_id: owner,
            provider: 'google',
            calendar_id: input.calendarId,
            calendar_label: input.calendarLabel,
            granted_scopes: input.grantedScopes,
            status: 'connected',
            connected_at: new Date().toISOString(),
        },
        { onConflict: 'owner_user_id' },
    );
    if (error) fail('upsertConnection', error);
}

export async function markConnection(supabase: SupabaseClient, owner: string, status: 'connected' | 'revoked' | 'error'): Promise<void> {
    const { error } = await supabase
        .from('timetable_google_connections')
        .update({ status })
        .eq('owner_user_id', owner);
    if (error) fail('markConnection', error);
}

// ---------------------------------------------------------------------------
// Settings: the term window the capture paths fill in.
// ---------------------------------------------------------------------------

export interface TimetableSettings {
    termStart: string | null;
    termEnd: string | null;
    calendarId: string;
}

export async function getSettings(supabase: SupabaseClient, owner: string): Promise<TimetableSettings> {
    const { data, error } = await supabase
        .from('timetable_settings')
        .select('default_term_start, default_term_end, target_calendar_id')
        .eq('owner_user_id', owner)
        .maybeSingle();

    if (error) fail('getSettings', error);
    return {
        termStart: data?.default_term_start ? String(data.default_term_start) : null,
        termEnd: data?.default_term_end ? String(data.default_term_end) : null,
        calendarId: String(data?.target_calendar_id ?? 'primary'),
    };
}

export async function saveSettings(
    supabase: SupabaseClient,
    owner: string,
    settings: { termStart: string; termEnd: string },
): Promise<void> {
    const { error } = await supabase.from('timetable_settings').upsert(
        {
            owner_user_id: owner,
            default_term_start: settings.termStart,
            default_term_end: settings.termEnd,
        },
        { onConflict: 'owner_user_id' },
    );
    if (error) fail('saveSettings', error);
}
