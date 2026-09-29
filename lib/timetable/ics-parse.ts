import { unescapeIcsText } from './ics';
import { normalizeKind } from './validate';
import { addDays, istToEpochMs, pad2, parseFlexibleDateTime, toIsoDate, weekdayOf } from './time';
import type { CourseDraft, LocalDate, Weekday } from './types';

/**
 * PURE `.ics` reader — the "I already have a calendar export" path.
 *
 * Only the subset campus exports actually use is parsed: `VEVENT` with
 * `DTSTART`/`DTEND` (local or UTC, with or without `TZID`) and a weekly
 * `RRULE;BYDAY`. Anything unsupported becomes a warning rather than a crash, and
 * the result still goes through the same review step as the Gemini path.
 */

/** RFC 5545 `BYDAY` letters -> our `Weekday` numbers. */
const BYDAY_TO_WEEKDAY: Record<string, Weekday> = {
    SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
};

export interface IcsParseResult {
    courses: CourseDraft[];
    warnings: string[];
    skipped: number;
}

interface IcsComponent {
    name: string;
    props: Record<string, { params: string; value: string }[]>;
}

/** Unfold continuation lines (a newline followed by space or tab), then split into components. */
export function unfoldIcs(text: string): string[] {
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalized.split('\n');
    const out: string[] = [];
    for (const line of lines) {
        if ((line.startsWith(' ') || line.startsWith('\t')) && out.length > 0) {
            out[out.length - 1] += line.slice(1);
        } else {
            out.push(line);
        }
    }
    return out.filter((l) => l.trim() !== '');
}

function parsePropertyName(raw: string): { name: string; params: string } {
    const idx = raw.indexOf(';');
    if (idx === -1) return { name: raw.toUpperCase(), params: '' };
    return { name: raw.slice(0, idx).toUpperCase(), params: raw.slice(idx + 1) };
}

/** Split an .ics body into components. Nested blocks are flattened to their parent name. */
export function parseIcsComponents(text: string): IcsComponent[] {
    const components: IcsComponent[] = [];
    const stack: IcsComponent[] = [];

    for (const line of unfoldIcs(text)) {
        const colon = line.indexOf(':');
        if (colon === -1) continue;
        const { name, params } = parsePropertyName(line.slice(0, colon));
        const value = line.slice(colon + 1);

        if (name === 'BEGIN') {
            const component: IcsComponent = { name: value.toUpperCase(), props: {} };
            if (stack.length > 0) {
                // Nested (VALARM, VTIMEZONE sub-blocks): recorded on the parent as a marker.
                stack[stack.length - 1].props[`__${value.toUpperCase()}`] = [{ params: '', value: '' }];
            }
            stack.push(component);
            components.push(component);
            continue;
        }
        if (name === 'END') {
            stack.pop();
            continue;
        }
        const current = stack[stack.length - 1];
        if (!current || current.name !== 'VEVENT') continue;
        (current.props[name] ??= []).push({ params, value });
    }
    return components;
}

function firstProp(component: IcsComponent, name: string): { params: string; value: string } | null {
    const list = component.props[name];
    return list && list.length > 0 ? list[0] : null;
}

/** `TZID=Asia/Calcutta` or `TZID:Asia/Calcutta` style param extraction. */
function paramValue(params: string, key: string): string | null {
    const re = new RegExp(`${key}=([^;]+)`, 'i');
    const m = re.exec(params);
    return m ? m[1].trim() : null;
}

/**
 * Read a `DTSTART`/`DTEND` property as an IST wall-clock date + time.
 * A named zone is treated as campus local — we only ever import campus grids,
 * and `Asia/Calcutta` / `Asia/Kolkata` are the same offset. A `Z`/UTC zone is
 * genuinely converted.
 */
function readDateTime(prop: { params: string; value: string }): { date: LocalDate; time: string } | null {
    const tzid = paramValue(prop.params, 'TZID');
    const parsed = parseFlexibleDateTime(prop.value);
    if (!parsed) return null;
    const isUtc = tzid ? /utc|zulu/i.test(tzid) : /Z$/i.test(prop.value);
    if (!isUtc) return parsed;

    const ms = Date.parse(`${parsed.date}T${parsed.time}:00Z`);
    if (Number.isNaN(ms)) return parsed;
    return shiftWallClock(parsed.date, parsed.time, 330);
}

/** `RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261130T182959Z` */
export function parseRrule(value: string): { byday: Weekday[]; until: LocalDate | null; freq: string; count: number | null } {
    const parts = value.replace(/^RRULE:/i, '').split(';');
    const out = { byday: [] as Weekday[], until: null as LocalDate | null, freq: '', count: null as number | null };
    for (const part of parts) {
        const [key, raw] = part.split('=');
        if (!raw) continue;
        if (key.toUpperCase() === 'BYDAY') {
            for (const token of raw.split(',')) {
                const letters = token.trim().replace(/^[+-]?\d+/, '').toUpperCase();
                if (letters in BYDAY_TO_WEEKDAY) out.byday.push(BYDAY_TO_WEEKDAY[letters]);
            }
        } else if (key.toUpperCase() === 'UNTIL') {
            const parsed = parseFlexibleDateTime(raw);
            if (parsed) out.until = parsed.date;
        } else if (key.toUpperCase() === 'FREQ') {
            out.freq = raw.toUpperCase();
        } else if (key.toUpperCase() === 'COUNT') {
            const n = Number(raw);
            out.count = Number.isFinite(n) ? n : null;
        }
    }
    out.byday = [...new Set(out.byday)].sort() as Weekday[];
    return out;
}

