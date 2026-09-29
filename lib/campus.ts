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
 * Violence), which meant real campus complaints - broken fan, hostel water,
 * mess food, projector - all fell through to "Other".
 */
export const CAMPUS_CATEGORIES = [
    "Hostel Water",
    "Mess Food",
    "Electricity",
    "Wi-Fi / Network",
    "Classroom Equipment",
    "Cleanliness",
    "Plumbing",
    "Drinking Water",
    "Medical",
    "Parking",
    "Sports / Grounds",
    "Library",
    "Pest Control",
    "Transport",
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

/** Emergency: injury, fire, gas leak, electrical hazard. Response measured in hours. */
export const EMERGENCY_CATEGORIES: readonly string[] = [
    "Gas Leak",
    "Fire",
    "Medical",
    "Electricity",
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
    return EMERGENCY_CATEGORIES.includes(category);
}
