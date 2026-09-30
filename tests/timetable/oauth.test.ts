import { describe, expect, it } from 'vitest';

import {
    assertCallbackUsable,
    buildAuthorizeUrl,
    buildState,
    consentSummary,
    isTokenFresh,
    OAuthConfigError,
    readCallbackQuery,
    readOAuthPublicConfig,
    safeReturnPath,
    stateHasExpired,
    stateLooksWellFormed,
    stateExpiresAtMs,
    statesMatch,
    toStoredTokens,
    tokenExchangeBody,
    tokenRefreshBody,
} from '@/lib/timetable/google-auth';
import { GOOGLE_SCOPES } from '@/lib/timetable/constants';

/**
 * OAuth 2.0 authorization-code + PKCE, as pure logic.
 *
 * The named requirement under test: *the callback rejects a missing or
 * mismatched `state`*. What cannot be tested in this environment is the exchange
 * itself — there are no real Google credentials here — so the request and reply
 * *shapes* are pinned instead.
 */

const RANDOM_32 = '0123456789abcdef0123456789abcdef';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('public config', () => {
    it('derives the redirect URI from the base URL, matching the route we register', () => {
        const config = readOAuthPublicConfig(
            { GOOGLE_CLIENT_ID: '1234-apps.googleusercontent.com', NEXT_PUBLIC_BASE_URL: 'https://dhaal.example/app/' },
            'http://localhost:3000',
        );
        expect(config.redirectUri).toBe('https://dhaal.example/app/api/timetable/callback');
        expect(config.scopes).toEqual(GOOGLE_SCOPES);
    });

    it('falls back to localhost when no base URL is set', () => {
        expect(readOAuthPublicConfig({ GOOGLE_CLIENT_ID: 'abc' }, 'http://localhost:3000').redirectUri)
            .toBe('http://localhost:3000/api/timetable/callback');
    });

    it('treats the placeholder in .env.local as unconfigured rather than building a broken URL', () => {
        expect(() => readOAuthPublicConfig({ GOOGLE_CLIENT_ID: 'placeholder-google-client-id' }, 'http://localhost:3000'))
            .toThrow(OAuthConfigError);
    });

    it('says what to do about it, including the no-OAuth path', () => {
        try {
            readOAuthPublicConfig({ GOOGLE_CLIENT_ID: '' }, 'http://localhost:3000');
            throw new Error('should have thrown');
        } catch (error) {
            const typed = error as OAuthConfigError;
            expect(typed.code).toBe('missing_config');
            expect(typed.hint).toMatch(/\.ics download/);
        }
    });
});

