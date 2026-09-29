import type { SupabaseClient } from '@supabase/supabase-js';

import { GOOGLE_CALENDAR_BASE, PRIMARY_CALENDAR_ID } from '../constants';
import { buildEventPayload, type IcsEventInput } from '../ics';
import { safeErrorMessage } from '../client-view';
import { getAccessToken } from './google-oauth';
import type { CourseDraft } from '../types';

/**
 * IO SHELL — Google Calendar API calls, plain `fetch`.
 *
 * Only two things leave this file: an event id, and a `CalendarError` carrying
 * an HTTP status. Response bodies are read for the status and discarded, because
 * a Google error body echoes the request — including the bearer token.
 */

const FETCH_TIMEOUT_MS = 15_000;

export class CalendarError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'CalendarError';
        this.status = status;
    }
}

interface EventResource {
    id?: string;
    htmlLink?: string;
    summary?: string;
    location?: string;
}

function eventsPath(calendarId: string): string {
    return `${GOOGLE_CALENDAR_BASE}/calendars/${encodeURIComponent(calendarId || PRIMARY_CALENDAR_ID)}/events`;
}

async function call(
    accessToken: string,
    url: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    body?: unknown,
): Promise<{ status: number; json: unknown }> {
    let response: Response;
    try {
        response = await fetch(url, {
            method,
            headers: {
                Authorization: `Bearer ${accessToken}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
    } catch (error) {
        throw new CalendarError(safeErrorMessage(error, 'Could not reach Google Calendar.'), 0);
    }

    if (response.status === 204) return { status: 204, json: null };

    const text = await response.text().catch(() => '');
    if (!response.ok) {
        throw new CalendarError(statusMessage(response.status), response.status);
    }
    try {
        return { status: response.status, json: text ? JSON.parse(text) : null };
    } catch {
        throw new CalendarError('Google Calendar replied with something that was not JSON.', 502);
    }
}

/** Status -> student sentence. The body is never shown. */
function statusMessage(status: number): string {
    switch (status) {
        case 401:
            return 'Google no longer accepts our connection. Reconnect, then retry.';
        case 403:
            return 'Google refused: the calendar scopes granted do not allow this write.';
        case 404:
            return 'That event is no longer in the calendar.';
        case 409:
        case 412:
            return 'The calendar changed underneath us. Retry this course.';
        case 429:
            return 'Google is rate-limiting us. Wait a minute and retry.';
        case 400:
            return 'Google rejected the event as malformed. Check the class times and term dates.';
        default:
            return status >= 500 ? 'Google Calendar had a server error. Retry this course.' : `Google Calendar returned ${status}.`;
    }
}

/** The one calendar write path: attach a token, retry once after a refresh. */
async function withToken<T>(supabase: SupabaseClient, userId: string, fn: (token: string) => Promise<T>): Promise<T> {
    const token = await getAccessToken(supabase, userId);
    if (!token) throw new CalendarError('Not connected to Google Calendar.', 401);
    try {
        return await fn(token);
    } catch (error) {
        if (error instanceof CalendarError && error.status === 401) {
            const retried = await getAccessToken(supabase, userId);
            if (!retried) throw error;
            return fn(retried);
        }
        throw error;
    }
}

export async function createEvent(
    supabase: SupabaseClient,
    userId: string,
    calendarId: string,
    input: IcsEventInput,
): Promise<string> {
    const payload = buildEventPayload(input);
    if (!payload) throw new CalendarError('This class has no valid dates to create an event from.', 400);

    return withToken(supabase, userId, async (token) => {
        // `sendUpdates: none` — a timetable push must not email the whole class.
        const { json } = await call(token, `${eventsPath(calendarId)}?sendUpdates=none`, 'POST', payload);
        const id = (json as EventResource | null)?.id;
        if (!id) throw new CalendarError('Google accepted the event but did not return an id.', 502);
        return id;
    });
}

export async function updateEvent(
    supabase: SupabaseClient,
    userId: string,
    calendarId: string,
    eventId: string,
    input: IcsEventInput,
): Promise<string> {
    const payload = buildEventPayload(input);
    if (!payload) throw new CalendarError('This class has no valid dates to update an event from.', 400);

    return withToken(supabase, userId, async (token) => {
        const url = `${eventsPath(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`;
        const { json } = await call(token, url, 'PATCH', payload);
        return (json as EventResource | null)?.id ?? eventId;
    });
}

export async function deleteEvent(
    supabase: SupabaseClient,
    userId: string,
    calendarId: string,
    eventId: string,
): Promise<void> {
    await withToken(supabase, userId, async (token) => {
        const url = `${eventsPath(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`;
        try {
            await call(token, url, 'DELETE');
        } catch (error) {
            // Already gone is the outcome we wanted; anything else must surface.
            if (error instanceof CalendarError && error.status === 404) return;
            throw error;
        }
    });
}

/**
 * The calendar the student is actually writing to, with its human name — the
 * consent screen promises to say which calendar, so this is what makes that
 * claim checkable rather than decorative.
 */
export async function readPrimaryCalendar(
    supabase: SupabaseClient,
    userId: string,
): Promise<{ id: string; label: string; timeZone: string }> {
    return withToken(supabase, userId, async (token) => {
        const { json } = await call(token, `${GOOGLE_CALENDAR_BASE}/users/me/calendarList/primary`, 'GET');
        const row = (json ?? {}) as { id?: string; summary?: string; timeZone?: string };
        const id = row.id ?? PRIMARY_CALENDAR_ID;
        return { id, label: row.summary?.trim() || id, timeZone: row.timeZone ?? 'Asia/Calcutta' };
    });
}

/** Whether the stored timezone matches the campus one, for the warning tier. */
export function timezoneMatchesCampus(calendarTimeZone: string): boolean {
    return /calcutta|kolkata/i.test(calendarTimeZone);
}

/** The draft shape the payload builder wants, from a stored course. */
export function eventInputFor(courseId: string, draft: CourseDraft): IcsEventInput {
    return { id: courseId, draft };
}
