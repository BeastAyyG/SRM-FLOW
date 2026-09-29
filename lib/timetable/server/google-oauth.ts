import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import { GOOGLE_REVOKE_ENDPOINT, GOOGLE_TOKEN_ENDPOINT } from '../constants';
import {
    buildAuthorizeUrl,
    readOAuthPublicConfig,
    toStoredTokens,
    tokenExchangeBody,
    tokenRefreshBody,
    type StoredTokens,
    type TokenReply,
} from '../google-auth';
import { base64UrlFromBytes, verifierFromRandomBytes, type Sha256 } from '../pkce';
import { redactForLog } from '../redact';
import { safeErrorMessage } from '../client-view';
import { createCredentialNonce, readCredentialNonce, writeCredentialNonce } from './session';

/**
 * IO SHELL — the Google OAuth 2.0 authorization-code + PKCE exchange.
 *
 * Plain `fetch`, no library, no new dependency. Everything that returns from
 * here is either a redirect URL or a `StoredTokens` object that only this
 * directory may hold; the caller's next move is to hand it to
 * `storeTokens()`, which puts it in the database behind the definer functions.
 *
 * Nothing in this file logs a token: `redactForLog` is applied to every provider
 * message that could ever reach a console.
 */

const FETCH_TIMEOUT_MS = 10_000;
const PKCE_VERIFIER_BYTES = 48;

const sha256: Sha256 = async (text: string) => new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

export interface AuthorizeStart {
    url: string;
    nonce: string;
}

/**
 * Step 1: mint state + verifier, pin them server-side, and hand back the URL to
 * redirect to. The state row is keyed to this user, so a callback from another
 * session cannot redeem it even if it guessed the value.
 */
export async function startAuthorization(
    supabase: SupabaseClient,
    userId: string,
    env: Record<string, string | undefined> = process.env,
): Promise<AuthorizeStart> {
    const config = readOAuthPublicConfig(env, 'http://localhost:3000');

    const state = randomBytes(32).toString('hex');
    const verifier = verifierFromRandomBytes(Array.from(randomBytes(PKCE_VERIFIER_BYTES)));
    const challenge = base64UrlFromBytes(Array.from(await sha256(verifier)));

    const stateHash = createHash('sha256').update(state, 'utf8').digest('hex');

    const { data, error } = await supabase.rpc('timetable_oauth_state_begin', {
        p_owner: userId,
        p_state_hash: stateHash,
        p_code_verifier: verifier,
        p_redirect_uri: config.redirectUri,
        p_ttl_seconds: 600,
    });
    if (error || !data) {
        throw new Error(`Could not start the Google connection: ${redactForLog(error?.message ?? 'state rejected')}`);
    }

    // The nonce for the credential row is minted at the moment access is granted,
    // but the cookie is written here so the whole consent round-trip is one
    // session's business.
    const existingNonce = await readCredentialNonce();
    const nonce = existingNonce ?? createCredentialNonce();
    await writeCredentialNonce(nonce);

    return {
        url: buildAuthorizeUrl({
            clientId: config.clientId,
            redirectUri: config.redirectUri,
            state,
            codeChallenge: challenge,
        }),
        nonce,
    };
}

/**
 * Step 2: redeem the state (single use) and exchange the code for tokens.
 *
 * The state row is what makes this safe: `timetable_oauth_state_redeem` matches
 * the hash, checks expiry, checks the owner against the caller's session and
 * consumes the row, all in one statement. A second callback with the same state
 * gets NULL, and this function throws.
 */
