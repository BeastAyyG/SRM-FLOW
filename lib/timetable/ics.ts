import {
    ICS_CALENDAR_NAME,
    ICS_FOLD_PREFIX,
    ICS_MAX_LINE_OCTETS,
    ICS_NEWLINE,
    ICS_PRODID,
    ICS_UID_SUFFIX,
    END_OF_DAY,
    TIMETABLE_TIMEZONE,
    UNTIL_LAST_SECOND_MS,
} from './constants';
import { firstOccurrenceDate } from './occurrences';
import { daysBetween, epochMsToUtcIso, istToEpochMs, isLocalDate, timeToMinutes, toIcsLocal, toIcsUtc, weekdaysToByday } from './time';
import type { CourseDraft } from './types';

/**
 * PURE RFC 5545 generator — the offline degradation path. A student with no
 * Google credentials at all can still put their timetable on a phone, because
 * every calendar client reads this.
 *
 * Rules that are tested rather than assumed:
 * - CRLF line endings everywhere;
 * - no content line longer than 75 octets (folded with a leading space);
 * - `,` `;` `\` and newlines escaped in TEXT values;
 * - `UID` derived from the course id only, so regenerating never forks an event;
 * - `DTSTART`/`DTEND` carry `TZID=Asia/Calcutta` and a `VTIMEZONE` block is present;
 * - `RRULE` is weekly on the real weekday pattern and bounded by `UNTIL`.
 */

export interface IcsEventInput {
    /** Stable identity. Never a timestamp. */
    id: string;
    draft: CourseDraft;
}

export interface IcsBuildOptions {
    calendarName?: string;
    /** Injectable for deterministic tests; defaults to now. */
    generatedAt?: string;
    /** UID domain. Override only if the app domain changes — changing it re-forks existing events. */
    uidSuffix?: string;
    /** Emit `DESCRIPTION`. Default true. */
    includeDescription?: boolean;
}

/** One content line, before folding. */
interface Line {
    name: string;
    params: string;
    value: string;
}

function line(name: string, value: string, params = ''): Line {
    return { name, params, value };
}

/** RFC 5545 §3.3.11 TEXT escaping. Backslash first, or it double-escapes. */
export function escapeIcsText(raw: string): string {
    return raw
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r\n/g, '\\n')
        .replace(/[\r\n]/g, '\\n');
}

