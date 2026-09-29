import { CAMPUS_CATEGORIES, CAMPUS_LOCATIONS } from "@/lib/campus";

/**
 * The vocabulary of routing, as data.
 *
 * `CAMPUS_CATEGORIES` and `CAMPUS_LOCATIONS` from `lib/campus.ts` are the only
 * lists a rule's category or venue may be drawn from, and they are imported
 * rather than restated: `lib/campus.ts` is the single source of truth for the
 * campus, and a parallel list here is how a rule for a place that no longer
 * exists survives its rename.
 *
 * Nothing in this module does IO. No Supabase client, no `cookies()`, no
 * `lib/supabase*` import — the whole point is that the decision of who owns a
 * complaint is a pure function of the map and the report, so it can be tested
 * exhaustively and simulated before an admin commits it.
 */

/** The five outcomes `report_route.reason` may hold. `0110`'s check constraint is this list. */
export type RouteReason = "venue-rule" | "category-rule" | "backup" | "unrouted" | "manual";

/** The two tiers the resolver actually searches. `backup` is a tier's outcome, not a tier. */
export type RouteTier = "venue-rule" | "category-rule";

/** `public.users.role`. Only `official` and `admin` may be handed a complaint. */
export type OfficerRole = "citizen" | "official" | "admin";

/** Roles that may own work. `route_report` tests exactly this pair in SQL. */
export const ELIGIBLE_OFFICER_ROLES: readonly OfficerRole[] = ["official", "admin"];

/**
 * One `routing_rule` row, in the shape the pure core consumes.
 *
 * `officerRole` / `backupRole` are `null` when the person behind the id is not a
 * usable officer — either there is no `public.users` row at all, or the row is a
 * citizen's. `list_routing_rules()` (`0112`) produces exactly that by putting the
 * role filter in the LEFT JOIN rather than the WHERE, so an ineligible officer
 * reads back as NULL instead of as an absent rule. That is what lets this module
 * fail closed on a missing person rather than on a missing rule.
 */
export type RoutingRule = {
    id: string;
    category: string;
    /** `null` means "any venue for this category" — the fallback tier. */
    venue: string | null;
    officerId: string;
    officerName?: string | null;
    officerRole: OfficerRole | null;
    backupOfficerId?: string | null;
    backupName?: string | null;
    backupRole?: OfficerRole | null;
    active: boolean;
    note?: string | null;
    /** `routing_rule.updated_at`; the SQL resolver's recency tie-break reads this. */
    updatedAt?: string | null;
};

/** The thing being routed: what `route_report` reads out of `reports`. */
export type RouteTarget = {
    category: string;
    /** `null` is the normal case today — a complaint with no venue chosen. */
    venue?: string | null;
};

/**
 * Why a case could not be routed, when it could not. The admin's pile has to
 * tell these two apart, because the fixes are opposite: one needs a rule, the
 * other needs a person.
 *
 * `no-rule` — nothing in the map covers this category at all.
 * `ineligible-officer` — a rule fired, but its officer and backup are both
 * unusable. `report_route.matched_rule_id` is non-null in exactly this case.
 */
export type UnroutedBecause = "no-rule" | "ineligible-officer";

/** A routing decision: who wins, which rule fired, and why. */
export type RouteDecision = {
    reason: RouteReason;
    officerId: string | null;
    officerName: string | null;
    /** The rule that won the tier search; kept even when its officer was unusable. */
    matchedRuleId: string | null;
    /** The tier the search stopped in, or null when no tier matched. */
    tier: RouteTier | null;
    usedBackup: boolean;
    unroutedBecause?: UnroutedBecause;
};

/** A rule with the reason it was skipped, for the preview's explanation. */
export type RuleTrace = {
    ruleId: string;
    venue: string | null;
    officerId: string;
    officerName?: string | null;
    active: boolean;
    eligible: boolean;
    note?: string | null;
};

/** The full answer the admin simulator shows before anything is saved. */
export type RoutePreview = RouteDecision & {
    target: RouteTarget;
    /** Rules for this category, most specific first, with each one's state. */
    considered: RuleTrace[];
    /** True when the category is not in `CAMPUS_CATEGORIES` — usually a typo. */
    categoryIsKnown: boolean;
    /** True when a venue was given that is not in `CAMPUS_LOCATIONS`. */
    venueIsKnown: boolean;
    /** True when a venue was supplied but no venue rule exists, so the fallback tier decides. */
    fellBackToCategoryTier: boolean;
    /**
     * Sentences the admin has to read before saving. As strings rather than as
     * flags because the preview's job is to be understood by a person in a hurry,
     * and a colour-coded tick is how a warning gets skimmed.
     *
     * An empty array is the good outcome. It is never a substitute for the
     * decision above it: these explain the decision, they do not gate it.
     */
    warnings: string[];
};

/** A role may be handed a complaint only if it is one of these two. */
export function isEligibleOfficerRole(role: OfficerRole | null | undefined): boolean {
    return role !== null && role !== undefined && ELIGIBLE_OFFICER_ROLES.includes(role);
}

/** Advisory only: `false` never blocks a route, because legacy rows outlive a rename. */
export function isKnownCategory(category: string): boolean {
    return (CAMPUS_CATEGORIES as readonly string[]).includes(category);
}

export function isKnownVenue(venue: string | null | undefined): boolean {
    if (venue === null || venue === undefined) return true;
    return (CAMPUS_LOCATIONS as readonly string[]).includes(venue);
}

/** The venue list an admin may put in a rule. `null` is the fallback tier, not a venue. */
export function venueOptions(): readonly string[] {
    return CAMPUS_LOCATIONS;
}

export function categoryOptions(): readonly string[] {
    return CAMPUS_CATEGORIES;
}

/**
 * Collapse the two spellings of "no venue" that arrive from the wild — an empty
 * `<select>` value from the browser and a blank pasted from a sheet — into the
 * one value the map uses. `0112`'s `admin_upsert_routing_rule` does the identical
 * `nullif(btrim(coalesce(p_venue, '')), '')`, and the two must agree or the UI and
 * the database disagree about what "any venue" is.
 */
export function normalizeVenue(venue: string | null | undefined): string | null {
    const trimmed = (venue ?? "").trim();
    return trimmed === "" ? null : trimmed;
}

export function normalizeCategory(category: string | null | undefined): string {
    return (category ?? "").trim();
}

/**
 * Whether two venue values denote the same slot in the map.
 *
 * `null` is a real value here, not an absence: it is the fallback tier. So this
 * is `IS NOT DISTINCT FROM`, written as a function rather than trusting `===`
 * on `null`, because `null === null` is true but `undefined === null` is not and
 * both arrive depending on whether the caller read a JSON field or a Postgres row.
 */
export function sameVenue(a: string | null | undefined, b: string | null | undefined): boolean {
    return normalizeVenue(a) === normalizeVenue(b);
}
