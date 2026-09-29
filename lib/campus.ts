/**
 * Campus constants for SRM AP (SRM Institute of Science and Technology,
 * Kattankulathur, Chennai).
 *
 * Single source of truth. The app previously hardcoded three different
 * coordinates in three different cities: Bengaluru in the citizen map
 * (client-home.tsx), Delhi in the submit modal, Delhi again on the officer
 * report page. Every one of them was wrong for this campus.
 */

export const CAMPUS_CENTER: [number, number] = [12.6916, 80.2094];

/**
 * Report categories for a campus, not for a city.
 *
 * The previous set was city-civic/emergency (Fire / Explosion, Gas Leak,
 * Violence, Pothole, Street Light), which meant real campus complaints -
 * broken fan, hostel water, mess food, projector, lift, parking - all fell
 * through to "Other".
 *
 * This is the single source of truth. The report picker, the AI prompt, the
 * voice keyword table, the officer queue filter, the seeded demo and the mock
 * analytics series all take their category names from this list, so a complaint
 * cannot be filed under a name a consumer then fails to recognise.
 *
 * Ordered emergencies-first, because the picker is used in ten seconds and the
 * top of the list is where the things that need someone today live.
 */
export const CAMPUS_CATEGORIES = [
    // --- Emergency: someone must act the same day. ---
    // A campus has chemistry labs, a mess kitchen running on LPG and hostel
    // rooms with sleeping students in them. Fire and gas leak are ordinary
    // campus complaints here, not city-civic leftovers, and both must be
    // selectable or the emergency routing below has nothing to route on.
    "Fire",
    "Gas Leak",
    // Supply failure and hazards: sparking panels, burning smell from a
    // distribution box, a broken pole. Room fans and tube lights are a
    // separate, non-emergency category below.
    "Electricity",
    "Medical",
    // Where the old "Violence" and "Accident" reports land: a fight,
    // harassment, a theft, a collision on an internal campus road.
    "Safety / Security",
    // --- Building services, high priority. ---
    "Hostel Water",
    "Drinking Water",
    // A burst riser or a leaking pipe is "Plumbing" here, not a "water main
    // break": the distinction matters because the campus technician, not the
    // municipal water board, is the one who has to be called.
    "Plumbing",
    "Mess Food",
    // Rooms and fixtures rather than supply: the ceiling fan that will not
    // turn and the tube light that has gone out. Named apart from
    // "Electricity" so a hostel fan does not page the high-voltage team.
    "Fan / Lighting",
    "Lift / Elevator",
    // --- Academic facilities. ---
    "Classroom Equipment",
    "Wi-Fi / Network",
    // --- Grounds, where the old "Pothole" reports belong. ---
    "Road / Paving",
    "Parking",
    "Cleanliness",
    "Pest Control",
    "Library",
    "Sports / Grounds",
    "Transport",
    // --- Catch-all, kept last so it is the choice and not the default. ---
    "Other",
] as const;

export type CampusCategory = (typeof CAMPUS_CATEGORIES)[number];

/**
 * Severity buckets used for both the AI prompt and SLA due dates.
 * Kept here so the two never drift apart.
 */
export const SEVERITY_BANDS = {
    EMERGENCY: 9,
    HIGH: 7,
} as const;

/**
 * Categories needing a same-day response.
 *
 * Typed as `CampusCategory`, not `string`, so membership is checked by the
 * compiler: a name can no longer be listed as an emergency while the product
 * still does not offer it. `tests/campus-taxonomy.test.ts` asserts the same
 * invariant at runtime, because a type is only a guarantee while somebody
 * resists changing it.
 *
 * "Lift / Elevator" is deliberately absent. A stalled lift is urgent, but a
 * lift that simply is not working is a maintenance job; entrapment is reported
 * as "Safety / Security", which is the emergency half of that pair.
 */
export const EMERGENCY_CATEGORIES: readonly CampusCategory[] = [
    "Fire",
    "Gas Leak",
    "Electricity",
    "Medical",
    "Safety / Security",
];

/**
 * Named places on campus, so a complaint can be filtered by location
 * instead of by raw coordinates.
 */
export const CAMPUS_LOCATIONS = [
    "Academic Block",
    "AB1",
    "Innovation Centre",
    "Main Gate",
    "Library",
    "Hostels - Boys",
    "Hostels - Girls",
    "Mess",
    "Canteen",
    "Sports Complex",
    "Health Centre",
    "Parking",
    "Auditorium",
    "Transport Depot",
] as const;

export type CampusLocation = (typeof CAMPUS_LOCATIONS)[number];

/** Human-readable name for a report category, falling back to the raw value. */
export function categoryLabel(category: string): string {
    const match = CAMPUS_CATEGORIES.find((c) => c === category);
    return match ?? category;
}

/** True when the category is one that needs a same-day response. */
export function isEmergencyCategory(category: string): boolean {
    return (EMERGENCY_CATEGORIES as readonly string[]).includes(category);
}

/** True when the value is a category the product actually offers. */
export function isCampusCategory(category: string): category is CampusCategory {
    return (CAMPUS_CATEGORIES as readonly string[]).includes(category);
}
