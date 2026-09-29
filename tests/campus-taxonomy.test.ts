import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

describe("the filing path points at the taxonomy", () => {
    /**
     * Source-text assertions, not imports. `components/feed/new-report-modal.tsx` renders
     * server actions that reach Supabase and Gemini, and a unit test must not import either —
     * so what is proved here is narrower but exactly on point: neither file has re-grown its
     * own private list of categories, and the AI's JSON contract survived the rewrite.
     *
     * The civic names are checked as quoted tokens, because a category name only does damage
     * when a list or a prompt offers it as a category.
     */
    const source = (rel: string) => readFileSync(resolve(__dirname, "..", rel), "utf8");
    const quotedCivic = CIVIC_LEFTOVERS.map((c) => `"${c}"`);

    /**
     * Line comments are stripped before the civic check, because prose is allowed to name the
     * categories it is removing and code is not. Block comments are left alone on purpose —
     * stripping them with a regex would eat the `/*` inside `accept="image/*"`.
     */
    const codeOnly = (src: string) =>
        src
            .split("\n")
            .map((line) => {
                const at = line.indexOf("//");
                return at === -1 ? line : line.slice(0, at);
            })
            .join("\n");

    it("the report picker renders CAMPUS_CATEGORIES instead of its own array", () => {
        const modal = source("components/feed/new-report-modal.tsx");
        expect(modal).toContain("import { CAMPUS_CATEGORIES } from \"@/lib/campus\"");
        expect(modal).toContain("CAMPUS_CATEGORIES.map");
        expect(modal).not.toMatch(/const CATEGORIES\s*=\s*\[/);
        for (const civic of quotedCivic) expect(codeOnly(modal)).not.toContain(civic);
    });

    it("the AI prompt classifies against the campus taxonomy by reference", () => {
        const analyze = source("app/actions/analyze.ts");
        // By reference, so a category added or renamed here reaches the prompt.
        expect(analyze).toContain("CAMPUS_CATEGORIES.join");
        expect(analyze).toContain("EMERGENCY_CATEGORIES.join");
        for (const civic of quotedCivic) expect(codeOnly(analyze)).not.toContain(civic);
    });

    it("the AI fallback is a category the taxonomy offers, never a civic name", () => {
        const analyze = source("app/actions/analyze.ts");
        expect(analyze).toMatch(/const FALLBACK_CATEGORY: CampusCategory = "Other"/);
        expect(analyze).toMatch(/category: FALLBACK_CATEGORY/);
        expect(analyze).not.toMatch(/category:\s*"Pothole"/);
    });

    it("an off-taxonomy model answer is resolved before it leaves the action", () => {
        const analyze = source("app/actions/analyze.ts");
        expect(analyze).toContain("isCampusCategory");
        expect(analyze).toMatch(/category:\s*toCampusCategory\(data\.category\)/);
    });

    it("the JSON contract the AnalysisResult cast depends on is intact", () => {
        // analyze.ts does `data as AnalysisResult`, so these keys and this priority enum are
        // load-bearing for lib/types.ts and must survive any rewrite of the prompt above them.
        const analyze = source("app/actions/analyze.ts");
        for (const key of ['"category"', '"severityScore"', '"description"', '"priority"', '"isEmergency"']) {
            expect(analyze).toContain(key);
        }
        expect(analyze).toContain('"CRITICAL" | "HIGH" | "NORMAL" | "LOW"');
        expect(analyze).toContain('"severityScore": number (1-10, use 9-10 for CRITICAL emergencies)');
        expect(analyze).toContain('"isEmergency": boolean (true for severity >= 9)');
    });
});

describe("the mock surfaces use campus categories", () => {
    /**
     * Seeded charts and placeholder notifications are what a judge or a screenshot sees first.
     * A campus app whose analytics pie reads "Pothole / Street Light / Water Leak" is describing
     * a city, and it is the fastest way for the taxonomy to look optional.
     */
    const source = (rel: string) => readFileSync(resolve(__dirname, "..", rel), "utf8");

    it("every analytics series name is a category the taxonomy has", () => {
        const page = source("app/analytics/page.tsx");
        const names = [...page.matchAll(/name:\s*"([^"]+)"/g)].map((m) => m[1]);
        expect(names.length).toBeGreaterThan(0);
        for (const name of names) {
            expect(CAMPUS_CATEGORIES).toContain(name);
        }
    });

    it("the seeded notification mentions a campus category, not a city one", () => {
        const dropdown = source("components/ui/notifications-dropdown.tsx");
        for (const civic of CIVIC_LEFTOVERS) {
            expect(dropdown).not.toContain(civic);
        }
    });

    it("the i18n category labels name campus categories in both languages", () => {
        // lib/i18n/index.tsx types the dictionaries as `typeof en` and assigns both, so a key
        // added to one file and not the other is already a compile error. This checks the
        // labels themselves, which no type can.
        const filters = (rel: string) => {
            const dict = JSON.parse(source(rel)) as { home: { filter: Record<string, string> } };
            return dict.home.filter;
        };

        for (const rel of ["lib/i18n/en.json", "lib/i18n/hi.json"]) {
            const filter = filters(rel);
            expect(Object.keys(filter)).toEqual(["all", "roadPaving", "cleanliness", "fanLighting", "plumbing"]);
        }

        // The English labels are the category names themselves and must exist verbatim.
        const en = filters("lib/i18n/en.json");
        for (const [key, label] of Object.entries(en)) {
            if (key === "all") continue;
            expect(CAMPUS_CATEGORIES).toContain(label);
        }
    });
});
