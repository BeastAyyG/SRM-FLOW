import type { RoutingRule, RouteReason } from "@/lib/routing";

/**
 * The one rules fixture every routing test reads.
 *
 * Shared rather than per-file, because the claims under test are about how rules
 * interact: venue beats category, a disabled rule never wins, an ineligible
 * officer falls to the backup or to nobody. A fixture invented inside each test
 * file drifts, and the drift is invisible precisely because each file then passes.
 *
 * The ids are stable strings rather than uuids so a failure names the rule instead
 * of naming a hex sequence, and the shape is `RoutingRule` — the model
 * `list_routing_rules()` produces, including its convention that an unusable
 * officer arrives as a `null` role rather than as an absent rule.
 */

export const OFFICER = {
    arjun: { id: "officer-arjun", name: "Arjun", role: "official" as const },
    renu: { id: "officer-renu", name: "Renu", role: "official" as const },
    priya: { id: "officer-priya", name: "Priya", role: "admin" as const },
    /** A signed-in reporter's account. Not a role a complaint may be handed to. */
    citizen: { id: "user-citizen", name: "Somebody's Hostel", role: "citizen" as const },
} as const;

/** A rule whose officer is a citizen: the FK resolves, and that is not proof. */
const wifiToCitizen: RoutingRule = {
    id: "rule-wifi-any",
    category: "Wi-Fi / Network",
    venue: null,
    officerId: OFFICER.citizen.id,
    officerName: OFFICER.citizen.name,
    officerRole: OFFICER.citizen.role,
    backupOfficerId: OFFICER.renu.id,
    backupName: OFFICER.renu.name,
    backupRole: OFFICER.renu.role,
    active: true,
    note: "Primary is a citizen account; the backup is the only usable officer.",
    updatedAt: "2026-09-01T00:00:00Z",
};

/** A rule whose officer's users row is gone: `officerRole` null, exactly as SQL reads it. */
const electricityToMissing: RoutingRule = {
    id: "rule-electricity-any",
    category: "Electricity",
    venue: null,
    officerId: "user-deleted",
    officerName: null,
    officerRole: null,
    backupOfficerId: null,
    backupName: null,
    backupRole: null,
    active: true,
    note: "Officer left; no backup was ever set.",
    updatedAt: "2026-09-01T00:00:00Z",
};

export const RULES: RoutingRule[] = [
    // Hostel Water: a venue rule and a category fallback, so the tiers can be
    // compared against each other without inventing a second category.
    {
        id: "rule-hostel-girls",
        category: "Hostel Water",
        venue: "Hostels - Girls",
        officerId: OFFICER.arjun.id,
        officerName: OFFICER.arjun.name,
        officerRole: OFFICER.arjun.role,
        active: true,
        updatedAt: "2026-09-10T00:00:00Z",
    },
    {
        id: "rule-hostel-any",
        category: "Hostel Water",
        venue: null,
        officerId: OFFICER.renu.id,
        officerName: OFFICER.renu.name,
        officerRole: OFFICER.renu.role,
        active: true,
        updatedAt: "2026-09-02T00:00:00Z",
    },
    // Venue rule with a backup, so a route can be shown falling to a deputy.
    {
        id: "rule-mess",
        category: "Mess Food",
        venue: "Mess",
        officerId: OFFICER.citizen.id,
        officerName: OFFICER.citizen.name,
        officerRole: OFFICER.citizen.role,
        backupOfficerId: OFFICER.priya.id,
        backupName: OFFICER.priya.name,
        backupRole: OFFICER.priya.role,
        active: true,
        updatedAt: "2026-09-05T00:00:00Z",
    },
    wifiToCitizen,
    electricityToMissing,
    // A disabled venue rule over a live fallback: the tier that should win is off.
    {
        id: "rule-parking-venue",
        category: "Parking",
        venue: "Parking",
        officerId: OFFICER.arjun.id,
        officerName: OFFICER.arjun.name,
        officerRole: OFFICER.arjun.role,
        active: false,
        updatedAt: "2026-09-20T00:00:00Z",
    },
    {
        id: "rule-parking-any",
        category: "Parking",
        venue: null,
        officerId: OFFICER.renu.id,
        officerName: OFFICER.renu.name,
        officerRole: OFFICER.renu.role,
        active: true,
        updatedAt: "2026-09-01T00:00:00Z",
    },
    // Two rules for the same category with no venue rule at all: the fallback is
    // the only thing that can answer, whatever place is named.
    {
        id: "rule-library-any",
        category: "Library",
        venue: null,
        officerId: OFFICER.priya.id,
        officerName: OFFICER.priya.name,
        officerRole: OFFICER.priya.role,
        active: true,
        updatedAt: "2026-09-03T00:00:00Z",
    },
];

/** Every category the fixture can route, plus ones it cannot. */
export const UNMAPPED_CATEGORY = "Pest Control";

/**
 * The table every tier test runs over.
 *
 * `expected` is written out in full each time rather than derived, because a test
 * whose expectation is computed by the thing it is testing proves nothing.
 */
export type TierCase = {
    name: string;
    category: string;
    venue: string | null;
    /** Narrowed to the four the automatic resolver can reach — never `manual`. */
    reason: Exclude<RouteReason, "manual">;
    officerId: string | null;
    matchedRuleId: string | null;
};

export const TIER_CASES: TierCase[] = [
    {
        name: "a venue rule beats the category fallback for the same category",
        category: "Hostel Water",
        venue: "Hostels - Girls",
        reason: "venue-rule",
        officerId: OFFICER.arjun.id,
        matchedRuleId: "rule-hostel-girls",
    },
    {
        name: "an unmapped venue for a mapped category falls back to the category rule",
        category: "Hostel Water",
        venue: "Hostels - Boys",
        reason: "category-rule",
        officerId: OFFICER.renu.id,
        matchedRuleId: "rule-hostel-any",
    },
    {
        name: "no venue at all can only be caught by the fallback",
        category: "Hostel Water",
        venue: null,
        reason: "category-rule",
        officerId: OFFICER.renu.id,
        matchedRuleId: "rule-hostel-any",
    },
    {
        name: "an ineligible primary routes to the backup, and says so",
        category: "Mess Food",
        venue: "Mess",
        reason: "backup",
        officerId: OFFICER.priya.id,
        matchedRuleId: "rule-mess",
    },
    {
        name: "a citizen primary with an officer backup is a backup route",
        category: "Wi-Fi / Network",
        venue: "Academic Block",
        reason: "backup",
        officerId: OFFICER.renu.id,
        matchedRuleId: "rule-wifi-any",
    },
    {
        name: "a missing users row and no backup is unrouted, with the rule still named",
        category: "Electricity",
        venue: "Main Gate",
        reason: "unrouted",
        officerId: null,
        matchedRuleId: "rule-electricity-any",
    },
    {
        name: "a disabled venue rule never wins, even though it is the more specific one",
        category: "Parking",
        venue: "Parking",
        reason: "category-rule",
        officerId: OFFICER.renu.id,
        matchedRuleId: "rule-parking-any",
    },
    {
        name: "a category nobody mapped is unrouted with no rule to blame",
        category: UNMAPPED_CATEGORY,
        venue: "Sports Complex",
        reason: "unrouted",
        officerId: null,
        matchedRuleId: null,
    },
    {
        name: "an admin is a usable officer",
        category: "Library",
        venue: "Library",
        reason: "category-rule",
        officerId: OFFICER.priya.id,
        matchedRuleId: "rule-library-any",
    },
];
