import type { CourseKind, Weekday } from './types';

/**
 * PURE constants for the timetable module. Named rather than inlined: the
 * brief forbids magic numbers at the call sites, and several of these are
 * RFC 5545 / Google API constraints that must not drift apart.
 */

/** IANA zone for the campus. IST has no DST, which is why the offset is a constant. */
export const TIMETABLE_TIMEZONE = 'Asia/Calcutta';

/** Minutes ahead of UTC. `+05:30`, fixed — India observed no DST in the relevant range. */
export const IST_OFFSET_MINUTES = 330;

/** `"HH:MM"` of the day a term ends on; used to bound `RRULE UNTIL`. */
export const END_OF_DAY = '23:59';

/**
 * `UNTIL` is an instant, so bounding it at 23:59:00 would exclude a class
 * starting in the last minute of the term's final day. Add 59 s.
 */
export const UNTIL_LAST_SECOND_MS = 59_000;

/** IANA weekday letters, RFC 5545 `BYDAY` order starting Sunday. */
export const RRULE_DAY_LETTERS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

/** Google OAuth endpoints. No library: plain `fetch` against these. */
export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';

/**
 * The narrowest scopes that satisfy the feature:
 * create/update/delete our own events, and read calendar names so the consent
 * screen can say plainly which calendar is being written to.
 */
export const GOOGLE_SCOPES = [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
] as const;

/** Calendar we write to unless the user picks another. */
export const PRIMARY_CALENDAR_ID = 'primary';

/** OAuth `state` lifetime. Long enough to finish consent, short enough to be single-use. */
export const OAUTH_STATE_TTL_SECONDS = 600;

/** Access tokens are treated as expired this many seconds early, to avoid a race on the API call. */
export const TOKEN_SKEW_SECONDS = 60;

/** Upper bound on courses a student may store; keeps one sync run inside a request budget. */
export const MAX_COURSES_PER_STUDENT = 40;

/** `RRULE UNTIL` and `DTSTAMP` are emitted in UTC (`Z`) form, which every client accepts. */
export const ICS_UTC_SUFFIX = 'Z';

/** RFC 5545 line length limit, in octets, excluding CRLF. */
export const ICS_MAX_LINE_OCTETS = 75;

/** RFC 5545 says a folded continuation line starts with a single space. */
export const ICS_FOLD_PREFIX = ' ';

/** CRLF everywhere in the .ics file. */
export const ICS_NEWLINE = '\r\n';

/** Stable identity for `UID`: the suffix never changes, so re-generating does not fork events. */
export const ICS_UID_SUFFIX = '@timetable.dhaal.app';

/** Identifies our generated events to a human looking at their calendar. */
export const ICS_PRODID = '-//SRM FLOW//SRM AP Timetable//EN';
export const ICS_CALENDAR_NAME = 'SRM AP Timetable (SRM FLOW)';

/** Reserved names that must never appear in anything sent to a client. */
export const FORBIDDEN_CLIENT_KEYS = [
    'access_token',
    'refresh_token',
    'id_token',
    'expires_in',
    'refresh_expires_in',
    'scope_token',
    'bearer',
    'api_key',
    'client_secret',
    'code_verifier',
] as const;

/** Kinds the grid editor offers, with the token used to colour them. */
export const COURSE_KINDS: ReadonlyArray<{ value: CourseKind; label: string; cssVar: string }> = [
    { value: 'lecture', label: 'Lecture', cssVar: 'var(--info)' },
    { value: 'lab', label: 'Lab', cssVar: 'var(--cta)' },
    { value: 'tutorial', label: 'Tutorial', cssVar: 'var(--warning)' },
];

export const KIND_CSS_VAR: Record<CourseKind, string> = {
    lecture: 'var(--info)',
    lab: 'var(--cta)',
    tutorial: 'var(--warning)',
};

/**
 * The same three hues, at the lightness a 11px label needs to stay readable on a raised card.
 * The accents above are for borders, dots and fills; printed as small text they measure 2.84:1
 * (--info) and 2.60:1 (--cta) on --bg-elevated, which is why kind chips use these instead.
 */
export const KIND_TEXT_CSS_VAR: Record<CourseKind, string> = {
    lecture: 'var(--info-text)',
    lab: 'var(--success-text)',
    tutorial: 'var(--warning-text)',
};

/** Short labels for the week grid. */
export const WEEKDAY_LABELS: Record<Weekday, string> = {
    0: 'Sun',
    1: 'Mon',
    2: 'Tue',
    3: 'Wed',
    4: 'Thu',
    5: 'Fri',
    6: 'Sat',
};

export const WEEKDAY_FULL_LABELS: Record<Weekday, string> = {
    0: 'Sunday',
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
};

/** Campus teaching days: SRM AP runs Monday to Saturday. */
export const TEACHING_WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6];

/** The campus grid, in half-hour rows. */
export const GRID_START_HOUR = 8;
export const GRID_END_HOUR = 18;
export const GRID_SLOT_MINUTES = 30;

/** Anything the pure time helpers accept as "no value". */
export const EMPTY_STRING = '';
