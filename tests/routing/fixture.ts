import type { OfficerRole, RoutingRule } from "@/lib/routing";

/**
 * The one fixture every routing test reads.
 *
 * Both engines — `resolveRoute()`/`previewRoute()` in `lib/routing` and
 * `route_report()` in `supabase/migrations/0111_route_report.sql` — are pinned
 * against this same set of rows, so a change to one that does not change the
 * other shows up as a failure rather than as a surprise in production. It is a
 * plain data file with no IO, which is what lets a unit test import it in a
 * process with no environment variables.
 *
 * Officers are given as `officerRole` on the rule rather than as a directory,
 * because that is how `list_routing_rules()` (`0112`) actually delivers them: a
 * LEFT JOIN onto `users` filtered to `role in ('official','admin')`, so a citizen
 * or a vanished row arrives as NULL. `null` therefore means "cannot be handed a
 * complaint", not "unknown".
 */

export const OFFICER_RENU = "11111111-1111-4111-8111-111111111111";
export const OFFICER_KARTHIK = "22222222-2222-4222-8222-222222222222";
export const OFFICER_MEERA = "33333333-3333-4333-8333-333333333333";
export const ADMIN_PRIYA = "44444444-4444-4444-8444-444444444444";
export const CITIZEN_VINOD = "55555555-5555-4555-8555-555555555555";
/** No `users` row at all: the FK was satisfied when the rule was written and the row is gone. */
export const DELETED_OFFICER = "66666666-6666-4666-8666-666666666666";

const ROLE_BY_ID: Readonly<Record<string, OfficerRole | null>> = {
    [OFFICER_RENU]: "official",
    [OFFICER_KARTHIK]: "official",
    [OFFICER_MEERA]: "official",
    [ADMIN_PRIYA]: "admin",
    [CITIZEN_VINOD]: "citizen",
    [DELETED_OFFICER]: null,
};

export const VENUE_BOYS_HOSTELS = "Hostels - Boys";
export const VENUE_GIRLS_HOSTELS = "Hostels - Girls";
export const VENUE_MESS = "Mess";
export const VENUE_CANTEEN = "Canteen";
export const VENUE_AB1 = "AB1";
export const VENUE_LIBRARY = "Library";
export const VENUE_MAIN_GATE = "Main Gate";

function rule(
    id: string,
    category: string,
    venue: string | null,
    officerId: string,
    extras: Partial<RoutingRule> = {}
): RoutingRule {
    return {
        id,
        category,
        venue,
        officerId,
        officerName: nameOf(officerId),
        officerRole: ROLE_BY_ID[officerId] ?? null,
        backupOfficerId: null,
        backupName: null,
        backupRole: null,
        active: true,
        updatedAt: "2026-09-01T00:00:00.000Z",
        ...extras,
        // Recompute the backup's role from its id so a fixture edit cannot leave a
        // rule claiming a citizen is eligible.
        ...(extras.backupOfficerId
            ? {
                backupOfficerId: extras.backupOfficerId,
                backupName: nameOf(extras.backupOfficerId),
                backupRole: ROLE_BY_ID[extras.backupOfficerId] ?? null,
            }
            : {}),
    };
}

function nameOf(id: string): string {
    const names: Record<string, string> = {
        [OFFICER_RENU]: "Renu D.",
        [OFFICER_KARTHIK]: "Karthik S.",
        [OFFICER_MEERA]: "Meera R.",
        [ADMIN_PRIYA]: "Priya (admin)",
        [CITIZEN_VINOD]: "Vinod (citizen)",
        [DELETED_OFFICER]: "gone",
    };
    return names[id] ?? id;
}

/**
 * The map. Categories and venues are drawn from `lib/campus.ts` on purpose:
 * the fixture must be expressible in the real vocabulary or the tests would be
 * pinning a taxonomy the product cannot produce.
 */
export const RULES: readonly RoutingRule[] = Object.freeze([
    // Hostel Water: one venue rule with a deputy, and a category fallback behind it.
    rule("r-hostel-boys", "Hostel Water", VENUE_BOYS_HOSTELS, OFFICER_RENU, {
        backupOfficerId: OFFICER_KARTHIK,
    }),
    rule("r-hostel-any", "Hostel Water", null, OFFICER_MEERA),

    // Mess Food: the venue rule's primary is a CITIZEN, so it cannot take the
    // case. Its deputy is eligible. Behind it sits a category rule with a working
    // primary — the row that makes the backup-vs-category precedence explicit.
    rule("r-mess", "Mess Food", VENUE_MESS, CITIZEN_VINOD, {
        backupOfficerId: OFFICER_KARTHIK,
    }),
    rule("r-mess-any", "Mess Food", null, OFFICER_RENU),

    // Electricity: primary's users row is gone, and there is no deputy at all.
    rule("r-elec-ab1", "Electricity", VENUE_AB1, DELETED_OFFICER),

    // Library: a DISABLED venue rule sitting above an enabled fallback. The
    // disabled rule must never win, so the fallback answers.
    rule("r-library-venue", "Library", VENUE_LIBRARY, OFFICER_RENU, { active: false }),
    rule("r-library-any", "Library", null, OFFICER_MEERA),

    // Parking: a category rule and no venue rules anywhere.
    rule("r-parking-any", "Parking", null, OFFICER_KARTHIK),

    // Wi-Fi: owned by an admin account. 'admin' may hold a queue, not just 'official'.
    rule("r-wifi-any", "Wi-Fi / Network", null, ADMIN_PRIYA),

    // Plumbing: the only rule points at a citizen with no deputy. Refused, and
    // the report is parked rather than leaked to someone with no business seeing it.
    rule("r-plumbing-any", "Plumbing", null, CITIZEN_VINOD),

    // Cleanliness: a working venue rule AND a working fallback, to show the venue
    // tier beats the category tier when both can answer.
    rule("r-clean-canteen", "Cleanliness", VENUE_CANTEEN, OFFICER_RENU, {
        backupOfficerId: OFFICER_MEERA,
    }),
    rule("r-clean-any", "Cleanliness", null, OFFICER_KARTHIK),
]);

/** Rules with an officer who cannot take the case, whichever way the map got that way. */
export const BROKEN_RULE_IDS: readonly string[] = [
    "r-mess",
    "r-elec-ab1",
    "r-plumbing-any",
];
