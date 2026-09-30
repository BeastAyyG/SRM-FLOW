import { FORBIDDEN_CLIENT_KEYS } from './constants';

/**
 * PURE credential guard.
 *
 * The rule this enforces: no Google access token, refresh token, or other
 * bearer material may ever be returned from a server action, embedded in a
 * route response, or rendered in a component. The check cannot be done by RLS
 * (RLS sees the row, not the request), so it is done here, in code, on the way
 * out — and asserted in `tests/timetable/`.
 */

/** Key names that indicate bearer material. Compared case- and separator-insensitively. */
const FORBIDDEN = new Set<string>(
    FORBIDDEN_CLIENT_KEYS.flatMap((key) => [key, key.replace(/_/g, '')]),
);

const EXTRA_PATTERNS = [
    /accesstoken/i,
    /refreshtoken/i,
    /idtoken/i,
    /clientsecret/i,
    /apikey/i,
    /authorization/i,
    /codeverifier/i,
    /bearer/i,
    /statehash/i,
    /oauthstate/i,
];

const MAX_DEPTH = 8;

/**
 * A token hidden in a *value*, not a key: what a query string or an echoed
 * provider body looks like once somebody has spread it into a payload. An
 * authorization code is as good as a token for the few minutes it lives.
 *
 * Two shapes, because they arrive differently:
 *  - a redirect or callback URL, where a bare `code=` is exactly the code we would
 *    be trading for tokens;
 *  - an echoed request or body, `refresh_token=...` or `"access_token": "..."`,
 *    which insists on the long names so a course row's `code: 21BCS301` cannot
 *    trip it.
 *
 * Deliberately narrow. An honest payload carries Google scope URLs
 * (`https://www.googleapis.com/auth/calendar.events`), a calendar email address
 * and an authorize URL with `code_challenge=` in it, and none of those may trip
 * this: a guard that cries wolf gets switched off.
 */
const SECRET_NAMES = 'access_token|refresh_token|id_token|client_secret|code_verifier';
const QUERY_SECRET_RE = new RegExp('[?&](?:' + SECRET_NAMES + '|code)=[^&\\s"\']+', 'i');
const ASSIGNED_SECRET_RE = new RegExp(
    '(?:^|[^A-Za-z0-9_])(?:' + SECRET_NAMES + ')["\']?\\s*[:=]\\s*["\']?[^\\s"\',]{6,}',
    'i',
);
const GOOGLE_ACCESS_TOKEN_RE = /ya29\.[A-Za-z0-9_\-.]{6,}/;

/** What replaces a value that looks like bearer material on the way out. */
export const REDACTED_VALUE = '[redacted: credential-shaped value]';

export function valueHidesCredential(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return GOOGLE_ACCESS_TOKEN_RE.test(value) || QUERY_SECRET_RE.test(value) || ASSIGNED_SECRET_RE.test(value);
}

function keyLooksSecret(key: string): boolean {
    const normalized = key.toLowerCase().replace(/[\s_-]/g, '');
    if (FORBIDDEN.has(key.toLowerCase())) return true;
    if (FORBIDDEN.has(normalized)) return true;
    return EXTRA_PATTERNS.some((re) => re.test(normalized));
}

/** True if any key in the object graph looks like credential material. */
export function findCredentialKey(value: unknown, path = ''): string | null {
    if (value === null || typeof value !== 'object') return null;
    if (path.split('.').length > MAX_DEPTH) return null;

    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i += 1) {
            if (valueHidesCredential(value[i])) return `${path}[${i}]`;
            const hit = findCredentialKey(value[i], `${path}[${i}]`);
            if (hit) return hit;
        }
        return null;
    }

    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (keyLooksSecret(key)) return `${path}.${key}`;
        if (valueHidesCredential(child)) return `${path}.${key}`;
        const hit = findCredentialKey(child, `${path}.${key}`);
        if (hit) return hit;
    }
    return null;
}

export function hasCredentialKey(value: unknown): boolean {
    return findCredentialKey(value) !== null;
}

/**
 * Deep-clone with credential-shaped keys removed. Used as the last gate before a
 * server action returns, so an accidental spread of a token row cannot leak.
 */
export function stripCredentials<T>(value: T): T {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => stripCredentials(item)) as unknown as T;

    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (keyLooksSecret(key)) continue;
        // The field stays (a client that reads `url` still gets an object), but the
        // value goes: dropping it would change the shape, keeping it would leak it.
        out[key] = valueHidesCredential(child) ? REDACTED_VALUE : stripCredentials(child);
    }
    return out as T;
}

/**
 * Serialise something for the client, refusing to emit credentials.
 * Throws rather than silently truncating: a leak must be loud at the boundary.
 */
export function safeClientJson(value: unknown): string {
    const hit = findCredentialKey(value);
    if (hit) throw new Error(`Refusing to serialise client payload: credential-shaped key at ${hit}`);
    return JSON.stringify(value);
}

/** Never log a token. Applied to anything that came back from Google. */
export function redactForLog(text: string): string {
    if (!text) return text;
    return text
        .replace(/("?(?:access_token|refresh_token|id_token|client_secret|code_verifier)"?)\s*[:=]\s*"?[A-Za-z0-9._\-/=+]{6,}"?/gi, '$1=[redacted]')
        .replace(/ya29\.[A-Za-z0-9_\-]{6,}/g, 'ya29.[redacted]')
        .replace(/(?:Bearer|basic)\s+[A-Za-z0-9._\-]{6,}/gi, 'Bearer [redacted]');
}
