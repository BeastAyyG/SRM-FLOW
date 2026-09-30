import { describe, expect, it } from 'vitest';

import {
    DEMO_BANNER,
    DEMO_ENV_VAR,
    DEMO_EVENT_ID_PREFIX,
    demoConnection,
    demoCourses,
    demoRecords,
    demoSyncResult,
    demoSyncSummary,
    isDemoEventId,
    isDemoMode,
} from '@/lib/timetable/demo';
import { hasCredentialKey } from '@/lib/timetable/redact';
import { planSync, toPlannable } from '@/lib/timetable/sync-plan';
import { validateDrafts } from '@/lib/timetable/validate';
import { buildIcs } from '@/lib/timetable/ics';
import { expandFlat } from '@/lib/timetable/occurrences';
import { summarizeSyncResults } from '@/lib/timetable/sync-runner';

/**
 * Demo mode. Its job is to make the module showable with no credentials at all,
 * without ever letting a mock be mistaken for a live sync — so the labels and
 * the `demo: true` flags are the behaviour under test.
 */

describe('the flag', () => {
    it('reads a single documented env var', () => {
        expect(DEMO_ENV_VAR).toBe('NEXT_PUBLIC_DEMO_MODE');
    });

    it('is off by default', () => {
        expect(isDemoMode({})).toBe(false);
    });

    it('accepts the usual truthy spellings and nothing else', () => {
        for (const on of ['1', 'true', 'TRUE', 'on', 'yes']) expect(isDemoMode({ [DEMO_ENV_VAR]: on })).toBe(true);
        for (const off of ['0', 'false', '', 'perhaps', 'demo']) expect(isDemoMode({ [DEMO_ENV_VAR]: off })).toBe(false);
    });
});

describe('the seeded timetable', () => {
    it('is a valid timetable by the same validator the save path uses', () => {
        const validated = validateDrafts(demoCourses());
        expect(validated.errors).toEqual([]);
        expect(validated.drafts.length).toBeGreaterThan(3);
    });

    it('contains a multi-day lecture and a single-day lab, so the week view shows both shapes', () => {
        const courses = demoCourses();
        expect(courses.some((c) => c.weekdays.length > 1)).toBe(true);
        expect(courses.some((c) => c.kind === 'lab' && c.weekdays.length === 1)).toBe(true);
    });

    it('expands to real dated occurrences offline', () => {
        const occurrences = expandFlat(demoCourses(), { from: '2026-08-01', to: '2026-08-31' });
        expect(occurrences.length).toBeGreaterThan(10);
        expect(occurrences.every((o) => o.date >= '2026-08-01' && o.date <= '2026-08-31')).toBe(true);
    });

    it('produces a downloadable .ics with no credentials', () => {
        const ics = buildIcs(demoCourses().map((c) => ({ id: c.id, draft: c })), { generatedAt: '2026-08-01T00:00:00.000Z' });
        expect(ics).not.toBeNull();
        expect(ics).toContain('BEGIN:VTIMEZONE');
        expect(ics).toContain('RRULE:FREQ=WEEKLY');
    });

    it('is stamped as demo on every row, so provenance survives a reload', () => {
        expect(demoCourses().every((c) => c.source === 'demo')).toBe(true);
    });

    it('returns a copy, so a caller editing a row cannot corrupt the seed', () => {
        const first = demoCourses();
        first[0].name = 'Mutated';
        expect(demoCourses()[0].name).not.toBe('Mutated');
    });
});

describe('the simulated connection', () => {
    it('is not connected, and says it is demo', () => {
        expect(demoConnection()).toMatchObject({ connected: false, demo: true });
    });

    it('carries no token-shaped field at all', () => {
        expect(hasCredentialKey(demoConnection())).toBe(false);
    });
});

describe('the simulated sync', () => {
    const courses = demoCourses();

    it('labels every simulated result, in the message and on the summary', () => {
        const results = courses.map((c, i) => demoSyncResult(c, i, false));
        const summary = demoSyncSummary(results, '2026-08-01T00:00:00.000Z');
        expect(summary.demo).toBe(true);
        for (const result of summary.results) {
            expect(result.message.toLowerCase()).toContain('simulat');
        }
    });

    it('produces event ids that cannot be mistaken for Google ids', () => {
        const [result] = courses.map((c, i) => demoSyncResult(c, i, false));
        expect(result.eventId).toContain(DEMO_EVENT_ID_PREFIX);
        expect(isDemoEventId(result.eventId)).toBe(true);
        expect(isDemoEventId('长-random-google-looking-event-id-v3')).toBe(false);
        expect(isDemoEventId(null)).toBe(false);
    });

    it('simulates a recoverable failure rather than a perfect run', () => {
        const results = courses.map((c, i) => demoSyncResult(c, i, false));
        expect(results.some((r) => r.outcome === 'failed')).toBe(true);
        const failed = results.find((r) => r.outcome === 'failed');
        expect(failed?.message.toLowerCase()).toContain('retry');
    });

    it('reports the second pass as unchanged, mirroring real idempotency', () => {
        const again = courses.map((c, i) => demoSyncResult(c, i, true));
        const summary = demoSyncSummary(again, '2026-08-01T00:00:00.000Z');
        expect(summary.created).toBe(0);
        expect(summary.skipped).toBe(courses.length);
    });

    it('seeds records for both states of a first and second run', () => {
        expect(demoRecords(courses, false).every((r) => r.eventId === null)).toBe(true);
        expect(demoRecords(courses, true).every((r) => isDemoEventId(r.eventId) || r.eventId !== null)).toBe(true);
    });

    it('plans the same way a real timetable would, so the demo shows real counts', () => {
        const plan = planSync(courses.map(toPlannable), []);
        expect(plan.counts.create).toBe(courses.length);
    });
});

describe('the labelling that makes a mock unmistakable', () => {
    it('banner says nothing was sent to Google', () => {
        expect(DEMO_BANNER.toLowerCase()).toContain('simulated');
        expect(DEMO_BANNER.toLowerCase()).toContain('nothing was sent to google');
    });

    it('a summary assembled by the real code path still flags itself when demo', () => {
        const summary = summarizeSyncResults(
            [{ courseId: 'a', outcome: 'created', eventId: 'x', message: 'Simulated create.' }],
            { startedAt: '2026-08-01T00:00:00.000Z', demo: true },
        );
        expect(summary.demo).toBe(true);
    });

    it('a non-demo summary is not silently marked demo', () => {
        expect(summarizeSyncResults([], { startedAt: '2026-08-01T00:00:00.000Z' }).demo).toBe(false);
    });
});