export async function completeAuthorization(
    supabase: SupabaseClient,
    input: { code: string; state: string },
): Promise<{ tokens: StoredTokens; nonce: string }> {
    const { data, error } = await supabase.rpc('timetable_oauth_state_redeem', { p_state: input.state });
    if (error || !data) {
        throw new Error('The state value did not match, so this callback was rejected. Start the connection again.');
    }
    const row = data as { codeVerifier?: string; redirectUri?: string };
    if (!row.codeVerifier || !row.redirectUri) {
        throw new Error('The stored connection attempt was incomplete. Start the connection again.');
    }

    const config = readOAuthPublicConfig(process.env, 'http://localhost:3000');
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? '').trim();
    if (!clientSecret || /^placeholder/i.test(clientSecret)) {
        throw new Error('Google Calendar is not configured on this deployment.');
    }

    const tokens = await postTokenRequest(
        tokenExchangeBody({
            code: input.code,
            clientId: config.clientId,
            clientSecret,
            redirectUri: row.redirectUri,
            codeVerifier: row.codeVerifier,
        }),
    );

    const existingNonce = await readCredentialNonce();
    const nonce = existingNonce ?? createCredentialNonce();
    await writeCredentialNonce(nonce);

    return { tokens, nonce };
}

/** POST /token with either grant. Expires the promise, so a hung Google cannot hang a request. */
async function postTokenRequest(body: Record<string, string>): Promise<StoredTokens> {
    const form = new URLSearchParams(body);
    let response: Response;
    try {
        response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
    } catch (error) {
        throw new Error(safeErrorMessage(error, 'Could not reach Google. Check the network and try again.'));
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '');
        // `text` is the provider body and may echo the request. Redacted, then
        // only ever used to pick a message.
        const code = /"error"\s*:\s*"([a-z_]+)"/i.exec(text)?.[1] ?? `http_${response.status}`;
        throw new Error(describeTokenFailure(code));
    }

    const reply = (await response.json()) as TokenReply;
    if (!reply.access_token) throw new Error('Google replied without an access token.');
    return toStoredTokens(reply, Date.now());
}

function describeTokenFailure(code: string): string {
    switch (code) {
        case 'invalid_grant':
            return 'That authorisation code had already been used or had expired. Start the connection again.';
        case 'redirect_uri_mismatch':
            return 'The redirect URI is not registered on the Google OAuth client.';
        case 'unauthorized_client':
            return 'This OAuth client is not allowed to use the authorization-code grant.';
        case 'access_denied':
            return 'Access was declined at the consent screen.';
        case 'invalid_client':
            return 'The OAuth client credentials were rejected.';
        default:
            return `Google rejected the token request (${code}).`;
    }
}

// ---------------------------------------------------------------------------
// Token persistence. The values cross into the database here and nowhere else.
// ---------------------------------------------------------------------------

export async function storeTokens(
    supabase: SupabaseClient,
    userId: string,
    tokens: StoredTokens,
    nonce: string,
): Promise<void> {
    const expiresAt = new Date(tokens.expiresAtMs).toISOString();
    const { data, error } = await supabase.rpc('timetable_google_credential_store', {
        p_owner: userId,
        p_nonce: nonce,
        p_access_token: tokens.accessToken,
        p_refresh_token: tokens.refreshToken,
        p_access_expires_at: expiresAt,
    });
    if (error || !data) {
        throw new Error('Could not store the Google tokens for this account.');
    }
}

/**
 * A valid access token for this request, refreshing transparently when the
 * stored one has lapsed. Returns null when there is no usable connection, which
 * the caller treats as "not connected" rather than as an error.
 */
export async function getAccessToken(supabase: SupabaseClient, userId: string): Promise<string | null> {
    const nonce = await readCredentialNonce();
    if (!nonce) return null;

    const stored = await revealCredentials(supabase, userId, nonce);
    if (!stored) return null;

    if (Date.now() < stored.expiresAtMs) return stored.accessToken;
    if (!stored.refreshToken) return null;

    const refreshed = await refreshAccessToken(stored.refreshToken);
    await storeTokens(supabase, userId, refreshed, nonce);
    await supabase.rpc('timetable_google_connection_touch', { p_owner: userId, p_status: 'connected', p_refreshed: true });
    return refreshed.accessToken;
}

