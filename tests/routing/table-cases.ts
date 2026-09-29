import type { RouteReason, RouteTier, UnroutedBecause } from "@/lib/routing";
import {
    ADMIN_PRIYA,
    OFFICER_KARTHIK,
    OFFICER_MEERA,
    OFFICER_RENU,
    VENUE_AB1,
    VENUE_BOYS_HOSTELS,
    VENUE_CANTEEN,
    VENUE_GIRLS_HOSTELS,
    VENUE_LIBRARY,
    VENUE_MAIN_GATE,
    VENUE_MESS,
} from "./fixture";

/**
 * The expectation table, in its own module so TWO test files read the same rows:
 * `table.test.ts` drives the TypeScript resolver with it, and
 * `migrations.test.ts` drives the SQL text with it. One fixture, both engines —
 * which is the only way the agreement claim means anything.
 */
type Expectation = {
    name: string;
    category: string;
    venue: string | null;
    reason: RouteReason;
    officerId: string | null;
    matchedRuleId: string | null;
    tier?: RouteTier | null;
    usedBackup?: boolean;
    because?: UnroutedBecause;
};

const CASES: readonly Expectation[] = [
    {
        name: "venue rule beats the category fallback when both can answer",
        category: "Hostel Water",
        venue: VENUE_BOYS_HOSTELS,
        reason: "venue-rule",
        officerId: OFFICER_RENU,
        matchedRuleId: "r-hostel-boys",
        tier: "venue-rule",
    },
    {
        name: "an unmapped venue falls through to the category fallback",
        category: "Hostel Water",
        venue: VENUE_GIRLS_HOSTELS,
        reason: "category-rule",
        officerId: OFFICER_MEERA,
        matchedRuleId: "r-hostel-any",
        tier: "category-rule",
    },
    {
        name: "a complaint with no venue can only be caught by the fallback tier",
        category: "Hostel Water",
        venue: null,
        reason: "category-rule",
        officerId: OFFICER_MEERA,
        matchedRuleId: "r-hostel-any",
        tier: "category-rule",
    },
    {
        name: "a citizen primary is refused and the rule's deputy takes the case",
        category: "Mess Food",
        venue: VENUE_MESS,
        reason: "backup",
        officerId: OFFICER_KARTHIK,
        matchedRuleId: "r-mess",
        tier: "venue-rule",
        usedBackup: true,
    },
    {
        name: "a different venue in the same category takes the working fallback",
        category: "Mess Food",
        venue: VENUE_CANTEEN,
        reason: "category-rule",
        officerId: OFFICER_RENU,
        matchedRuleId: "r-mess-any",
        tier: "category-rule",
    },
    {
        name: "a rule whose officer has no users row parks the case and names the broken rule",
        category: "Electricity",
        venue: VENUE_AB1,
        reason: "unrouted",
        officerId: null,
        matchedRuleId: "r-elec-ab1",
        because: "ineligible-officer",
    },
    {
        name: "a category with no rule at all is unrouted with no rule to blame",
        category: "Electricity",
        venue: null,
        reason: "unrouted",
        officerId: null,
        matchedRuleId: null,
        because: "no-rule",
    },
    {
        name: "a disabled rule never wins, so the enabled fallback answers",
        category: "Library",
        venue: VENUE_LIBRARY,
        reason: "category-rule",
        officerId: OFFICER_MEERA,
        matchedRuleId: "r-library-any",
        tier: "category-rule",
    },
    {
        name: "a category rule with no venue rules answers for every venue",
        category: "Parking",
        venue: VENUE_MAIN_GATE,
        reason: "category-rule",
        officerId: OFFICER_KARTHIK,
        matchedRuleId: "r-parking-any",
        tier: "category-rule",
    },
    {
        name: "an admin account may hold a queue, not only an official",
        category: "Wi-Fi / Network",
        venue: VENUE_AB1,
        reason: "category-rule",
        officerId: ADMIN_PRIYA,
        matchedRuleId: "r-wifi-any",
        tier: "category-rule",
    },
    {
        name: "a rule aimed at a citizen with no deputy is refused rather than leaked",
        category: "Plumbing",
        venue: VENUE_BOYS_HOSTELS,
        reason: "unrouted",
        officerId: null,
        matchedRuleId: "r-plumbing-any",
        because: "ineligible-officer",
    },
    {
        name: "the venue tier wins outright when both tiers have working primaries",
        category: "Cleanliness",
        venue: VENUE_CANTEEN,
        reason: "venue-rule",
        officerId: OFFICER_RENU,
        matchedRuleId: "r-clean-canteen",
        tier: "venue-rule",
    },
    {
        name: "the same category at another venue goes to the fallback officer",
        category: "Cleanliness",
        venue: VENUE_LIBRARY,
        reason: "category-rule",
        officerId: OFFICER_KARTHIK,
        matchedRuleId: "r-clean-any",
        tier: "category-rule",
    },
    {
        name: "a legacy category outside lib/campus.ts still resolves if a rule names it",
        category: "Stampede",
        venue: VENUE_MESS,
        reason: "unrouted",
        officerId: null,
        matchedRuleId: null,
        because: "no-rule",
    },
    {
        name: "surrounding whitespace does not change the answer (SQL does btrim)",
        category: "  Hostel Water  ",
        venue: `  ${VENUE_BOYS_HOSTELS}  `,
        reason: "venue-rule",
        officerId: OFFICER_RENU,
        matchedRuleId: "r-hostel-boys",
        tier: "venue-rule",
    },
    {
        name: "an empty venue string is the fallback tier, not a venue called ''",
        category: "Hostel Water",
        venue: "",
        reason: "category-rule",
        officerId: OFFICER_MEERA,
        matchedRuleId: "r-hostel-any",
        tier: "category-rule",
    },
];

export { CASES };
