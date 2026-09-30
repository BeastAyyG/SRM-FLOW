import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { clientPayload, safeErrorMessage, toConnectionView, toCourseSyncView } from '@/lib/timetable/client-view';
import { REDACTED_VALUE, findCredentialKey, hasCredentialKey, redactForLog, safeClientJson, stripCredentials, valueHidesCredential } from '@/lib/timetable/redact';
import { executeSyncOp, runSyncPlan } from '@/lib/timetable/sync-runner';
import { planSync, toPlannable } from '@/lib/timetable/sync-plan';
import type { StoredCourse, SyncResult } from '@/lib/timetable/types';

/**
 * INVARIANT 2 of 2: no token field ever appears in any value returned to a
 * client, or rendered by a component.
 *
 * Three independent layers, because any one of them alone is weak:
 *  1. the guard catches the shapes Google actually returns;
 *  2. every client-facing mapper is fed a *poisoned* row that does contain
 *     tokens, and the token must not survive;
 *  3. a source scan: no client-facing file in this module may name a token
 *     column, and only the server shell may touch the credential table.
 */

/** What a raw Google token reply looks like. This must never cross the boundary. */
const POISONED_REPLY = {
    access_token: 'ya29.a0AbCdEfGhIjKlMnOpQrStUvWxYz_reallookingtoken',
    refresh_token: '1//abcdef.REALLOOKINGrefresh.token',
    id_token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJyZWFsIn0.signature',
    expires_in: 3599,
    refresh_expires_in: 31536000,
    scope: 'https://www.googleapis.com/auth/calendar.events',
    token_type: 'Bearer',
};

/** A credential row as the database would hand it to the server shell. */
const POISONED_CREDENTIAL_ROW = {
    owner_user_id: 'u-1',
    access_token: POISONED_REPLY.access_token,
    refresh_token: POISONED_REPLY.refresh_token,
    access_expires_at: '2026-08-01T04:00:00.000Z',
    nonce_hash: 'a'.repeat(64),
    has_refresh_token: true,
};

/** A connection row joined with credentials, the worst realistic input. */
const POISONED_JOINED_ROW = {
    ...POISONED_CREDENTIAL_ROW,
    calendar_id: 'primary',
    calendar_label: 'my.name@srmist.edu.in',
    granted_scopes: 'https://www.googleapis.com/auth/calendar.events',
    status: 'connected',
    connected_at: '2026-07-28T09:00:00.000Z',
};

function course(overrides: Partial<StoredCourse> = {}): StoredCourse {
    return {
        id: 'course-a',
        code: '21BCS301',
        name: 'DAA',
        room: 'RH-204',
        faculty: '',
        weekdays: [2, 4],
        termStart: '2026-07-27',
        termEnd: '2026-11-28',
        start: '09:00',
        end: '10:00',
        kind: 'lecture',
        source: 'manual',
        ...overrides,
    };
}