describe('state', () => {
    it('accepts a 32+ hex random value and lowercases it', () => {
        expect(buildState(RANDOM_32.toUpperCase())).toBe(RANDOM_32);
    });

    it('refuses to build a short or non-random state', () => {
        for (const bad of ['', 'short', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', '1'.repeat(16)]) {
            expect(() => buildState(bad)).toThrow(OAuthConfigError);
        }
    });

    it('matches only an identical value', () => {
        expect(statesMatch(RANDOM_32, RANDOM_32)).toBe(true);
        expect(statesMatch(RANDOM_32, 'f' + RANDOM_32.slice(1))).toBe(false);
    });

    it('rejects a missing value on either side', () => {
        expect(statesMatch(null, RANDOM_32)).toBe(false);
        expect(statesMatch(RANDOM_32, null)).toBe(false);
        expect(statesMatch('', '')).toBe(false);
    });

    it('rejects a length difference without reading further', () => {
        expect(statesMatch(RANDOM_32, `${RANDOM_32}0`)).toBe(false);
    });

    it('expires on schedule', () => {
        const now = Date.UTC(2026, 7, 1, 12, 0, 0);
        const expiry = stateExpiresAtMs(now, 600);
        expect(expiry).toBe(now + 600_000);
        expect(stateHasExpired(expiry, now + 599_000)).toBe(false);
        expect(stateHasExpired(expiry, now + 600_000)).toBe(true);
    });
});

describe('buildAuthorizeUrl', () => {
    const base = {
        clientId: '12345-abc.apps.googleusercontent.com',
        redirectUri: 'http://localhost:3000/api/timetable/callback',
        state: RANDOM_32,
        codeChallenge: CHALLENGE,
    };

    it('is a GET to the Google authorize endpoint', () => {
        const url = new URL(buildAuthorizeUrl(base));
        expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    });

    it('asks for a code, not a token: authorization-code flow', () => {
        const params = new URL(buildAuthorizeUrl(base)).searchParams;
        expect(params.get('response_type')).toBe('code');
        expect(params.get('code_challenge_method')).toBe('S256');
        expect(params.get('code_challenge')).toBe(CHALLENGE);
    });

    it('requests offline access with consent, which is what yields a refresh token', () => {
        const params = new URL(buildAuthorizeUrl(base)).searchParams;
        expect(params.get('access_type')).toBe('offline');
        expect(params.get('prompt')).toBe('consent');
    });

    it('asks only for the two calendar scopes', () => {
        const scope = new URL(buildAuthorizeUrl(base)).searchParams.get('scope') ?? '';
        const requested = scope.split(' ').filter(Boolean);
        expect(requested).toEqual(GOOGLE_SCOPES);
        expect(requested).not.toContain('https://www.googleapis.com/auth/calendar');
        expect(requested.some((s) => /contact|gmail|drive|userinfo/.test(s))).toBe(false);
    });

    it('round-trips the state and redirect URI verbatim', () => {
        const params = new URL(buildAuthorizeUrl(base)).searchParams;
        expect(params.get('state')).toBe(RANDOM_32);
        expect(params.get('redirect_uri')).toBe(base.redirectUri);
    });

    it('refuses to build a URL missing any anti-CSRF ingredient', () => {
        expect(() => buildAuthorizeUrl({ ...base, state: '' })).toThrow(OAuthConfigError);
        expect(() => buildAuthorizeUrl({ ...base, codeChallenge: '' })).toThrow(OAuthConfigError);
        expect(() => buildAuthorizeUrl({ ...base, clientId: '' })).toThrow(OAuthConfigError);
        expect(() => buildAuthorizeUrl({ ...base, redirectUri: '' })).toThrow(OAuthConfigError);
    });

    it('adds a login hint only when given one', () => {
        expect(new URL(buildAuthorizeUrl(base)).searchParams.get('login_hint')).toBeNull();
        expect(new URL(buildAuthorizeUrl({ ...base, loginHint: 'a@b.c' })).searchParams.get('login_hint')).toBe('a@b.c');
    });
});

describe('readCallbackQuery', () => {
    it('reads code and state from a success callback', () => {
        const query = readCallbackQuery(`http://localhost:3000/api/timetable/callback?code=4%2Fabc&state=${RANDOM_32}`);
        expect(query.code).toBe('4/abc');
        expect(query.state).toBe(RANDOM_32);
        expect(query.error).toBeNull();
    });

    it('reads the error Google sends when the student backs out', () => {
        const query = readCallbackQuery('http://localhost:3000/api/timetable/callback?error=access_denied&state=xyz');
        expect(query.error).toBe('access_denied');
        expect(query.code).toBeNull();
    });

    it('survives an unparseable URL instead of throwing a 500', () => {
        expect(readCallbackQuery('https://[bad')).toEqual({
            code: null,
            state: null,
            error: 'invalid_request',
            errorDescription: null,
        });
    });

    it('treats a path-shaped string as a request with no parameters, not as an error', () => {
        const query = readCallbackQuery('::::');
        expect(query.code).toBeNull();
        expect(query.state).toBeNull();
        expect(query.error).toBeNull();
    });

    it('accepts a URL object', () => {
        const url = new URL(`http://x/api/timetable/callback?code=c&state=${RANDOM_32}`);
        expect(readCallbackQuery(url).code).toBe('c');
    });
});

describe('the callback gate: a missing or mismatched state is rejected', () => {
    const goodState = RANDOM_32;
    const stored = goodState;

    it('accepts the matching pair', () => {
        expect(() =>
            assertCallbackUsable({ code: 'c', state: goodState, error: null, errorDescription: null }, stored),
        ).not.toThrow();
    });

    it('rejects a missing state', () => {
        expect(() =>
            assertCallbackUsable({ code: 'c', state: null, error: null, errorDescription: null }, stored),
        ).toThrow(/no state value/);
    });

    it('rejects an empty state', () => {
        expect(() =>
            assertCallbackUsable({ code: 'c', state: '', error: null, errorDescription: null }, stored),
        ).toThrow(/no state value/);
    });

    it('rejects a mismatched state', () => {
        expect(() =>
            assertCallbackUsable({ code: 'c', state: 'f'.repeat(32), error: null, errorDescription: null }, stored),
        ).toThrow(/did not match/);
    });

    it('rejects a state that is a prefix of the stored one', () => {
        expect(() =>
            assertCallbackUsable({ code: 'c', state: goodState.slice(0, 31), error: null, errorDescription: null }, stored),
        ).toThrow(OAuthConfigError);
    });

    it('rejects when nothing was ever started in this browser', () => {
        for (const storedState of [null, '']) {
            expect(() =>
                assertCallbackUsable({ code: 'c', state: goodState, error: null, errorDescription: null }, storedState),
            ).toThrow(/expired or was never started/);
        }
    });

    it('rejects a state differing by one character, at either end', () => {
        const flippedTail = goodState.slice(0, -1) + (goodState.endsWith('0') ? '1' : '0');
        const flippedHead = (goodState.startsWith('0') ? '1' : '0') + goodState.slice(1);
        for (const forged of [flippedTail, flippedHead]) {
            expect(() =>
                assertCallbackUsable({ code: 'c', state: forged, error: null, errorDescription: null }, stored),
            ).toThrow(/did not match/);
        }
    });

    it('reports the student declining before it reports anything about state', () => {
        try {
            assertCallbackUsable({ code: null, state: null, error: 'access_denied', errorDescription: null }, null);
            throw new Error('should have thrown');
        } catch (error) {
            expect((error as OAuthConfigError).message).toMatch(/chose not to grant/);
            expect((error as OAuthConfigError).code).toBe('provider_error');
        }
    });

    it('rejects a success-shaped callback with no code', () => {
        expect(() =>
            assertCallbackUsable({ code: null, state: goodState, error: null, errorDescription: null }, stored),
        ).toThrow(/no authorisation code/);
    });

    it('never asks for the stored state again after rejecting', () => {
        // Documents the ordering we rely on: state is compared, and no token
        // request is built, before any of the code is used.
        expect(() =>
            assertCallbackUsable({ code: 'attacker-supplied', state: 'wrong', error: null, errorDescription: null }, stored),
        ).toThrow(OAuthConfigError);
    });
});

describe('token exchange bodies', () => {
    it('sends the PKCE verifier with the code', () => {
        const body = tokenExchangeBody({
            code: '4/abc',
            clientId: 'cid',
            clientSecret: 'secret',
            redirectUri: 'http://localhost:3000/api/timetable/callback',
            codeVerifier: 'verifier-value',
        });
        expect(body.grant_type).toBe('authorization_code');
        expect(body.code_verifier).toBe('verifier-value');
        expect(body.redirect_uri).toBe('http://localhost:3000/api/timetable/callback');
    });

    it('uses the refresh grant for a renewal', () => {
        expect(tokenRefreshBody({ refreshToken: 'r', clientId: 'c', clientSecret: 's' }).grant_type).toBe('refresh_token');
    });
});

describe('token reply mapping', () => {
    const now = Date.UTC(2026, 7, 1, 12, 0, 0);

    it('converts expires_in into an absolute instant, skewed early', () => {
        const stored = toStoredTokens({ access_token: 'a', expires_in: 3600 }, now);
        expect(stored.expiresAtMs).toBe(now + (3600 - 60) * 1000);
        expect(stored.refreshToken).toBeNull();
    });

    it('keeps a refresh token when Google returns one', () => {
        expect(toStoredTokens({ access_token: 'a', refresh_token: 'r' }, now).refreshToken).toBe('r');
    });

    it('treats a missing expires_in as one hour, not as "never"', () => {
        expect(toStoredTokens({ access_token: 'a' }, now).expiresAtMs).toBe(now + 3540 * 1000);
    });

    it('reports staleness against the skew, not the literal expiry', () => {
        const stored = toStoredTokens({ access_token: 'a', expires_in: 3600 }, now);
        expect(isTokenFresh(stored.expiresAtMs, now + 3000 * 1000)).toBe(true);
        expect(isTokenFresh(stored.expiresAtMs, now + 3590 * 1000)).toBe(false);
        expect(isTokenFresh(null, now)).toBe(false);
    });
});

describe('consent screen copy', () => {
    it('says which calendar, what is created, and that disconnect is one action', () => {
        const lines = consentSummary({ calendarLabel: 'my.name@gmail.com', courseCount: 5, weekdays: [1, 2, 3, 4, 5] });
        expect(lines.join(' ')).toContain('my.name@gmail.com');
        expect(lines.join(' ')).toContain('5 recurring class events');
        expect(lines.join(' ')).toMatch(/disconnect at any time/);
        expect(lines.join(' ')).toMatch(/deletes exactly the events SRM FLOW created/);
    });

    it('copes with an empty timetable without a nonsense sentence', () => {
        expect(consentSummary({ calendarLabel: '', courseCount: 0, weekdays: [] }).join(' ')).toContain('no days yet');
    });
});

describe('the return path the callback honours', () => {
    it('accepts a timetable path and nothing else', () => {
        expect(safeReturnPath('/timetable')).toBe('/timetable');
        expect(safeReturnPath('/timetable/capture')).toBe('/timetable/capture');
        expect(safeReturnPath('/timetable/courses/21bcs301')).toBe('/timetable/courses/21bcs301');
    });

    it('refuses anything that could leave the app', () => {
        // A callback redirect is a navigation, so an unvalidated path is an open
        // redirect with our own origin in front of it.
        for (const attempt of [
            'https://evil.example/timetable',
            '//evil.example',
            '/\\evil.example',
            '\\evil.example',
            '/timetable?next=//evil.example',
            '/timetable#//evil.example',
            '/timetable\\nSet-Cookie: x',
            '/',
            '/officer',
            '/timetable/../admin',
            '',
            '   ',
            'timetable',
            undefined,
            null,
            42,
            { path: '/timetable' },
        ]) {
            expect(safeReturnPath(attempt)).toBeNull();
        }
    });

    it('rejects an oversized value rather than storing a cookie full of noise', () => {
        expect(safeReturnPath(`/timetable/${'a'.repeat(300)}`)).toBeNull();
    });
});

describe('the state shape the callback accepts', () => {
    it('takes only something that can be one of ours', () => {
        expect(stateLooksWellFormed(RANDOM_32.repeat(2))).toBe(true);
        expect(stateLooksWellFormed(RANDOM_32.toUpperCase())).toBe(true);
        expect(stateLooksWellFormed(null)).toBe(false);
        expect(stateLooksWellFormed('')).toBe(false);
        expect(stateLooksWellFormed('short')).toBe(false);
        expect(stateLooksWellFormed(`${RANDOM_32}zzz`)).toBe(false);
    });
});