/** Reverse of `escapeIcsText`, used by the import path. */
export function unescapeIcsText(raw: string): string {
    return raw.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

function utf8Length(text: string): number {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
}

/**
 * Fold one content line to at most 75 octets, CRLF excluded. Continuation
 * segments start with a single space, and the split walks code points so a
 * multi-byte character is never cut in half.
 */
export function foldIcsLine(input: string): string {
    if (utf8Length(input) <= ICS_MAX_LINE_OCTETS) return input;

    const chars = Array.from(input);
    const segments: string[] = [];
    let current = '';
    let currentBytes = 0;

    for (const ch of chars) {
        const chBytes = utf8Length(ch);
        // The leading space of a continuation counts towards its 75 octets.
        const capacity = segments.length === 0 ? ICS_MAX_LINE_OCTETS : ICS_MAX_LINE_OCTETS - 1;
        if (currentBytes + chBytes > capacity) {
            segments.push(current);
            current = ch;
            currentBytes = chBytes;
        } else {
            current += ch;
            currentBytes += chBytes;
        }
    }
    if (current) segments.push(current);
    return segments.join(`${ICS_NEWLINE}${ICS_FOLD_PREFIX}`);
}

function renderLine(l: Line): string {
    return foldIcsLine(l.params ? `${l.name};${l.params}:${l.value}` : `${l.name}:${l.value}`);
}

function vtimezoneLines(): Line[] {
    return [
        line('BEGIN', 'VTIMEZONE'),
        line('TZID', TIMETABLE_TIMEZONE),
        line('BEGIN', 'STANDARD'),
        line('DTSTART', '19700101T000000'),
        line('TZOFFSETFROM', '+0530'),
        line('TZOFFSETTO', '+0530'),
        line('TZNAME', 'IST'),
        line('END', 'STANDARD'),
        line('END', 'VTIMEZONE'),
    ];
}

/** `RRULE` for one course: weekly on the real day set, `UNTIL` at the term end. */
export function rruleForDraft(draft: CourseDraft): string {
    const untilMs = istToEpochMs(draft.termEnd, END_OF_DAY);
    const body = `FREQ=WEEKLY;BYDAY=${weekdaysToByday(draft.weekdays)}`;
    // UNTIL in UTC form: every client accepts it and it removes any ambiguity about the zone.
    return untilMs === null ? body : `${body};UNTIL=${toIcsUtc(untilMs + UNTIL_LAST_SECOND_MS)}`;
}

export function uidForCourse(id: string, uidSuffix = ICS_UID_SUFFIX): string {
    return `dhaal-timetable-${id}${uidSuffix}`;
}

export function buildEventSummary(draft: CourseDraft): string {
    const code = draft.code.trim();
    const name = draft.name.trim();
    if (code && name) return `${code} ${name}`;
    return name || code || 'Class';
}

/**
 * LOCATION is the room and nothing else.
 *
 * The kind lives in the DESCRIPTION (`Kind: lab`) because a location carrying a
 * "(Lab)" suffix comes back as a room name when the file is re-imported, and the
 * whole point of the .ics path is that a student can round-trip their own export.
 */
export function buildEventLocation(draft: CourseDraft): string {
    return draft.room.trim();
}

export function buildEventDescription(draft: CourseDraft): string {
    const bits: string[] = [];
    if (draft.faculty.trim()) bits.push(`Faculty: ${draft.faculty.trim()}`);
    if (draft.code.trim()) bits.push(`Course code: ${draft.code.trim()}`);
    bits.push(`Kind: ${draft.kind}`);
    bits.push(`Term: ${draft.termStart} to ${draft.termEnd}`);
    bits.push('Synced from SRM FLOW (SRM AP timetable).');
    return bits.join('\n');
}

/**
 * `DTSTART` date = the first date the course actually meets. Using `termStart`
 * blindly would emit a weekday outside `BYDAY`, which Google and Apple reject.
 */
function firstDateOf(draft: CourseDraft): string | null {
    return firstOccurrenceDate(draft);
}

function toRfc3339Ist(date: string, time: string): string | null {
    const mins = timeToMinutes(time);
    if (mins === null || !isLocalDate(date)) return null;
    return `${date}T${time}:00+05:30`;
}

/**
 * The Google Calendar request body for one course. Same pure source as the
 * `.ics` path, so the two representations cannot drift apart.
 */
export function buildEventPayload(input: IcsEventInput): Record<string, unknown> | null {
    const { draft } = input;
    const first = firstDateOf(draft);
    if (!first) return null;
    const start = toRfc3339Ist(first, draft.start);
    const end = toRfc3339Ist(first, draft.end);
    if (!start || !end) return null;

    return {
        summary: buildEventSummary(draft),
        location: buildEventLocation(draft),
        description: buildEventDescription(draft),
        start: { dateTime: start, timeZone: TIMETABLE_TIMEZONE },
        end: { dateTime: end, timeZone: TIMETABLE_TIMEZONE },
        recurrence: [`RRULE:${rruleForDraft(draft)}`],
        source: { title: 'SRM FLOW — SRM AP timetable' },
        // No reminders are set here on purpose: Google's own defaults own them.
        // Building reminder delivery in-app is explicitly out of scope.
        reminders: { useDefault: true },
    };
}

/**
 * Assemble the whole `.ics` document.
 * Returns `null` when no course yields a valid event, so the caller can show a
 * real empty state instead of downloading an empty calendar.
 */
export function buildIcs(inputs: readonly IcsEventInput[], options: IcsBuildOptions = {}): string | null {
    const generatedAtMs = options.generatedAt ? Date.parse(options.generatedAt) : Date.now();
    if (Number.isNaN(generatedAtMs)) return null;

    const lines: Line[] = [
        line('BEGIN', 'VCALENDAR'),
        line('VERSION', '2.0'),
        line('PRODID', ICS_PRODID),
        line('CALSCALE', 'GREGORIAN'),
        line('METHOD', 'PUBLISH'),
        line('X-WR-CALNAME', escapeIcsText(options.calendarName ?? ICS_CALENDAR_NAME)),
        line('X-WR-TIMEZONE', TIMETABLE_TIMEZONE),
        ...vtimezoneLines(),
    ];

    let events = 0;
    for (const input of inputs) {
        const { draft } = input;
        if (!isLocalDate(draft.termStart) || !isLocalDate(draft.termEnd)) continue;
        if (daysBetween(draft.termStart, draft.termEnd) < 0) continue;
        if (draft.weekdays.length === 0) continue;

        const first = firstDateOf(draft);
        if (!first) continue;
        const dtStart = toIcsLocal(first, draft.start);
        const dtEnd = toIcsLocal(first, draft.end);
        if (!dtStart || !dtEnd) continue;

        const startMs = istToEpochMs(first, draft.start);
        const endMs = istToEpochMs(first, draft.end);
        if (startMs === null || endMs === null || endMs <= startMs) continue;

        lines.push(line('BEGIN', 'VEVENT'));
        lines.push(line('UID', uidForCourse(input.id, options.uidSuffix)));
        lines.push(line('DTSTAMP', toIcsUtc(generatedAtMs)));
        lines.push(line('DTSTART', dtStart, `TZID=${TIMETABLE_TIMEZONE}`));
        lines.push(line('DTEND', dtEnd, `TZID=${TIMETABLE_TIMEZONE}`));
        lines.push(line('RRULE', rruleForDraft(draft)));
        lines.push(line('SUMMARY', escapeIcsText(buildEventSummary(draft))));
        lines.push(line('LOCATION', escapeIcsText(buildEventLocation(draft))));
        if (options.includeDescription !== false) {
            lines.push(line('DESCRIPTION', escapeIcsText(buildEventDescription(draft))));
        }
        lines.push(line('STATUS', 'CONFIRMED'));
        lines.push(line('TRANSP', 'OPAQUE'));
        lines.push(line('SEQUENCE', '0'));
        lines.push(line('END', 'VEVENT'));
        events += 1;
    }

    if (events === 0) return null;
    lines.push(line('END', 'VCALENDAR'));
    return `${lines.map(renderLine).join(ICS_NEWLINE)}${ICS_NEWLINE}`;
}

/** Used by the download route and by tests. */
export function looksLikeIcs(text: string): boolean {
    return text.startsWith('BEGIN:VCALENDAR') && text.includes('END:VCALENDAR');
}

/** For the week view's tooltip / aria labels. */
export function occurrenceRangeLabel(startUtc: string, endUtc: string): string {
    const s = Date.parse(startUtc);
    const e = Date.parse(endUtc);
    if (Number.isNaN(s) || Number.isNaN(e)) return '';
    return `${epochMsToUtcIso(s)} → ${epochMsToUtcIso(e)}`;
}
