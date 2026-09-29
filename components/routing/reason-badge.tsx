import { reasonMeta } from "@/lib/routing";
import type { RouteReason } from "@/lib/routing";

/**
 * A routing reason, as one badge.
 *
 * The tone comes from `REASON_META` rather than from a caller, so nobody can
 * render `unrouted` in a neutral grey by accident. `badgeClass` names classes
 * already in `app/globals.css`; the palette is not re-derived here.
 */
export function ReasonBadge({
    reason,
    title,
}: {
    reason: RouteReason | null | undefined;
    /** Optional longer sentence for the tooltip/screen-reader text. */
    title?: string;
}) {
    const meta = reasonMeta(reason);

    return (
        <span
            className={`badge ${meta.badgeClass}`}
            title={title ?? meta.blurb}
        >
            {meta.label}
            <span className="sr-only">{`. ${meta.blurb}`}</span>
        </span>
    );
}

export default ReasonBadge;