/** `21BEC302 Data Structures` -> `{ code, name }`. Codes we cannot recognise stay in the name. */
export function splitSummary(summary: string): { code: string; name: string } {
    const text = summary.trim();
    const m = /^([0-9A-Z]{5,12})\s+([\s\S]+)$/.exec(text);
    if (m && /\d/.test(m[1])) return { code: m[1], name: m[2].trim() };
    return { code: '', name: text };
}

/** Fall back to a term end when the export has no `UNTIL`. */
export const DEFAULT_IMPORT_TERM_DAYS = 90;

/** IST wall-clock date + minutes -> the same wall clock shifted. */
function shiftWallClock(date: LocalDate, time: string, minutes: number): { date: LocalDate; time: string } | null {
    const ms = istToEpochMs(date, time);
    if (ms === null) return null;
    const shifted = new Date(ms + minutes * 60_000 + 330 * 60_000);
    return {
        date: toIsoDate(shifted.getTime()),
        time: `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`,
    };
}

export function parseIcsFile(text: string): IcsParseResult {
    const warnings: string[] = [];
    const courses: CourseDraft[] = [];
    let skipped = 0;

    if (!/BEGIN:VCALENDAR/i.test(text)) {
        return {
            courses: [],
            skipped: 0,
            warnings: ['That file is not a calendar (.ics) export — it has no VCALENDAR block.'],
        };
    }

    const events = parseIcsComponents(text).filter((c) => c.name === 'VEVENT');
    if (events.length === 0) warnings.push('The calendar had no events in it.');

    for (const event of events) {
        const dtStartProp = firstProp(event, 'DTSTART');
        const dtEndProp = firstProp(event, 'DTEND') ?? firstProp(event, 'DURATION');
        if (!dtStartProp) {
            skipped += 1;
            continue;
        }
        const start = readDateTime(dtStartProp);
        if (!start) {
            skipped += 1;
            warnings.push('Skipped an event whose start time we could not read.');
            continue;
        }

        const rrule = firstProp(event, 'RRULE');
        const rule = rrule ? parseRrule(rrule.value) : { byday: [], until: null, freq: '', count: null };
        const weekdays = rule.byday.length > 0 ? rule.byday : [weekdayOf(start.date)];

        let end = start;
        if (dtEndProp) {
            if (dtEndProp.value.toUpperCase().startsWith('PT')) {
                const minutes = durationToMinutes(dtEndProp.value);
                if (minutes === null) {
                    skipped += 1;
                    continue;
                }
                end = shiftWallClock(start.date, start.time, minutes) ?? start;
            } else {
                const parsed = readDateTime(dtEndProp);
                if (parsed) end = parsed;
            }
        } else {
            warnings.push(`"${summaryOf(event)}" has no end time; assumed 1 hour.`);
            end = shiftWallClock(start.date, start.time, 60) ?? start;
        }

        const summary = unescapeIcsText(firstProp(event, 'SUMMARY')?.value ?? '');
        const location = unescapeIcsText(firstProp(event, 'LOCATION')?.value ?? '');
        const description = unescapeIcsText(firstProp(event, 'DESCRIPTION')?.value ?? '');
        const { code, name } = splitSummary(summary);
        const kind = normalizeKind(kindFrom(location, description));

        const termStart = start.date;
        const termEnd = rule.until ?? addDays(termStart, DEFAULT_IMPORT_TERM_DAYS);
        if (!rule.until) {
            warnings.push(`${code || name || 'An event'} has no end rule; the term was assumed to run ${DEFAULT_IMPORT_TERM_DAYS} days. Check it before saving.`);
        }
        if (rule.freq && rule.freq !== 'WEEKLY') {
            warnings.push(`${code || name || 'An event'} repeats ${rule.freq.toLowerCase()}, which a timetable is not. Skipped.`);
            skipped += 1;
            continue;
        }

        courses.push({
            code,
            name: name || summary,
            room: roomFrom(location),
            faculty: facultyFrom(description),
            weekdays,
            termStart,
            termEnd: termEnd < termStart ? termStart : termEnd,
            start: start.time,
            end: end.time,
            kind,
        });
    }

    return { courses, warnings, skipped };
}

function summaryOf(event: IcsComponent): string {
    return unescapeIcsText(firstProp(event, 'SUMMARY')?.value ?? 'Untitled event');
}



function durationToMinutes(value: string): number | null {
    const m = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(value.toUpperCase());
    if (!m) return null;
    return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

/** Kind comes from the description we generate, with a location/text guess as backup. */
function kindFrom(location: string, description: string): string {
    const explicit = /kind:\s*(lecture|lab|tutorial)/i.exec(description);
    if (explicit) return explicit[1];
    const hay = `${location} ${description}`.toLowerCase();
    if (/lab|practical/.test(hay)) return 'lab';
    if (/tutorial|seminar/.test(hay)) return 'tutorial';
    return 'lecture';
}

/**
 * LOCATION carries the room alone in files we generate. The `(Lab)` suffix form
 * is still accepted so a timetable exported by an earlier build imports cleanly.
 */
function roomFrom(location: string): string {
    return location.replace(/\s*\((?:lecture|lab|tutorial)\)\s*/i, '').trim();
}

function facultyFrom(description: string): string {
    const m = /faculty:\s*([^\n]+)/i.exec(description);
    return m ? m[1].trim() : '';
}
