import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The OAuth callback route, as a decision table.
 *
 * There are no Google credentials in this environment, so no exchange can be
 * performed for real and no event can be created. What *can* be proved is the part
 * the brief calls a hard rule: a callback with no `state`, a malformed `state`, a
 * state the database does not accept, or a provider error never reaches the point
 * of storing a token, and nothing that leaves the route carries credential
 * material. The IO shells are replaced with spies precisely so the assertions are
 * about ordering, not about Google.
 */

const sessionRequire = vi.fn();
const storeTokens = vi.fn();
const completeAuthorization = vi.fn();
const readPrimaryCalendar = vi.fn();
const upsertConnection = vi.fn();
const readReturnPath = vi.fn();
const clearReturnPath = vi.fn();

vi.mock('@/lib/timetable/server/session', () => ({
    requireSession: () => sessionRequire(),
    readReturnPath: () => readReturnPath(),
    clearReturnPath: () => clearReturnPath(),
    SessionUnavailableError: class SessionUnavailableError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    },
}));

vi.mock('@/lib/timetable/server/google-oauth', () => ({
    completeAuthorization: (...args: unknown[]) => completeAuthorization(...args),
    storeTokens: (...args: unknown[]) => storeTokens(...args),
}));

vi.mock('@/lib/timetable/server/google-calendar', () => ({
    readPrimaryCalendar: (...args: unknown[]) => readPrimaryCalendar(...args),
}));

vi.mock('@/lib/timetable/server/repository', () => ({
    upsertConnection: (...args: unknown[]) => upsertConnection(...args),
}));

const VALID_STATE = '0123456789abcdef0123456789abcdef0123456789abcdef';

function requestWith(query: string): NextRequest {
    return new NextRequest(`http://localhost:3000/api/timetable/callback${query}`);
}

async function handle(query: string) {
    const { GET } = await import('@/app/api/timetable/callback/route');
    return GET(requestWith(query));
}

function locationOf(response: { headers: { get(name: string): string | null } }): string {
    return response.headers.get('location') ?? '';
}

beforeEach(() => {
    // Each test asks "was this called at all?", so the history has to start empty
    // as well as the module graph.
    vi.clearAllMocks();
    vi.resetModules();
    sessionRequire.mockResolvedValue({ supabase: {} as never, userId: 'u-1' });
    readReturnPath.mockResolvedValue('/timetable');
    clearReturnPath.mockResolvedValue(undefined);
    completeAuthorization.mockResolvedValue({
        tokens: { accessToken: 'ya29.secret', refreshToken: 'secret-refresh', expiresAtMs: 1, scope: 'calendar.events' },
        nonce: 'nonce-value',
    });
    storeTokens.mockResolvedValue(undefined);
    readPrimaryCalendar.mockResolvedValue({ id: 'primary', label: 'me@srmist.edu.in', timeZone: 'Asia/Calcutta' });
    upsertConnection.mockResolvedValue(undefined);
});

describe('the state gate', () => {
    it('rejects a callback with no state without exchanging anything', async () => {
        const response = await handle('?code=abc');
        expect(locationOf(response)).toContain('tt=state');
        expect(completeAuthorization).not.toHaveBeenCalled();
        expect(storeTokens).not.toHaveBeenCalled();
    });

    it('rejects a state that is not ours to recognise, without touching the database', async () => {
        const response = await handle('?code=abc&state=not-hex-at-all');
        expect(locationOf(response)).toContain('tt=state');
        expect(completeAuthorization).not.toHaveBeenCalled();
    });

    it('rejects an empty state', async () => {
        expect(locationOf(await handle('?code=abc&state='))).toContain('tt=state');
        expect(completeAuthorization).not.toHaveBeenCalled();
    });

    it('rejects a state the single-use redeem will not accept, and stores nothing', async () => {
        completeAuthorization.mockRejectedValue(new Error('The state value did not match, so this callback was rejected. Start the connection again.'));
        const response = await handle(`?code=abc&state=${VALID_STATE}`);
        expect(locationOf(response)).toContain('tt=failed');
        expect(storeTokens).not.toHaveBeenCalled();
        expect(upsertConnection).not.toHaveBeenCalled();
    });

    it('rejects a provider error before anything else, and names a decline differently', async () => {
        expect(locationOf(await handle(`?error=access_denied&state=${VALID_STATE}`))).toContain('tt=denied');
        expect(locationOf(await handle(`?error=consent_required&state=${VALID_STATE}`))).toContain('tt=failed');
        expect(completeAuthorization).not.toHaveBeenCalled();
    });

    it('rejects a callback with no code', async () => {
        expect(locationOf(await handle(`?state=${VALID_STATE}`))).toContain('tt=failed');
    });
});

describe('a callback that passes the gate', () => {
    it('exchanges, stores, records the real calendar and returns to the saved path', async () => {
        readReturnPath.mockResolvedValue('/timetable/capture');
        const response = await handle(`?code=the-code&state=${VALID_STATE}`);

        expect(completeAuthorization).toHaveBeenCalledWith(
            expect.anything(),
            { code: 'the-code', state: VALID_STATE },
        );
        expect(storeTokens).toHaveBeenCalled();
        expect(upsertConnection).toHaveBeenCalledWith(expect.anything(), 'u-1', {
            calendarId: 'primary',
            calendarLabel: 'me@srmist.edu.in',
            grantedScopes: 'calendar.events',
        });
        expect(locationOf(response)).toBe('http://localhost:3000/timetable/capture?tt=connected');
        expect(clearReturnPath).toHaveBeenCalled();
    });

    it('still reports a connection when the calendar list could not be read, and says nothing more', async () => {
        readPrimaryCalendar.mockRejectedValue(new Error('403 {"error":{"message":"AuthorizationInvalid"}}'));
        const response = await handle(`?code=the-code&state=${VALID_STATE}`);
        expect(locationOf(response)).toContain('tt=connected');
        expect(upsertConnection).toHaveBeenCalledWith(expect.anything(), 'u-1', {
            calendarId: 'primary',
            calendarLabel: '',
            grantedScopes: 'calendar.events',
        });
    });

    it('sends an anonymous callback to sign in rather than creating an orphaned connection', async () => {
        const { SessionUnavailableError } = await import('@/lib/timetable/server/session');
        sessionRequire.mockRejectedValue(new SessionUnavailableError('no_session', 'no session'));
        const response = await handle(`?code=the-code&state=${VALID_STATE}`);
        expect(locationOf(response)).toContain('/login');
        expect(completeAuthorization).not.toHaveBeenCalled();
    });

    it('carries no credential material in the redirect it returns', async () => {
        const response = await handle(`?code=the-code&state=${VALID_STATE}`);
        const location = locationOf(response);
        for (const needle of ['ya29', 'secret', 'access_token', 'refresh_token', 'nonce', 'Bearer', 'the-code']) {
            expect(location.toLowerCase()).not.toContain(needle.toLowerCase());
        }
    });
});
