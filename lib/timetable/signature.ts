import { buildEventPayload, uidForCourse } from './ics';
import type { CourseDraft } from './types';

/**
 * PURE content signature.
 *
 * The sync is idempotent because, for each course, we compare a signature of
 * exactly the fields Google stores against the signature saved with the event
 * id. Equal means "do nothing"; different means "patch"; absent means "create".
 * A hash keeps the stored value small and keeps the comparison free of
 * key-ordering surprises.
 */

/** FNV-1a, 32-bit. Deterministic across Node, browser and jsdom; no dependency. */
export function fnv1a32(text: string): string {
    let hash = 0x811c9dc5;
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i += 1) {
        const code = chars[i].codePointAt(0) as number;
        // Code points above 0xFF are folded in by hand so multi-byte room names hash stably.
        let h = hash;
        h = (h ^ (code & 0xff)) >>> 0;
        h = Math.imul(h, 0x01000193) >>> 0;
        h = (h ^ ((code >>> 8) & 0xff)) >>> 0;
        h = Math.imul(h, 0x01000193) >>> 0;
        hash = h;
    }
    return hash.toString(16).padStart(8, '0');
}

/**
 * What we hash is the rendered Google payload plus the id: if a room changes the
 * payload changes, if a term end changes the `RRULE` changes. `DTSTAMP`-style
 * noise is not part of the payload, so an unchanged course never re-patches.
 */
export function contentSignature(id: string, draft: CourseDraft): string {
    const payload = buildEventPayload({ id, draft });
    const stable = JSON.stringify(payload ?? { id, draft });
    return `v1-${fnv1a32(`${uidForCourse(id)}|${stable}`)}`;
}

/** Whether a stored signature still matches what we would push now. */
export function signatureIsCurrent(stored: string | null, id: string, draft: CourseDraft): boolean {
    if (!stored) return false;
    return stored === contentSignature(id, draft);
}