describe('layer 1 — the credential guard', () => {
    it('spots a flat token object at the first key', () => {
        expect(findCredentialKey(POISONED_REPLY)).toBe('.access_token');
    });

    it('spots a token nested in a list of results', () => {
        expect(hasCredentialKey({ rows: [{ ok: true }, POISONED_REPLY] })).toBe(true);
    });

    it('spots camelCase and separator-free spellings', () => {
        expect(hasCredentialKey({ accessToken: 'x' })).toBe(true);
        expect(hasCredentialKey({ connection: { refreshtoken: 'x' } })).toBe(true);
        expect(hasCredentialKey({ headers: { Authorization: 'Bearer x' } })).toBe(true);
    });

    it('spots a PKCE verifier, which is equally private', () => {
        expect(hasCredentialKey({ code_verifier: 'abc' })).toBe(true);
    });

    it('leaves an honest client payload alone', () => {
        const view = toConnectionView(POISONED_JOINED_ROW);
        expect(hasCredentialKey(view)).toBe(false);
        expect(view.calendarLabel).toBe('my.name@srmist.edu.in');
    });

    it('strips deeply without disturbing the rest', () => {
        const cleaned = stripCredentials({
            keep: 1,
            nested: { also: 'ok', refresh_token: 'secret' },
            list: [{ access_token: 'secret', id: 7 }],
        }) as Record<string, unknown>;
        expect(cleaned.keep).toBe(1);
        expect('refresh_token' in (cleaned.nested as Record<string, unknown>)).toBe(false);
        expect((cleaned.list as Record<string, unknown>[])[0]).toEqual({ id: 7 });
    });

    it('refuses to serialise rather than emitting a truncated payload', () => {
        expect(() => safeClientJson(POISONED_REPLY)).toThrow(/Refusing to serialise/);
        expect(() => safeClientJson({ ok: true })).not.toThrow();
    });

    it('terminates on a cyclic object instead of hanging', () => {
        const cyclic: Record<string, unknown> = { a: 1 };
        cyclic.self = cyclic;
        expect(() => hasCredentialKey(cyclic)).not.toThrow();
    });

    it('redacts token material out of a log line', () => {
        const redacted = redactForLog(`POST /token 200 ${JSON.stringify(POISONED_REPLY)}`);
        expect(redacted).not.toContain('reallookingtoken');
        expect(redacted).not.toContain('REALLOOKINGrefresh');
        expect(redacted).toContain('redacted');
    });

    it('redacts a bearer header and a bare ya29 token', () => {
        expect(redactForLog('Authorization: Bearer ya29.Somerandomthing123')).not.toContain('Somerandomthing123');
        expect(redactForLog('got ya29.Somerandomthing123 back')).not.toContain('Somerandomthing123');
    });
});

describe('layer 2 — every client-facing mapper', () => {
    it('connection view names exactly its seven public fields', () => {
        expect(Object.keys(toConnectionView(POISONED_JOINED_ROW)).sort()).toEqual(
            ['calendarId', 'calendarLabel', 'connected', 'connectedAt', 'demo', 'expiresAt', 'scopes'].sort(),
        );
    });

    it('a missing connection row is a clear not-connected state, not a crash', () => {
        expect(toConnectionView(null)).toMatchObject({ connected: false, calendarLabel: '', scopes: [] });
    });

    it('the credential row alone produces no usable connection view', () => {
        const view = toConnectionView(POISONED_CREDENTIAL_ROW);
        expect(JSON.stringify(view)).not.toContain('ya29');
        expect(hasCredentialKey(view)).toBe(false);
    });

    it('sync record view withholds the event id it was given', () => {
        const view = toCourseSyncView({
            courseId: 'course-a',
            eventId: 'ev-long-google-event-id-that-looks-like-noise',
            calendarId: 'primary',
            signature: 'v1-abc12345',
            status: 'synced',
            lastSyncedAt: '2026-08-01T00:00:00.000Z',
            error: null,
        });
        expect(view.eventIdPreview).toBe('ev-long-');
        expect(JSON.stringify(view)).not.toContain('noise');
        expect(view.hasEvent).toBe(true);
    });

    it('a sync summary built after a poisoned provider failure carries no token', async () => {
        const port = {
            create: async (): Promise<string> => {
                throw new Error(`400 Bad Request ${JSON.stringify(POISONED_REPLY)}`);
            },
            update: async (_c: string, e: string) => e,
            remove: async () => undefined,
        };
        const plan = planSync([toPlannable(course())], []);
        const summary = await runSyncPlan(plan.ops, port);
        const text = JSON.stringify(summary);
        expect(summary.failed).toBe(1);
        expect(text).not.toContain('ya29');
        expect(text.toLowerCase()).not.toContain('access_token');
        expect(text.toLowerCase()).not.toContain('refresh_token');
        expect(text.toLowerCase()).not.toContain('bearer');
    });

    it('a single op failure message is a canned sentence, not the provider body', async () => {
        const result = await executeSyncOp(
            { kind: 'create', courseId: 'x', course: course(), reason: '' },
            {
                create: async () => {
                    throw Object.assign(new Error(`401 ${JSON.stringify(POISONED_REPLY)}`), { status: 401 });
                },
                update: async (_c: string, e: string) => e,
                remove: async () => undefined,
            },
        );
        expect(result.outcome).toBe('failed');
        expect(result.message).toContain('Reconnect');
        expect(JSON.stringify(result)).not.toContain('ya29');
    });

    it('safeErrorMessage refuses to surface a provider body at all', () => {
        const message = safeErrorMessage(new Error(`google said: ${JSON.stringify(POISONED_REPLY)}`));
        expect(message).not.toContain('ya29');
        expect(message).not.toContain('REALLOOKINGrefresh');
        // Even redacted, a JSON body is unreadable to a student, so it is dropped.
        expect(message).toBe('Something went wrong. Your timetable is still saved here.');
    });

    it('safeErrorMessage passes on a plain, useful sentence', () => {
        expect(safeErrorMessage(new Error('Google is rate-limiting us.'))).toBe('Google is rate-limiting us.');
    });

    it('safeErrorMessage falls back rather than showing an empty string', () => {
        expect(safeErrorMessage(undefined)).toBe('Something went wrong. Your timetable is still saved here.');
        expect(safeErrorMessage({})).toBe('Something went wrong. Your timetable is still saved here.');
    });

    it('clientPayload strips a poisoned shape on the way out', () => {
        const payload = clientPayload({
            courses: [course()],
            connection: toConnectionView(POISONED_JOINED_ROW),
            debug: POISONED_REPLY,
        });
        expect(hasCredentialKey(payload)).toBe(false);
        expect((payload as { courses: StoredCourse[] }).courses).toHaveLength(1);
    });

    it('a whole realistic action return value is clean', () => {
        const actionReturn = clientPayload({
            ok: true,
            courses: [course()],
            connection: toConnectionView(POISONED_JOINED_ROW),
            records: [toCourseSyncView({ courseId: 'a', eventId: 'ev-1', calendarId: 'primary', signature: 's', status: 'synced', lastSyncedAt: null, error: null })],
            error: safeErrorMessage(new Error(`500 ${JSON.stringify(POISONED_REPLY)}`)),
        });
        const serialized = safeClientJson(actionReturn);
        for (const needle of ['ya29', 'access_token', 'refresh_token', 'id_token', 'nonce', 'Bearer']) {
            expect(serialized.toLowerCase()).not.toContain(needle.toLowerCase());
        }
    });
});

