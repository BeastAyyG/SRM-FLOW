/**
 * Row shapes → the pure model.
 *
 * `list_routing_rules()` returns the map with the officer identities already
 * joined, and `get_my_routed_queue()` / `admin_get_unrouted_reports()` return
 * flat rows. These are the only places the snake_case column names are allowed to
 * cross into the app: everything above them speaks `RoutingRule`, so the tier
 * logic never branches on a wire format and a renamed column breaks one function
 * rather than the whole resolver.
 *
 * Two rules these mappings follow, because a silent default here would misroute:
 *
 *   1. An absent or unrecognised `role` maps to `null`, never to `'citizen'`.
 *      `null` means "cannot be proven to be an officer" and the resolver fails
 *      closed to the backup or to unrouted. Guessing `'citizen'` would be the
 *      same lie in the other direction, and guessing `'official'` would hand a
 *      complaint to a stranger.
 *   2. `venue` and `note` are normalised to `null`, never left as `''`. `''`
 *      would occupy the fallback tier's slot in a `unique nulls not distinct`
 *      comparison and make the UI show a venue rule that routes as a fallback.
 */

import { normalizeCategory, normalizeVenue, type OfficerRole, type RouteReason, type RoutingRule } from "./types";

/** The `list_routing_rules()` return table, column for column. */
export type RoutingRuleRow = {
    id: string;
    category: string;
    venue: string | null;
    officer_id: string;
    officer_name: string | null;
    /** `null` when the join's role filter excluded the row: not an officer, or gone. */
    officer_role: string | null;
    backup_officer_id: string | null;
    backup_name: string | null;
    backup_role: string | null;
    active: boolean;
    note: string | null;
    updated_at: string | null;
};

/** A `users.role` we can reason about, or `null` for "not proven to be an officer". */
export function toOfficerRole(value: unknown): OfficerRole | null {
    return value === "citizen" || value === "official" || value === "admin" ? value : null;
}

/**
 * `report_route.reason`, or `null` for a report with no route row at all.
 *
 * A missing row is treated as unrouted by `admin_get_unrouted_reports()` — every
 * report filed before this module shipped is unowned in exactly the same way a
 * report nobody mapped is — so the caller that makes that decision is the read,
 * and this function only refuses to invent a reason it was not given.
 */
export function toRouteReason(value: unknown): RouteReason | null {
    return value === "venue-rule" ||
        value === "category-rule" ||
        value === "backup" ||
        value === "unrouted" ||
        value === "manual"
        ? value
        : null;
}

export function ruleFromRow(row: RoutingRuleRow): RoutingRule {
    return {
        id: row.id,
        category: normalizeCategory(row.category),
        venue: normalizeVenue(row.venue),
        officerId: row.officer_id,
        officerName: row.officer_name ?? null,
        officerRole: toOfficerRole(row.officer_role),
        backupOfficerId: row.backup_officer_id ?? null,
        backupName: row.backup_name ?? null,
        backupRole: toOfficerRole(row.backup_role),
        active: row.active === true,
        note: row.note ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function rulesFromRows(rows: readonly RoutingRuleRow[] | null | undefined): RoutingRule[] {
    return (rows ?? []).map(ruleFromRow);
}

/** The `get_my_routed_queue()` return table. */
export type RoutedQueueRow = {
    assignment_id: string;
    report_id: string;
    assigned_at: string;
    category: string;
    venue: string | null;
    severity: number;
    status: string;
    description: string | null;
    image_url: string | null;
    report_created_at: string;
    route_reason: string | null;
};

/** The `admin_get_unrouted_reports()` return table. */
export type UnroutedReportRow = {
    report_id: string;
    category: string | null;
    venue: string | null;
    severity: number;
    status: string;
    description: string | null;
    created_at: string;
    matched_rule_id: string | null;
    officer_id: string | null;
    attempted_at: string | null;
};

/**
 * An unrouted case, with the distinction the admin actually needs.
 *
 * `ruleExists` is derived from `matched_rule_id` being non-null, which is what
 * `route_report()` guarantees on its unrouted path: it records the rule that fired
 * even when that rule's officer could not take the case. Two piles that look
 * identical and need opposite fixes — write a rule, or find a person — are the
 * most quietly destructive thing an admin surface can offer.
 */
export type UnroutedReport = UnroutedReportRow & {
    ruleExists: boolean;
    reason: RouteReason;
};

export function unroutedFromRow(row: UnroutedReportRow): UnroutedReport {
    return {
        ...row,
        ruleExists: row.matched_rule_id !== null && row.matched_rule_id !== undefined,
        // Not read from the row: `admin_get_unrouted_reports()` filters on
        // `coalesce(rt.reason, 'unrouted') = 'unrouted'`, so every row it returns
        // is unrouted by construction — either the resolver wrote that reason, or
        // it never wrote a route row at all. Hardcoding it here is honest about
        // that; inventing a `reason` column the function does not return would be
        // the kind of default that quietly says "we know why" when it does not.
        reason: "unrouted" as const,
    };
}

/** One selectable officer, from `list_routing_officers()`. */
export type OfficerOption = { id: string; name: string | null; role: OfficerRole };

export function officerFromRow(row: { id: string; name: string | null; role: string }): OfficerOption | null {
    const role = toOfficerRole(row.role);
    // Dropped rather than defaulted: an option the resolver would refuse to use
    // is an option that should never have appeared in the list.
    if (!role || role === "citizen") return null;
    return { id: row.id, name: row.name, role };
}