interface Revealed {
    accessToken: string;
    refreshToken: string | null;
    expiresAtMs: number;
}

async function revealCredentials(supabase: SupabaseClient, userId: string, nonce: string): Promise<Revealed | null> {
    const { data, error } = await supabase.rpc('timetable_google_credential_reveal', {
        p_owner: userId,
        p_nonce: nonce,
    });
    if (error || !data) return null;
    const row = data as { access_token?: string; refresh_token?: string | null; access_expires_at?: string | null };
    if (!row.access_token) return null;
    return {
        accessToken: row.access_token,
        refreshToken: row.refresh_token ?? null,
        expiresAtMs: row.access_expires_at ? Date.parse(row.access_expires_at) : 0,
    };
}

async function refreshAccessToken(refreshToken: string): Promise<StoredTokens> {
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? '').trim();
    const clientId = (process.env.GOOGLE_CLIENT_ID ?? '').trim();
    if (!clientSecret || !clientId) throw new Error('Google Calendar is not configured on this deployment.');

    try {
        return await postTokenRequest(tokenRefreshBody({ refreshToken, clientId, clientSecret }));
    } catch (error) {
        // `invalid_grant` on refresh means the user revoked access at Google and
        // only a fresh consent will do.
        const message = error instanceof Error ? error.message : '';
        if (/already been used|expired|rejected/i.test(message)) {
            throw new Error('Your Google access was revoked. Reconnect from the Timetable screen.');
        }
        throw error;
    }
}

/**
 * Disconnect: revoke at Google (best effort), then drop the tokens and clear the
 * sync records. The event deletion itself happens in `sync.ts`, which needs the
 * token while it still exists — hence the two-step ordering there.
 */
export async function revokeAndForget(supabase: SupabaseClient, userId: string): Promise<{ ok: boolean; events: { courseId: string; eventId: string; calendarId: string }[] }> {
    const nonce = await readCredentialNonce();
    const credentials = nonce ? await revealCredentials(supabase, userId, nonce) : null;

    if (credentials?.accessToken) {
        await revokeAtGoogle(credentials.accessToken).catch(() => undefined);
    }
    if (credentials?.refreshToken) {
        await revokeAtGoogle(credentials.refreshToken).catch(() => undefined);
    }

    const { data, error } = await supabase.rpc('timetable_google_credential_forget', { p_owner: userId });
    if (error) throw new Error('Could not disconnect the calendar on our side.');
    const result = (data ?? { ok: false, events: [] }) as {
        ok: boolean;
        events?: { courseId: string; eventId: string; calendarId: string }[];
    };
    return { ok: Boolean(result.ok), events: result.events ?? [] };
}

async function revokeAtGoogle(token: string): Promise<void> {
    try {
        await fetch(`${GOOGLE_REVOKE_ENDPOINT}?token=${encodeURIComponent(token)}`, {
            method: 'GET',
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
    } catch {
        // Revocation is best-effort: the student can also revoke from their Google
        // account page, and our local tokens are deleted either way.
    }
}

/** The list of events to remove, taken from the DB before the tokens are dropped. */
export async function listCreatedEvents(
    supabase: SupabaseClient,
    owner: string,
): Promise<{ courseId: string; eventId: string; calendarId: string }[]> {
    const { data, error } = await supabase
        .from('timetable_course_sync')
        .select('course_id, google_event_id, calendar_id, timetable_courses!inner(owner_user_id)')
        .eq('timetable_courses.owner_user_id', owner)
        .eq('provider', 'google')
        .not('google_event_id', 'is', null);

    if (error) throw new Error('Could not read which events we created.');
    return (data ?? []).map((row) => ({
        courseId: String((row as Record<string, unknown>).course_id),
        eventId: String((row as Record<string, unknown>).google_event_id),
        calendarId: String((row as Record<string, unknown>).calendar_id ?? 'primary'),
    }));
}
