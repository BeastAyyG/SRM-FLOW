import { OAUTH_STATE_TTL_SECONDS } from './constants';

/**
 * PURE PKCE (RFC 7636) helper.
 *
 * The verifier itself is generated in the server shell, where a real CSPRNG is
 * available. Only the *derivation* lives here, with the hash injected, so
 * `challenge = S256(verifier)` is unit-tested without depending on whether this
 * runtime exposes `crypto.subtle`.
 */

/** Base64url, no padding — the alphabet RFC 7636 §4.1 requires of a challenge. */
export function base64UrlFromBytes(bytes: readonly number[]): string {
    const binary = String.fromCharCode(...bytes);
    const b64 =
        typeof btoa === 'function'
            ? btoa(binary)
            : Buffer.from(bytes).toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 as raw bytes, supplied by the caller. */
export type Sha256 = (text: string) => Promise<Uint8Array>;

/** Node's own digest, used by the server shell; kept out of this module's imports. */
export async function sha256ViaSubtle(text: string): Promise<Uint8Array> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('WebCrypto subtle is unavailable in this runtime.');
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return new Uint8Array(digest);
}

/**
 * `code_challenge = BASE64URL(SHA256(code_verifier))`, the S256 method — the
 * only method we accept, because `plain` sends the verifier unchanged.
 */
export async function computeCodeChallenge(verifier: string, sha256: Sha256): Promise<string> {
    assertVerifierShape(verifier);
    return base64UrlFromBytes(Array.from(await sha256(verifier)));
}

const VERIFIER_CHARS = /^[A-Za-z0-9\-._~]+$/;

/** RFC 7636 §4.1: 43..128 characters of the unreserved set. */
export function assertVerifierShape(verifier: string): void {
    if (typeof verifier !== 'string' || verifier.length < 43 || verifier.length > 128 || !VERIFIER_CHARS.test(verifier)) {
        throw new Error('PKCE verifier must be 43-128 unreserved characters (RFC 7636).');
    }
}

export function verifierLooksValid(verifier: string): boolean {
    try {
        assertVerifierShape(verifier);
        return true;
    } catch {
        return false;
    }
}

/** The state hash we persist: the raw value appears in URLs, so it is never stored. */
export function stateHashWith(sha256: Sha256, state: string): Promise<string> {
    return sha256(state).then((bytes) =>
        Array.from(bytes)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(''),
    );
}

/** How long a browser may take to finish consent before we drop the attempt. */
export const STATE_TTL_SECONDS = OAUTH_STATE_TTL_SECONDS;

/**
 * The verifier alphabet, expressed as a random-bytes mapping so no modulo bias
 * narrows it. 66 characters of entropy at 48 bytes is comfortably inside 43..128.
 */
export const PKCE_VERIFIER_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

export function verifierFromRandomBytes(bytes: readonly number[]): string {
    // 256 is not a multiple of 66, so reject-and-resample rather than bias.
    const out: string[] = [];
    let index = 0;
    while (out.length < 64 && index < bytes.length) {
        const byte = bytes[index];
        index += 1;
        if (byte >= 253) continue;
        out.push(PKCE_VERIFIER_ALPHABET[byte % 66]);
    }
    return out.join('');
}
