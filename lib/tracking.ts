/**
 * Report tracking tokens — the pure half.
 *
 * WHAT THIS FILE IS FOR. A citizen who files a complaint gets a capability
 * token instead of a complaint number, so they can follow their own report
 * while signed out. Everything security-relevant about that token — what shape
 * it may take, what a lookup may accept, what a status page may show — is
 * decided here, in functions with no imports, so it is testable without a
 * database. See tests/features/tracking.test.ts.
 *
 * WHY IT IS PURE AND IMPORTS NOTHING — not even node:crypto. The projection
 * helpers and `trackPath` are used by client components, and `mint` is used by
 * the server and by tests. One file that imports nothing can be pulled into
 * either. Anything that reached lib/supabase.ts would throw at module import in
 * an environment with no credentials, which is every environment here, so
 * entropy is INJECTED into `mintTrackingToken` rather than imported.
 *
 * THE TOKEN IS 40 HEX CHARACTERS (160 bits), NOT 32. That is a deliberate
 * deviation from "128 bits", and the reason is the enumeration guard:
 *
 *   a Postgres uuid is 16 bytes — 32 hex characters undashed, 36 with dashes.
 *   If a tracking token were also 32 hex characters, then a report_id with its
 *   dashes stripped would be indistinguishable from a legal token, and
 *   "/track/<someone's report id>" could only be refused by checking the
 *   database. Refusing it on SHAPE instead means a uuid can never be a valid
 *   token, in any of its encodings, and the request never reaches the table.
 *
 * So the two spaces are structurally disjoint, which is the property the test
 * asserts. supabase/migrations/0100_report_tracking_tokens.sql mints with
 * gen_random_bytes(20) to match; do not change one without the other.
 */

/** Bytes of entropy behind one token. */
export const TRACKING_TOKEN_BYTES = 20;

/** The token is hex text, so twice the byte count. */
export const TRACKING_TOKEN_LENGTH = TRACKING_TOKEN_BYTES * 2;

/** Lowercase hex only — the output of Postgres `encode(..., 'hex')`. */
export const TRACKING_TOKEN_ALPHABET = "0123456789abcdef";

const TRACKING_TOKEN_PATTERN = new RegExp(
    `^[${TRACKING_TOKEN_ALPHABET}]{${TRACKING_TOKEN_LENGTH}}$`,
);

/** 8-4-4-4-12 hexadecimal, the canonical uuid text form. */
const REPORT_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The same uuid with the dashes stripped: 32 hex characters. */
const REPORT_ID_UNDASHED_PATTERN = /^[0-9a-f]{32}$/i;

export function isTrackingToken(value: unknown): value is string {
    return typeof value === "string" && TRACKING_TOKEN_PATTERN.test(value);
}

/**
 * True when the value is a report id rather than a tracking token.
 *
 * This is not a validation helper — it is the detection half of the enumeration
 * guard. A report id is a *row identifier*, and treating one as a lookup key is
 * exactly how a bearer-credential endpoint becomes enumerable.
 */
export function looksLikeReportId(value: unknown): boolean {
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    return (
        REPORT_ID_PATTERN.test(trimmed) || REPORT_ID_UNDASHED_PATTERN.test(trimmed)
    );
}

/**
 * Why a lookup was refused without touching the database.
 *
 * Kept as a union rather than a boolean so the page can explain itself, and so
 * no caller can quietly "correct" a rejected value into something else.
 */
export type TokenRejection = "empty" | "report_id" | "malformed";

export type TokenParse =
    | { readonly ok: true; readonly token: string }
    | { readonly ok: false; readonly reason: TokenRejection };

/**
 * The only sanctioned way a request parameter becomes a lookup key.
 *
 * Tolerates what a human actually does — pasted whitespace, an uppercase token
 * from a chat client that capitalised it — and refuses everything else. It
 * NEVER falls back to "maybe they meant the report id": there is no code path in
 * this module, or in app/actions/track-report.ts, that queries by report_id.
 */
export function parseTrackingToken(raw: unknown): TokenParse {
    if (typeof raw !== "string" || raw.trim().length === 0) {
        return { ok: false, reason: "empty" };
    }

    const candidate = raw.trim().toLowerCase();

    if (looksLikeReportId(candidate)) {
        return { ok: false, reason: "report_id" };
    }

    if (!TRACKING_TOKEN_PATTERN.test(candidate)) {
        return { ok: false, reason: "malformed" };
    }

    return { ok: true, token: candidate };
}

/**
 * Text form of one token from caller-supplied entropy.
 *
 * In production the entropy comes from Postgres (`gen_random_bytes(20)` as the
 * column default and inside the rotate function), not from here — this exists so
 * the shape has ONE definition, shared by the demo store, the tests and any
 * server-side mint. Passing the bytes in, rather than importing a random source,
 * is what keeps this file client-safe.
 */
