import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import { DEFAULT_RETURN_PATH, safeReturnPath } from '../google-auth';

/**
 * IO SHELL — the request-scoped Supabase client.
 *
 * Why this exists next to the repo's existing `lib/supabase-server.ts`: that
 * helper builds a client with `persistSession: false` and never passes the
 * request cookies, so `auth.uid()` is null inside it. Owner-scoped RLS and the
 * definer functions in `0200`-`0202` both key off `auth.uid()`, so this module
 * reads the real session per request.
 *
 * Server actions bypass Next middleware entirely (dispatch is by action id, not
 * path), so every action in this module calls `requireUserId()` itself. There is
 * no path-level protection to rely on.
 *
 * Flagged in the handoff notes as the thing to collapse into the app's canonical
 * session layer once one exists.
 */

const SUPABASE_URL_ENV = 'NEXT_PUBLIC_SUPABASE_URL';
const SUPABASE_ANON_KEY_ENV = 'NEXT_PUBLIC_SUPABASE_ANON_KEY';

/** A session that could not be established. Callers turn this into a 401-ish result, never a redirect loop. */
export class SessionUnavailableError extends Error {
    readonly code: 'no_env' | 'no_session';

    constructor(code: SessionUnavailableError['code'], message: string) {
        super(message);
        this.name = 'SessionUnavailableError';
        this.code = code;
    }
}

export interface TimetableClient {
    /**
     * Unparameterised `SupabaseClient`: this app has no generated database types,
     * and inventing row types here would be a second source of truth against the
     * migrations. Column names are pinned in `repository.ts` instead.
     */
    supabase: SupabaseClient;
    userId: string;
}

/**
 * Build a client bound to the incoming request cookies and return it only with
 * a confirmed user id. `getUser()` — not `getSession()` — because it verifies
 * the token with the auth server rather than trusting the cookie alone.
 */
export async function requireSession(): Promise<TimetableClient> {
    const url = process.env[SUPABASE_URL_ENV];
    const anonKey = process.env[SUPABASE_ANON_KEY_ENV];
    if (!url || !anonKey) {
        throw new SessionUnavailableError('no_env', 'Supabase is not configured for this deployment.');
    }

    const cookieStore = await cookies();

    const supabase = createServerClient(url, anonKey, {
        cookies: {
            getAll() {
                return cookieStore.getAll();
            },
            setAll(cookiesToSet) {
                try {
                    for (const { name, value, options } of cookiesToSet) {
                        cookieStore.set(name, value, options);
                    }
                } catch {
                    // A Server Component may not set cookies; the caller's read
                    // still stands, and only a refresh would need the write.
                }
            },
        },
    });

    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
        throw new SessionUnavailableError('no_session', 'You need to be signed in to use your timetable.');
    }

    return { supabase, userId: data.user.id };
}

/** Non-throwing variant for read-only screens that can show a signed-out state. */
export async function optionalSession(): Promise<TimetableClient | null> {
    try {
        return await requireSession();
    } catch {
        return null;
    }
}

/** The capability nonce cookie name. HttpOnly: no script in the page can read it. */
export const CREDENTIAL_NONCE_COOKIE = 'dhaal_tt_cv';
/** Where to send the student after the Google callback finishes. */
export const OAUTH_RETURN_COOKIE = 'dhaal_tt_return';

export const NONCE_COOKIE_OPTIONS = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
};

/**
 * Mint a nonce the server holds and the database can verify. 32 bytes is more
 * than enough entropy for a capability token that lives as long as the
 * connection.
 */
export function createCredentialNonce(): string {
    const bytes = new Uint8Array(32);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes);
    } else {
        // Node 16 without webcrypto; keep the module importable there too.
        for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Read the nonce back. Absent means "this session has never connected", which is not an error. */
export async function readCredentialNonce(): Promise<string | null> {
    const store = await cookies();
    const value = store.get(CREDENTIAL_NONCE_COOKIE)?.value ?? null;
    if (!value) return null;
    return /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : null;
}

export async function writeCredentialNonce(nonce: string): Promise<void> {
    const store = await cookies();
    store.set(CREDENTIAL_NONCE_COOKIE, nonce, NONCE_COOKIE_OPTIONS);
}

export async function clearCredentialNonce(): Promise<void> {
    const store = await cookies();
    store.set(CREDENTIAL_NONCE_COOKIE, '', { ...NONCE_COOKIE_OPTIONS, maxAge: 0 });
}

/** The return cookie outlives `state` a little, so a slow consent still lands in the right place. */
const RETURN_COOKIE_MAX_AGE_SECONDS = 60 * 30;

/**
 * Remember where to send the student after the Google callback.
 *
 * The value comes from a request, so it goes through `safeReturnPath` before it is
 * stored — a crafted `returnPath` must not turn the callback into an open redirect.
 * An unusable value is not an error: it means "go back to the timetable", which is
 * what the student wanted in every case we can actually verify.
 */
export async function rememberReturnPath(raw: string | null | undefined): Promise<string> {
    const safe = safeReturnPath(raw) ?? DEFAULT_RETURN_PATH;
    const store = await cookies();
    store.set(OAUTH_RETURN_COOKIE, safe, { ...NONCE_COOKIE_OPTIONS, maxAge: RETURN_COOKIE_MAX_AGE_SECONDS });
    return safe;
}

/** Read it back, re-sanitised: a cookie is attacker-writable, so the store is not the guard. */
export async function readReturnPath(): Promise<string> {
    const store = await cookies();
    return safeReturnPath(store.get(OAUTH_RETURN_COOKIE)?.value) ?? DEFAULT_RETURN_PATH;
}

export async function clearReturnPath(): Promise<void> {
    const store = await cookies();
    store.set(OAUTH_RETURN_COOKIE, '', { ...NONCE_COOKIE_OPTIONS, maxAge: 0 });
}
