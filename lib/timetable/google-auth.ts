import { GOOGLE_AUTH_ENDPOINT, GOOGLE_SCOPES, OAUTH_STATE_TTL_SECONDS, TOKEN_SKEW_SECONDS } from './constants';
import type { Weekday } from './types';

/**
 * PURE OAuth 2.0 authorisation-code + PKCE helpers.
 *
 * No dependency, no IO: the actual `fetch` calls live in
 * `lib/timetable/server/google-oauth.ts`. Keeping URL building, state handling
 * and response mapping here is what makes "the callback rejects a missing or
 * mismatched state" a unit test instead of a live-browser test we cannot run.
 */

/** Anything wrong with an OAuth request or reply, as a student-readable line. */
export class OAuthConfigError extends Error {
    readonly code: 'missing_config' | 'invalid_redirect' | 'bad_state' | 'provider_error' | 'expired';
    readonly hint: string;

    constructor(code: OAuthConfigError['code'], message: string, hint: string) {
        super(message);
        this.name = 'OAuthConfigError';
        this.code = code;
        this.hint = hint;
    }
}

export interface OAuthPublicConfig {
    clientId: string;
    redirectUri: string;
    scopes: readonly string[];
}

/** Reads the two public env vars. The secret is never read here — only server-side. */
export function readOAuthPublicConfig(env: Record<string, string | undefined>, fallbackBase: string): OAuthPublicConfig {
    const clientId = (env.GOOGLE_CLIENT_ID ?? '').trim();
    const base = (env.NEXT_PUBLIC_BASE_URL ?? fallbackBase).replace(/\/$/, '');
    if (!clientId || looksPlaceholder(clientId)) {
        throw new OAuthConfigError(
            'missing_config',
            'Google Calendar is not configured on this deployment.',
            'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or keep using the week view and the .ics download — both work without Google.',
        );
    }
    return { clientId, redirectUri: `${base}/api/timetable/callback`, scopes: GOOGLE_SCOPES };
}

function looksPlaceholder(value: string): boolean {
    return /^(placeholder|changeme|your[-_]?client[-_]?id|xxx)/i.test(value);
}

/** `state` is single-use and unguessable; it is not a session id and carries no user data. */
export function buildState(randomHex: string): string {
    if (!/^[0-9a-f]{32,}$/i.test(randomHex)) {
        throw new OAuthConfigError('bad_state', 'Could not generate a secure state value.', 'Try connecting again.');
    }
    return randomHex.toLowerCase();
}

export interface AuthorizeUrlInput {
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    scopes?: readonly string[];
    /** Pre-fills the account picker when the student is already signed in to Google. */
    loginHint?: string;
}

/**
 * The consent handoff. `access_type=offline` + `prompt=consent` is what makes
 * Google return a `refresh_token`; without it a silent re-authorise yields an
 * access token that dies in an hour and the sync stops working silently.
 */
export function buildAuthorizeUrl(input: AuthorizeUrlInput): string {
    const { clientId, redirectUri, state, codeChallenge } = input;
    if (!clientId) throw new OAuthConfigError('missing_config', 'No OAuth client id.', 'Configure the Google OAuth client.');
    if (!redirectUri) throw new OAuthConfigError('invalid_redirect', 'No redirect URI configured.', 'Check NEXT_PUBLIC_BASE_URL.');
    if (!state) throw new OAuthConfigError('bad_state', 'No anti-CSRF state generated.', 'Try connecting again.');
    if (!codeChallenge) throw new OAuthConfigError('bad_state', 'No PKCE challenge generated.', 'Try connecting again.');

    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: (input.scopes ?? GOOGLE_SCOPES).join(' '),
        state,
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
    });
    if (input.loginHint) params.set('login_hint', input.loginHint);

    return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

/**
 * Constant-time-ish compare. `state` is a CSRF defence, not a secret store, but a
 * timing shortcut here would still be a needless weakness.
 */
export function statesMatch(received: string | null, stored: string | null): boolean {
    if (!received || !stored) return false;
    if (received.length !== stored.length) return false;
    let diff = 0;
    for (let i = 0; i < received.length; i += 1) diff |= received.charCodeAt(i) ^ stored.charCodeAt(i);
    return diff === 0;
}

export interface CallbackQuery {
    code: string | null;
    state: string | null;
    error: string | null;
    errorDescription: string | null;
}

/** Pull the four params Google may send back. Never throws on a malformed URL. */
export function readCallbackQuery(rawUrl: string | URL): CallbackQuery {
    let url: URL | null = null;
    try {
        url = typeof rawUrl === 'string' ? new URL(rawUrl, 'http://localhost') : rawUrl;
    } catch {
        url = null;
    }
    if (!url) return { code: null, state: null, error: 'invalid_request', errorDescription: null };
    return {
        code: url.searchParams.get('code'),
        state: url.searchParams.get('state'),
        error: url.searchParams.get('error'),
        errorDescription: url.searchParams.get('error_description'),
    };
}

/**
 * The gate the callback route runs before exchanging anything.
 * Order matters: a provider error means there is nothing to exchange, and a bad
 * state means the request did not originate from this browser.
 */
export function assertCallbackUsable(query: CallbackQuery, storedState: string | null): void {
    if (query.error) {
        throw new OAuthConfigError('provider_error', describeProviderError(query.error), describeProviderHint(query.error));
    }
    if (!query.code) {
        throw new OAuthConfigError('provider_error', 'Google returned no authorisation code.', 'Try connecting again, or use the .ics download.');
    }
    if (!query.state) {
        throw new OAuthConfigError('bad_state', 'The callback had no state value, so it was rejected.', 'Start the connection again from the Timetable screen.');
    }
    if (!storedState) {
        throw new OAuthConfigError('bad_state', 'That connection request has expired or was never started here.', 'Start the connection again from the Timetable screen.');
    }
    if (!statesMatch(query.state, storedState)) {
        throw new OAuthConfigError('bad_state', 'The state value did not match, so this callback was rejected.', 'Start the connection again from the Timetable screen.');
    }
}

