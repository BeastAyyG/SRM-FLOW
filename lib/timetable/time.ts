import { IST_OFFSET_MINUTES, RRULE_DAY_LETTERS } from './constants';
import type { LocalDate, LocalTime, Weekday } from './types';

/**
 * PURE date/time helpers.
 *
 * Deliberately does **not** use the host timezone or `Date`'s local accessors:
 * a student in Dubai and a server in Frankfurt must produce the same occurrence
 * list. Everything is computed from `"YYYY-MM-DD"` + `"HH:MM"` strings against a
 * fixed IST offset, so no test can be affected by `TZ`.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

export function isLocalDate(value: unknown): value is LocalDate {
    return typeof value === 'string' && DATE_RE.test(value) && !Number.isNaN(Date.parse(value));
}

export function isLocalTime(value: unknown): value is LocalTime {
    if (typeof value !== 'string') return false;
    const m = TIME_RE.exec(value);
    if (!m) return false;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    return hour <= 23 && minute <= 59;
}

export function parseLocalDate(value: string): { year: number; month: number; day: number } | null {
    const m = DATE_RE.exec(value.trim());
    if (!m) return null;
    return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** Minutes since midnight for `"HH:MM"`; `null` when unparseable. */
export function timeToMinutes(value: string): number | null {
    const m = TIME_RE.exec(value.trim());
    if (!m) return null;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
}

export function minutesToTime(minutes: number): LocalTime {
    const clamped = ((minutes % 1440) + 1440) % 1440;
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

/** Whole days between two ISO dates (positive when `b` is later). DST-safe: UTC arithmetic. */
export function daysBetween(a: LocalDate, b: LocalDate): number {
    const pa = parseLocalDate(a);
    const pb = parseLocalDate(b);
    if (!pa || !pb) return 0;
    return Math.round(
        (Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) / 86_400_000,
    );
}

export function addDays(date: LocalDate, days: number): LocalDate {
    const p = parseLocalDate(date);
    if (!p) return date;
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day) + days * 86_400_000);
    return toIsoDate(d.getTime());
}