export function mintTrackingToken(entropy: Uint8Array): string {
    if (entropy.length < TRACKING_TOKEN_BYTES) {
        throw new Error(
            `A tracking token needs ${TRACKING_TOKEN_BYTES} bytes of entropy, got ${entropy.length}`,
        );
    }

    let out = "";
    for (let index = 0; index < TRACKING_TOKEN_BYTES; index += 1) {
        out += entropy[index].toString(16).padStart(2, "0");
    }
    return out;
}

/** The canonical in-app path for a token. Single place, so links cannot drift. */
export function trackPath(token: string): string {
    return `/track/${encodeURIComponent(token)}`;
}

/* ------------------------------------------------------------------ payload */

/**
 * The columns a status page may render. Deliberately a whitelist, not a
 * blacklist: a blacklist has to be updated every time someone adds a column to
 * `reports`, and nobody does.
 */
export const PUBLIC_REPORT_COLUMNS = [
    "id",
    "status",
    "category",
    "severity",
    "created_at",
] as const;

/**
 * Named so a test can assert their absence and a reviewer can see the intent.
 * `description` is here because free text routinely contains a hostel room
 * number or a phone number; `lat`/`lng` because a token holder must not be able
 * to infer where the reporter lives; `user_id`/`officer_id` because identity is
 * not part of a status.
 */
export const NEVER_PUBLIC_REPORT_FIELDS = [
    "image_url",
    "description",
    "lat",
    "lng",
    "user_id",
    "officer_id",
] as const;

export type PublicReport = {
    readonly id: string;
    readonly status: string;
    readonly category: string;
    readonly severity: number;
    readonly created_at: string;
};

export type PublicUpdate = {
    readonly description: string;
    readonly image_url: string | null;
    readonly created_at: string;
};

/** The update type that is never published. Internal, by definition. */
const INTERNAL_UPDATE_TYPE = "note";

/**
 * Project a report row down to the status-page shape.
 *
 * Picks whitelisted keys only, so a row that carries `lat`/`lng`/`user_id` (the
 * base table does) contributes nothing extra even if a future caller forgets to
 * narrow its `select`. The view in 0100 is the real boundary; this is the
 * second one, on the application side, because a second boundary costs nothing
 * and a leak costs everything.
 */
export function toPublicReport(row: Record<string, unknown> | null): PublicReport | null {
    if (!row) return null;

    return {
        id: String(row.id ?? ""),
        status: String(row.status ?? "OPEN"),
        category: String(row.category ?? "Other"),
        severity: Number(row.severity ?? 0),
        created_at: String(row.created_at ?? ""),
    };
}

/**
 * A leaked field is a bug, not a styling choice, so it is checked rather than
 * trusted. Returns the offending key, or null when the payload is clean.
 */
export function findNeverPublicField(payload: unknown): string | null {
    if (!payload || typeof payload !== "object") return null;

    for (const field of NEVER_PUBLIC_REPORT_FIELDS) {
        if (field in (payload as Record<string, unknown>)) return field;
    }
    return null;
}

/**
 * The public timeline. Two guarantees, both load-bearing:
 *
 *   1. `type = 'note'` never appears. Officer internal notes are published to
 *      the public report page today (20240131_officer_schema.sql:62-64 is
 *      `for select using (true)` on report_updates, app/actions/get-updates.ts
 *      applies no type filter, components/officer/work-console.tsx lets an
 *      officer file type='note'). This is one of the two places that stops.
 *   2. The output has no `type` key at all, so a caller cannot re-derive it.
 *
 * @param rows raw update rows, or the `updates` json array the view returns
 */
export function toPublicTimeline(rows: readonly Record<string, unknown>[] | null): PublicUpdate[] {
    if (!Array.isArray(rows)) return [];

    return rows
        .filter((row) => String(row.type ?? "") !== INTERNAL_UPDATE_TYPE)
        .map((row) => ({
            description: String(row.description ?? ""),
            image_url: row.image_url == null ? null : String(row.image_url),
            created_at: String(row.created_at ?? ""),
        }))
        .filter((update) => update.description || update.image_url)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/**
 * What a tracking lookup can end up as.
 *
 * `not_found` covers unknown, revoked and never-minted alike, with one message
 * and no detail: telling a caller "this token exists but is revoked" confirms
 * that a report exists, which is information the token was supposed to be the
 * only way of reaching. Revoked and unknown must be indistinguishable.
 */
export type TrackingOutcome =
    | { readonly ok: true; readonly report: PublicReport; readonly updates: PublicUpdate[] }
    | { readonly ok: false; readonly reason: "invalid"; detail: string }
    | { readonly ok: false; readonly reason: "not_found" }
    | { readonly ok: false; readonly reason: "unavailable"; detail: string };

export const NOT_FOUND_MESSAGE =
    "No report matches that code. Check it was copied in full — codes are not complaint numbers.";

export const INVALID_MESSAGES: Record<TokenRejection, string> = {
    empty: "Enter the code you were given when you filed the report.",
    report_id:
        "That is the report's internal id, not your tracking code. The code you were shown is a long string of letters and numbers.",
    malformed: "That code is not in the right format.",
};