function describeProviderError(error: string): string {
    switch (error) {
        case 'access_denied':
            return 'You chose not to grant access, so nothing was connected.';
        case 'consent_required':
            return 'Google asked for extra consent that we did not request.';
        case 'invalid_scope':
            return 'The requested calendar scope is not allowed for this OAuth client.';
        case 'server_error':
            return 'Google had a temporary error.';
        default:
            return `Google reported: ${error}.`;
    }
}

function describeProviderHint(error: string): string {
    switch (error) {
        case 'access_denied':
            return 'Your timetable is still saved here. Connect again whenever you like, or download the .ics instead.';
        case 'invalid_scope':
            return 'Check the OAuth client is configured for calendar scopes, not just contacts.';
        default:
            return 'Try again, or use the .ics download which needs no Google account.';
    }
}

/** Google's token reply, mapped to what we store. Server-only type — see `redact.ts`. */
export interface TokenReply {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
    id_token?: string;
}

/** The internal shape. Field names deliberately do not match Google's, so a raw reply cannot be spread out by accident. */
export interface StoredTokens {
    accessToken: string;
    refreshToken: string | null;
    /** Epoch ms; already pulled back by `TOKEN_SKEW_SECONDS` so we refresh before expiry. */
    expiresAtMs: number;
    scope: string;
}

export function toStoredTokens(reply: TokenReply, nowMs: number): StoredTokens {
    const expiresIn = typeof reply.expires_in === 'number' && reply.expires_in > 0 ? reply.expires_in : 3600;
    return {
        accessToken: reply.access_token,
        refreshToken: reply.refresh_token ?? null,
        expiresAtMs: nowMs + (expiresIn - TOKEN_SKEW_SECONDS) * 1000,
        scope: reply.scope ?? GOOGLE_SCOPES.join(' '),
    };
}

/** Body for the `POST /token` exchange. Plain object; the shell encodes it. */
export function tokenExchangeBody(input: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    codeVerifier: string;
}): Record<string, string> {
    return {
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: input.codeVerifier,
    };
}

/** Body for a refresh. A missing refresh token is a hard, recoverable "reconnect". */
export function tokenRefreshBody(input: { refreshToken: string; clientId: string; clientSecret: string }): Record<string, string> {
    return {
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        grant_type: 'refresh_token',
    };
}

/**
 * Is a value from the query string even shaped like our `state`?
 *
 * The callback checks this before it touches the database: a state that cannot be
 * ours is rejected without spending a redeem, and without telling the caller
 * anything about what we do store. We keep only the hash of `state`, so the real
 * mismatch check is the single-use redeem — this is the cheap front door.
 */
export function stateLooksWellFormed(state: string | null): state is string {
    return typeof state === 'string' && /^[0-9a-f]{32,}$/i.test(state);
}

/**
 * Where the callback is allowed to send the student back to.
 *
 * A request-supplied return path is an open redirect waiting to happen — Google
 * hands the browser straight back to us — so the value is not a URL at all here:
 * it must be a bare in-app path inside the timetable area, no scheme, no
 * protocol-relative `//host`, no query, no fragment. Anything else becomes `null`
 * and the caller uses the default. Kept pure so the rule is a unit test.
 */
export const DEFAULT_RETURN_PATH = '/timetable';

const RETURN_PATH_RE = /^\/timetable(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*$/;

export function safeReturnPath(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const candidate = raw.trim();
    if (!candidate || candidate.length > 200) return null;
    // Reject anything a browser could read as a new origin or a navigation trick.
    if (candidate.startsWith('//') || candidate.startsWith('/\\') || candidate.startsWith('\\')) return null;
    if (/[^\x20-\x7e]/.test(candidate)) return null;
    if (/[?#]/.test(candidate)) return null;
    // `/timetable/../admin` is still a relative path, and `new URL` resolves it to
    // somewhere we never sanctioned, so dot-segments are out even though the
    // character class would otherwise allow them.
    if (candidate.includes('..')) return null;
    if (!RETURN_PATH_RE.test(candidate)) return null;
    return candidate;
}

export function isTokenFresh(expiresAtMs: number | null, nowMs: number): boolean {
    if (!expiresAtMs) return false;
    return nowMs < expiresAtMs;
}

export function stateExpiresAtMs(nowMs: number, ttlSeconds = OAUTH_STATE_TTL_SECONDS): number {
    return nowMs + ttlSeconds * 1000;
}

export function stateHasExpired(expiresAtMs: number, nowMs: number): boolean {
    return nowMs >= expiresAtMs;
}

/** Re-exported so the UI can label the consent screen without importing constants. */
export const CONSENT_SCOPES: readonly string[] = GOOGLE_SCOPES;

/** What the consent screen must say, in the user's terms. Built here so it is testable. */
export function consentSummary(input: { calendarLabel: string; courseCount: number; weekdays: readonly Weekday[] }): string[] {
    const days = input.weekdays.length > 0 ? `${input.weekdays.length} weekday${input.weekdays.length === 1 ? '' : 's'}` : 'no days yet';
    return [
        `Calendar being written to: ${input.calendarLabel || 'your primary Google Calendar'}.`,
        `What gets created: ${input.courseCount} recurring class event${input.courseCount === 1 ? '' : 's'} covering ${days}.`,
        'Nothing else in your calendar is read, and no existing events are changed.',
        'You can disconnect at any time; disconnecting deletes exactly the events SRM FLOW created and nothing else.',
    ];
}
