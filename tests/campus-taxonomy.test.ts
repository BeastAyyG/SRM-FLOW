import { describe, it, expect } from "vitest";

import {
    CAMPUS_CATEGORIES,
    EMERGENCY_CATEGORIES,
    categoryLabel,
    isCampusCategory,
    isEmergencyCategory,
    type CampusCategory,
} from "@/lib/campus";
import { buildSeed } from "@/lib/demo/seed";

/**
 * The taxonomy invariant.
 *
 * `lib/campus.ts` was written to be the single source of truth for campus
 * categories, and then nothing adopted it. Worse, it disagreed with itself:
 * `EMERGENCY_CATEGORIES` named "Gas Leak" and "Fire", neither of which was in
 * `CAMPUS_CATEGORIES`, so the modal offered no way to report a mess-kitchen or
 * laboratory fire AND `isEmergencyCategory()` was keying off a category the
 * product did not have. A routing map built on that pair would have dropped
 * exactly the cases that matter most, silently.
 *
 * These tests are the reason that cannot come back. `EMERGENCY_CATEGORIES` is
 * typed as `readonly CampusCategory[]` so the compiler already refuses an
 * orphan name; the runtime assertions below are the belt, because a type only
 * holds until someone widens it to `string[]` to make a build pass.
 *
 * Pure: imports lib/campus and the seed table, nothing that reaches
 * lib/supabase.ts or lib/supabase-server.ts, so it runs with no credentials.
 */

/** Category names from the city-civic set the app used to file against. */
const CIVIC_LEFTOVERS = [
    "Fire / Explosion",
    "Pothole",
    "Water Issue",
    "Street Light",
    "Water Leak",
    "Garbage",
    "Traffic",
    "Violence",
    "Accident",
];

describe("CAMPUS_CATEGORIES", () => {
    it("has no duplicate entry", () => {
        expect(new Set(CAMPUS_CATEGORIES).size).toBe(CAMPUS_CATEGORIES.length);
    });

    it("keeps a catch-all, and keeps it last so it is a choice not a default", () => {
        expect(CAMPUS_CATEGORIES).toContain("Other");
        expect(CAMPUS_CATEGORIES[CAMPUS_CATEGORIES.length - 1]).toBe("Other");
    });

    it("is short enough to be a picker a student uses in ten seconds", () => {
        // Not a ontology: every member has to earn its line.
        expect(CAMPUS_CATEGORIES.length).toBeLessThanOrEqual(24);
    });

    it.each([
        "Fire",
        "Gas Leak",
        "Fan / Lighting",
        "Lift / Elevator",
        "Road / Paving",
    ])("offers '%s', which the old list had no home for", (category) => {
        expect(CAMPUS_CATEGORIES).toContain(category);
    });

    it.each(CIVIC_LEFTOVERS)("rejects the city-civic name '%s'", (category) => {
        expect(isCampusCategory(category)).toBe(false);
    });

    it("keeps every category the campus list has always had", () => {
        for (const category of [
            "Hostel Water", "Mess Food", "Electricity", "Wi-Fi / Network",
            "Classroom Equipment", "Cleanliness", "Plumbing", "Drinking Water",
            "Medical", "Parking", "Sports / Grounds", "Library", "Pest Control",
            "Transport", "Other",
        ]) {
            expect(CAMPUS_CATEGORIES).toContain(category);
        }
    });
});

describe("the emergency subset invariant", () => {
    /**
     * THE test. Every category that buys a same-day response has to be one a
     * citizen can actually pick, or the emergency path is dead code.
     */
    it("EMERGENCY_CATEGORIES is a subset of CAMPUS_CATEGORIES", () => {
        for (const category of EMERGENCY_CATEGORIES) {
            expect(CAMPUS_CATEGORIES).toContain(category);
        }
    });

    it("is not empty, so the emergency path is real", () => {
        expect(EMERGENCY_CATEGORIES.length).toBeGreaterThan(0);
    });

    it("can report a mess-kitchen or laboratory fire as one", () => {
        expect(isCampusCategory("Fire")).toBe(true);
        expect(isEmergencyCategory("Fire")).toBe(true);
        expect(isCampusCategory("Gas Leak")).toBe(true);
        expect(isEmergencyCategory("Gas Leak")).toBe(true);
    });

    it("does not treat a room fan or a stalled lift as a same-day emergency", () => {
        expect(isEmergencyCategory("Fan / Lighting")).toBe(false);
        expect(isEmergencyCategory("Lift / Elevator")).toBe(false);
    });

    it("returns false for civic and unknown names rather than guessing", () => {
        for (const category of CIVIC_LEFTOVERS) {
            expect(isEmergencyCategory(category)).toBe(false);
        }
        expect(isEmergencyCategory("")).toBe(false);
    });

    it("is exactly the set of categories the picker marks as same-day", () => {
        const emergencies = CAMPUS_CATEGORIES.filter((c) => isEmergencyCategory(c));
        expect(emergencies).toEqual([...EMERGENCY_CATEGORIES]);
    });

    it("is typed as campus categories, so an orphan name is a build error", () => {
        // Compile-time half of the subset invariant: EMERGENCY_CATEGORIES is
        // `readonly CampusCategory[]`, so a string outside the union fails to
        // compile and never reaches the runtime assertions above.
        const emergencies: readonly CampusCategory[] = EMERGENCY_CATEGORIES;
        expect(emergencies.every(isCampusCategory)).toBe(true);
    });
});

describe("categoryLabel", () => {
    it("passes a known category through unchanged", () => {
        expect(categoryLabel("Hostel Water")).toBe("Hostel Water");
    });

    it("falls back to the raw value for anything else, so a stray row is never blank", () => {
        expect(categoryLabel("Pothole")).toBe("Pothole");
    });
});

describe("the demo data points at the taxonomy", () => {
    it("every category in the seeded demo exists in the taxonomy", () => {
        const { reports } = buildSeed();
        expect(reports.length).toBeGreaterThan(0);
        for (const report of reports) {
            expect(CAMPUS_CATEGORIES).toContain(report.category);
        }
    });
});