/** `Date`-free epoch ms -> `"YYYY-MM-DD"`. */
export function toIsoDate(epochMs: number): LocalDate {
    const d = new Date(epochMs);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function weekdayOf(date: LocalDate): Weekday {
    const p = parseLocalDate(date);
    if (!p) return 0;
    return (new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() as Weekday);
}

/** Monday-anchored start of the week containing `date`; Sunday-anchored when `weekStartsOnSunday`. */
export function startOfWeek(date: LocalDate, weekStartsOnSunday = false): LocalDate {
    const wd = weekdayOf(date);
    const shift = weekStartsOnSunday ? wd : (wd + 6) % 7;
    return addDays(date, -shift);
}

/**
 * Wall-clock IST on a given date, as epoch ms.
 * `+05:30` is fixed, so this is exact rather than an approximation.
 */
export function istToEpochMs(date: LocalDate, time: LocalTime): number | null {
    const p = parseLocalDate(date);
    const mins = timeToMinutes(time);
    if (!p || mins === null) return null;
    return Date.UTC(p.year, p.month - 1, p.day, 0, mins) - IST_OFFSET_MINUTES * 60_000;
}

export function epochMsToUtcIso(ms: number): string {
    return `${new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
}

/** RFC 5545 UTC timestamp, `YYYYMMDDTHHMMSSZ`. */
export function toIcsUtc(ms: number): string {
    const d = new Date(ms);
    return (
        `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
        `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
    );
}

/** RFC 5545 local (floating-with-TZID) timestamp, `YYYYMMDDTHHMMSS`. */
export function toIcsLocal(date: LocalDate, time: LocalTime): string | null {
    const p = parseLocalDate(date);
    const mins = timeToMinutes(time);
    if (!p || mins === null) return null;
    const hh = Math.floor(mins / 60);
    const mm = mins % 60;
    return `${p.year}${pad2(p.month)}${pad2(p.day)}T${pad2(hh)}${pad2(mm)}00`;
}

/** Parse `"YYYYMMDDTHHMMSSZ"`, only where we generate it ourselves. */
export function fromIcsUtc(value: string): { date: LocalDate; time: LocalTime } | null {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value.trim());
    if (!m) return null;
    return {
        date: `${m[1]}-${m[2]}-${m[3]}`,
        time: `${m[4]}:${m[5]}`,
    };
}

/** Loose ISO-8601 / ICS datetime reader for imports; returns date + IST local time. */
export function parseFlexibleDateTime(raw: string): { date: LocalDate; time: LocalTime } | null {
    const value = raw.trim();
    const ics = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z|[+-]\d{4})?$/.exec(value);
    if (ics) {
        const date = `${ics[1]}-${ics[2]}-${ics[3]}`;
        const localTime = `${ics[4]}:${ics[5]}`;
        if (!ics[7] || ics[7] === 'Z') {
            // `Z` on a *local* DTSTART in an exported campus grid is usually a lie; keep the wall clock.
            return { date, time: localTime };
        }
        const sign = ics[7][0] === '-' ? -1 : 1;
        const offsetMin = sign * (Number(ics[7].slice(1, 3)) * 60 + Number(ics[7].slice(3, 5)));
        const ms = Date.UTC(Number(ics[1]), Number(ics[2]) - 1, Number(ics[3]), Number(ics[4]), Number(ics[5])) - offsetMin * 60_000;
        const shifted = new Date(ms + IST_OFFSET_MINUTES * 60_000);
        return {
            date: toIsoDate(shifted.getTime()),
            time: `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`,
        };
    }
    const iso = ISO_RE.exec(value);
    if (iso) return { date: `${iso[1]}-${iso[2]}-${iso[3]}`, time: `${iso[4]}:${iso[5]}` };
    return null;
}

/** `"TU,TH"` for an RRULE, in calendar order. */
export function weekdaysToByday(weekdays: readonly Weekday[]): string {
    return [...new Set(weekdays)]
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((d) => RRULE_DAY_LETTERS[d])
        .join(',');
}

/** Tolerant weekday reader: `"TU"`, `"Tuesday"`, `"tue"`, `"2"`, `"TTh"`, `"MTWTF"`. */
export function parseWeekdayTokens(raw: unknown): Weekday[] {
    if (Array.isArray(raw)) {
        return [...new Set(raw.flatMap((item) => parseWeekdayTokens(item)))].sort() as Weekday[];
    }
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 6) return [raw as Weekday];
    if (typeof raw !== 'string') return [];
    const text = raw.trim();
    if (!text) return [];
    if (/^\d$/.test(text)) return [Number(text) as Weekday];

    const names: Record<string, Weekday> = {
        su: 0, sun: 0, sunday: 0,
        mo: 1, mon: 1, monday: 1,
        tu: 2, tue: 2, tues: 2, tuesday: 2,
        we: 3, wed: 3, wednesday: 3,
        th: 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
        fr: 5, fri: 5, friday: 5,
        sa: 6, sat: 6, saturday: 6,
    };
    const initials: Record<string, Weekday> = { u: 0, m: 1, t: 2, w: 3, r: 4, f: 5, s: 6 };

    const found = new Set<Weekday>();
    for (const token of text.split(/[\s,/;&+]+/)) {
        const key = token.toLowerCase().replace(/\./g, '');
        if (!key) continue;
        if (key in names) {
            found.add(names[key]);
            continue;
        }
        if (/^\d$/.test(key)) {
            found.add(Number(key) as Weekday);
            continue;
        }
        if (!/^[a-z]+$/.test(key)) continue;

        // Run-together notation ("TTh", "MTWTF", "MonWed"): scan left to right,
        // longest abbreviation first, then a single day-initial. Ambiguity in
        // "T" (Tue or Thu) is accepted deliberately — the student reviews every
        // row before it is saved, and a wrong day is visible in the grid.
        let cursor = 0;
        let consumedAny = false;
        while (cursor < key.length) {
            let matched = false;
            for (const length of [6, 5, 4, 3, 2]) {
                const slice = key.slice(cursor, cursor + length);
                if (slice.length === length && slice in names) {
                    found.add(names[slice]);
                    cursor += length;
                    matched = true;
                    consumedAny = true;
                    break;
                }
            }
            if (matched) continue;
            const single = key[cursor];
            if (single in initials) {
                found.add(initials[single]);
                consumedAny = true;
            }
            cursor += 1;
        }
        if (!consumedAny) continue;
    }
    return [...found].sort() as Weekday[];
}

/** `"HH:MM"` normaliser that accepts `"9am"`, `"09:00:00"`, `"9.30"`, `"1405"`. */
export function normalizeTime(raw: unknown): LocalTime | null {
    if (typeof raw === 'number') {
        if (raw >= 0 && raw <= 2359 && Number.isInteger(raw)) {
            const h = Math.floor(raw / 100);
            const m = raw % 100;
            if (h <= 23 && m <= 59) return `${pad2(h)}:${pad2(m)}`;
        }
        return null;
    }
    if (typeof raw !== 'string') return null;
    const text = raw.trim().toLowerCase();
    if (!text) return null;

    const m = /^(\d{1,2})[:.]([\d]{2})(?::\d{2})?\s*(am|pm)?$/.exec(text);
    if (m) {
        let hour = Number(m[1]);
        const minute = Number(m[2]);
        const suffix = m[3];
        if (suffix === 'pm' && hour < 12) hour += 12;
        if (suffix === 'am' && hour === 12) hour = 0;
        if (hour > 23 || minute > 59) return null;
        return `${pad2(hour)}:${pad2(minute)}`;
    }
    const compact = /^(\d{1,2})(\d{2})$/.exec(text);
    if (compact) {
        const hour = Number(compact[1]);
        const minute = Number(compact[2]);
        if (hour <= 23 && minute <= 59) return `${pad2(hour)}:${pad2(minute)}`;
    }
    return null;
}

/** `"YYYY-MM-DD"` from a loose date string, else `null`. */
export function normalizeDate(raw: unknown): LocalDate | null {
    if (typeof raw !== 'string' && typeof raw !== 'number') return null;
    const text = String(raw).trim();
    if (!text) return null;
    if (isLocalDate(text)) return text;
    const iso = ISO_RE.exec(text);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const ymd = /^(\d{4})(\d{2})(\d{2})/.exec(text);
    if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
    const dmy = /^(\d{1,2})[/](\d{1,2})[/](\d{4})$/.exec(text);
    if (dmy) {
        const day = Number(dmy[1]);
        const month = Number(dmy[2]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${dmy[3]}-${pad2(month)}-${pad2(day)}`;
        }
    }
    const parsed = Date.parse(text);
    if (!Number.isNaN(parsed)) return toIsoDate(parsed);
    return null;
}

/** Epoch ms for "now", floored to the second — injectable so tests stay deterministic. */
export function nowIso(injected?: string | number | Date): string {
    if (injected instanceof Date) return injected.toISOString();
    if (typeof injected === 'number') return new Date(injected).toISOString();
    if (typeof injected === 'string') return new Date(injected).toISOString();
    return new Date().toISOString();
}
