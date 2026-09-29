import { parseTrackingToken } from "@/lib/tracking";

/**
 * What counts as a code, per mode — in one place, so the form's inline warning and
 * the lookup's refusal cannot disagree about it.
 *
 * Live rules come from lib/tracking.ts (40 hex, never a report uuid). Demo accepts
 * the seeded `TRK-XXXX-XXXX` shape. Pure: imports nothing that reaches a client,
 * so a test can exercise the gate without credentials.
 */

/** Seeded demo codes: two groups of four alphanumerics after `TRK-`. */
const DEMO_CODE = /^TRK-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export type TrackMode = "demo" | "live";

/** Normalised, navigable code — or null when it is not one. */
export function validateCode(value: string, mode: TrackMode): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;

    if (mode === "demo") {
        const candidate = trimmed.toUpperCase();
        return DEMO_CODE.test(candidate) ? candidate : null;
    }

    const parsed = parseTrackingToken(trimmed);
    return parsed.ok ? parsed.token : null;
}

/** Shown under the live form, where there are no sample codes to click. */
export const GLYPH_HINT =
    "A code is 40 lowercase characters, 0-9 and a-f. It is not a complaint number and it does not run in sequence, so there is nothing here to search, list or guess.";
