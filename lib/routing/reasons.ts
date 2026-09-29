import type { RouteReason } from "./types";

/**
 * How each routing reason reads on screen, as data rather than markup.
 *
 * Two reasons this is a module rather than a `switch` in a component:
 *
 *   1. The tone mapping is a product statement. `unrouted` is a WARNING that has
 *      to be impossible to miss, because an unmapped category is exactly how a
 *      complaint dies quietly — the failure this whole surface exists to prevent.
 *      `backup` is a warning too: somebody's case went to their deputy, which is
 *      usually a role that needs fixing rather than a fallback to celebrate.
 *      Putting that in one table means no component can accidentally render an
 *      unrouted case in a neutral grey.
 *   2. The pure tests can pin the vocabulary, so a reason added to
 *      `report_route`'s check constraint in `0110` without a label here fails a
 *      test instead of rendering `undefined` in front of an admin.
 *
 * `badgeClass` names classes that already exist in `app/globals.css`
 * (`.badge-critical`, `.badge-warning`, `.badge-success`, `.badge-info`). No new
 * palette, or the admin surface stops looking like the same product as the
 * citizen feed.
 */

export type ReasonMeta = {
    readonly label: string;
    readonly badgeClass: string;
    readonly blurb: string;
};

export const REASON_META: Readonly<Record<RouteReason, ReasonMeta>> = Object.freeze({
    "venue-rule": {
        label: "Venue rule",
        badgeClass: "badge-info",
        blurb: "A rule for this category at this venue owns it.",
    },
    "category-rule": {
        label: "Category rule",
        badgeClass: "badge-info",
        blurb: "Caught by the category fallback: no venue-specific rule exists for this place.",
    },
    backup: {
        label: "Backup officer",
        badgeClass: "badge-warning",
        blurb: "The primary officer could not take the case, so the rule's backup did.",
    },
    unrouted: {
        label: "Unrouted",
        badgeClass: "badge-critical",
        blurb: "Nobody is responsible. This complaint will not be worked until the map is fixed.",
    },
    manual: {
        label: "Admin override",
        badgeClass: "badge-success",
        blurb: "An admin assigned this by hand. No rule chose this officer.",
    },
} satisfies Record<RouteReason, ReasonMeta>);

/** An unknown or absent reason reads as `unrouted`, never as a blank. */
export function reasonMeta(reason: RouteReason | null | undefined): ReasonMeta {
    return REASON_META[reason ?? "unrouted"];
}

export function reasonLabel(reason: RouteReason | null | undefined): string {
    return reasonMeta(reason).label;
}

/**
 * Whether the work is going to happen.
 *
 * `null` counts: a report with no `report_route` row at all was never evaluated,
 * which leaves it exactly as unowned as a report nobody mapped. `0112`'s
 * `admin_get_unrouted_reports()` makes the same call with
 * `coalesce(rt.reason, 'unrouted') = 'unrouted'`, and the two must agree or the
 * badge and the pile disagree about how many complaints are orphans.
 */
export function isUnrouted(reason: RouteReason | null | undefined): boolean {
    return reason === "unrouted" || reason === null || reason === undefined;
}