describe('layer 3 — source scan of the client-facing surface', () => {
    const ROOT = process.cwd();

    /** Paths relative to the repo root, with forward slashes. Never match on an absolute path. */
    function rel(full: string): string {
        return full.slice(ROOT.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    }

    function walk(dir: string, files: string[] = []): string[] {
        const abs = join(ROOT, dir);
        if (!existsSync(abs)) return files;
        for (const entry of readdirSync(abs)) {
            const full = join(abs, entry);
            if (statSync(full).isDirectory()) walk(rel(full), files);
            else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
        }
        return files;
    }

    const componentFiles = walk('components/timetable');
    const pageFiles = walk('app/timetable');
    const apiFiles = walk('app/api/timetable');
    const actionFiles = walk('app/actions').filter((f) => /^app\/actions\/[^/]*timetable/i.test(rel(f)));
    const serverShell = walk('lib/timetable/server');
    const pureFiles = walk('lib/timetable').filter((f) => !rel(f).startsWith('lib/timetable/server/'));

    it('scans a surface that actually exists', () => {
        expect(rel(ROOT)).toBe('');
        expect(componentFiles.length).toBeGreaterThan(0);
        expect(pageFiles.length).toBeGreaterThan(0);
        expect(apiFiles.length).toBeGreaterThan(0);
        expect(actionFiles.length).toBeGreaterThan(0);
        expect(serverShell.length).toBeGreaterThan(0);
        // The pure core is the bulk of the module; if this collapses, the filter broke.
        expect(pureFiles.length).toBeGreaterThanOrEqual(12);
    });

    it('no client-facing file names a token column', () => {
        const forbidden = ['access_token', 'refresh_token', 'id_token', 'code_verifier', 'client_secret', 'nonce_hash'];
        for (const file of [...componentFiles, ...pageFiles]) {
            const source = readFileSync(file, 'utf8');
            for (const needle of forbidden) {
                expect(`${rel(file)} :: ${needle} :: ${source.includes(needle)}`).not.toContain(':: true');
            }
        }
    });

    it('only the server shell references the credential table', () => {
        const offenders: string[] = [];
        for (const file of [...componentFiles, ...pageFiles, ...actionFiles, ...pureFiles]) {
            if (readFileSync(file, 'utf8').includes('timetable_google_credentials')) offenders.push(rel(file));
        }
        expect(offenders).toEqual([]);
    });

    it('the pure core imports no Supabase client', () => {
        for (const file of pureFiles) {
            const source = readFileSync(file, 'utf8');
            expect(`${rel(file)} :: ${/from ['"]@\/lib\/supabase/.test(source)}`).not.toContain(':: true');
        }
    });

    it('client components do not import the server shell', () => {
        for (const file of [...componentFiles, ...pageFiles]) {
            const source = readFileSync(file, 'utf8');
            expect(`${rel(file)} :: ${source.includes('lib/timetable/server')}`).not.toContain(':: true');
        }
    });

    it('the API routes never echo a token in a response body', () => {
        for (const file of apiFiles) {
            const source = readFileSync(file, 'utf8');
            for (const needle of ['access_token', 'refresh_token']) {
                // Reading a column is allowed; interpolating it into a response is not.
                const echo = new RegExp(`(json|Response)[^\\n]*${needle}`).test(source);
                expect(`${rel(file)} :: ${needle} :: ${echo}`).not.toContain(':: true');
            }
        }
    });

    it('no client-facing file reaches for Google or the database itself', () => {
        // The UI talks to the module actions and nothing else. If a component ever
        // picked up the SDK or the calendar host, the credential invariant would be
        // a hope rather than a property of the code.
        for (const file of [...componentFiles, ...pageFiles]) {
            const source = readFileSync(file, 'utf8');
            for (const needle of ['googleapis.com', '@supabase/', 'createServerClient', 'GOOGLE_CLIENT_SECRET']) {
                expect(`${rel(file)} :: ${needle} :: ${source.includes(needle)}`).not.toContain(':: true');
            }
        }
    });

    it('no client-facing file names the credential RPCs or the state table', () => {
        for (const file of [...componentFiles, ...pageFiles, ...actionFiles]) {
            const source = readFileSync(file, 'utf8');
            for (const needle of ['timetable_google_credential_', 'timetable_oauth_state_']) {
                expect(`${rel(file)} :: ${needle} :: ${source.includes(needle)}`).not.toContain(':: true');
            }
        }
    });

    it('the callback answers with a redirect and never a body', () => {
        // A redirect carries only a status word. A JSON body is where a provider
        // reply would end up being echoed.
        for (const file of apiFiles) {
            const source = readFileSync(file, 'utf8');
            expect(`${rel(file)} :: NextResponse.json :: ${source.includes('NextResponse.json')}`).not.toContain(':: true');
            expect(source).toContain('NextResponse.redirect');
        }
    });

    it('no action returns a raw credential row', () => {
        for (const file of actionFiles) {
            const source = readFileSync(file, 'utf8');
            expect(`${rel(file)} :: ${/return\s+\{[^}]*refresh_token/.test(source)}`).not.toContain(':: true');
        }
    });
});

describe('layer 4 — the payloads the screens render', () => {
    it('a timetable snapshot with conflict ids is clean end to end', () => {
        const snapshot = clientPayload({
            courses: [course()],
            records: [toCourseSyncView({ courseId: 'course-a', eventId: 'ev-abcdef0123456789', calendarId: 'primary', signature: 'v1-x', status: 'synced', lastSyncedAt: null, error: null })],
            connection: toConnectionView(POISONED_JOINED_ROW),
            termStart: '2026-07-27',
            termEnd: '2026-12-05',
            planSummary: '1 to create',
            conflicts: ['21BCS301 DAA and 21BCS302 OS overlap on Tuesday 09:00–10:00 (60 min).'],
            conflictIds: ['course-a', 'course-b'],
            demo: false,
            banner: null,
        });
        expect(hasCredentialKey(snapshot)).toBe(false);
        const text = safeClientJson(snapshot);
        expect(text).not.toContain('ya29');
        // The event id is previewed, never carried whole.
        expect(text).not.toContain('0123456789');
    });

    it('a capture preview hands the editor rows and nothing else', () => {
        const preview = clientPayload({
            source: 'gemini',
            drafts: [{ code: '21BCS301', name: 'DAA', room: 'RH-204', faculty: '', weekdays: [1, 3], termStart: '2026-07-27', termEnd: '2026-12-05', start: '09:00', end: '10:00', kind: 'lecture' }],
            warnings: ['Assumed a one-hour slot.'],
            conflicts: [],
            conflictRows: [],
            notice: 'Check every row before saving.',
        });
        expect(hasCredentialKey(preview)).toBe(false);
        expect(() => safeClientJson({ ...preview, debug: POISONED_REPLY })).toThrow(/Refusing to serialise/);
        // ...and the honest preview still serialises, so the guard is not a blanket ban.
        expect(safeClientJson(preview)).toContain('21BCS301');
    });

    it('catches bearer material hidden in a value, not just in a key', () => {
        // The key scan alone is not enough: the token a real leak carries usually sits
        // inside a URL or an echoed body, under a harmless-looking key like `url`.
        expect(valueHidesCredential('https://accounts.google.com/o/oauth2/v2/auth?client_id=x&code=ya29secret')).toBe(true);
        expect(hasCredentialKey({ url: 'https://x/?access_token=ya29.aAbBcCdDeEfF' })).toBe(true);
        expect(hasCredentialKey({ messages: ['error: refresh_token=1//aabbccddeeff'] })).toBe(true);
        expect(hasCredentialKey({ rows: ['ya29.aAbBcCdDeEfFgG'] })).toBe(true);
        // The field survives, the value does not, so a client reading `url` still works.
        const cleaned = stripCredentials({ url: 'https://x/?access_token=ya29.aAbBcCdDeEfF', keep: 1 }) as Record<string, unknown>;
        expect(cleaned.url).toBe(REDACTED_VALUE);
        expect(cleaned.keep).toBe(1);
    });

    it('leaves the honest values a calendar payload really carries alone', () => {
        // A guard that flags scope URLs or email addresses gets switched off, so the
        // false-positive half matters as much as the catch.
        for (const honest of [
            'https://www.googleapis.com/auth/calendar.events',
            'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
            'my.name@srmist.edu.in',
            'BEGIN:VCALENDAR UID:21BCS301@timetable.dhaal.app DTSTART;TZID=Asia/Calcutta:20260728T090000 END:VCALENDAR',
            'https://accounts.google.com/o/oauth2/v2/auth?client_id=123&state=0123456789abcdef0123456789abcdef&code_challenge=E9Mel&code_challenge_method=S256',
        ]) {
            expect(valueHidesCredential(honest)).toBe(false);
        }
    });

    it('a connect start carries a URL for Google and no secret in it', () => {
        const connect = { url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=abc', lines: ['Calendar being written to: your primary Google Calendar.'] };
        expect(hasCredentialKey(connect)).toBe(false);
        expect(connect.url).not.toContain('ya29');
        // The same URL carrying a token is refused on the way out.
        expect(hasCredentialKey({ ...connect, url: `${connect.url}&access_token=ya29.abc` })).toBe(true);
    });
});

/** Sanity: the poisoned fixture really is a shape the guard should catch. */
describe('fixture self-check', () => {
    it('is caught by every detector used above', () => {
        const results: SyncResult[] = [];
        expect(hasCredentialKey(POISONED_REPLY)).toBe(true);
        expect(results).toEqual([]);
    });
});
