import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
    ROUTE_TIERS,
    SEARCH_TIERS,
    compareRuleCandidates,
    previewRoute,
    resolveRoute,
    wouldLeaveUnrouted,
    wouldMoveIncumbent,
    type RouteReason,
    type RoutingRule,
} from "@/lib/routing";
import { RULES, TIER_CASES, OFFICER, UNMAPPED_CATEGORY } from "./fixtures/rules";

/**
 * The resolver, tested as pure logic — plus the one cross-check that matters most.
 *
 * WHAT THIS CAN AND CANNOT PROVE, stated before the assertions rather than after
 * a green tick:
 *
 *   CAN prove: given a rule set, the TypeScript resolver picks this officer for
 *              this category and venue, in this tier order, with these reasons.
 *   CAN prove: the SQL resolver's *text* still contains the predicates this file
 *              mirrors, and refuses to run when it contains predicates that are
 *              not mirrored. A change to `0111`'s WHERE clause therefore breaks a
 *              test here rather than making the two implementations quietly
 *              disagree — which is the whole hazard of having them be two.
 *   CANNOT prove: that the SQL actually behaves that way. There are no real
 *              Supabase credentials in this repo (`.env.local` is placeholders),
 *              so no migration is ever applied, no trigger fires, and no queue is
 *              read from a database here. The SQL half is text, and text proves a
 *              policy is PRESENT AND NOT LEAKING — not that it is CORRECT.
 *              `supabase/verify_*.sql` in this repo is the shape of the other half:
 *              assertions a human runs once against a real project.
 *
 * So: the TypeScript resolver is real, exercised logic. The SQL side is a drift
 * detector, not a behavioural test, and every claim below is worded that way.
 */

const MIGRATIONS = resolve(__dirname, "../../supabase/migrations");
const ROUTE_REPORT = readFileSync(resolve(MIGRATIONS, "0111_route_report.sql"), "utf8");

/* ------------------------------------------------------------------ the map */

describe("tier selection, over the shared fixture", () => {
    it.each(TIER_CASES)("$name", ({ category, venue, reason, officerId, matchedRuleId }) => {
        const decision = resolveRoute(RULES, { category, venue });

        expect(decision.reason).toBe(reason);
        expect(decision.officerId).toBe(officerId);
        expect(decision.matchedRuleId).toBe(matchedRuleId);
    });

    it("never routes to a citizen, and never claims it did", () => {
        // The rule for `Mess Food` names a citizen as its primary. The point is not
        // only that the citizen does not get the case — it is that the recorded
        // reason is `backup` rather than `venue-rule`, so the audit trail does not
        // tell the next reader that the map's stated owner took the work.
        const decision = resolveRoute(RULES, { category: "Mess Food", venue: "Mess" });

        expect(decision.officerId).toBe(OFFICER.priya.id);
        expect(decision.reason).toBe("backup");
        expect(decision.usedBackup).toBe(true);
        expect(decision.officerId).not.toBe(OFFICER.citizen.id);
    });

    it("treats a vanished users row and a citizen identically: both are nobody", () => {
        const missing = resolveRoute(RULES, { category: "Electricity", venue: null });
        const citizen = resolveRoute(RULES, { category: "Wi-Fi / Network", venue: null });

        expect(missing.reason).toBe("unrouted");
        expect(citizen.reason).toBe("backup");
        // The distinction the admin pile needs: both are unroutable at the primary,
        // and only one of them is a missing *person* rather than a missing *rule*.
        expect(missing.unroutedBecause).toBe("ineligible-officer");
        expect(missing.matchedRuleId).not.toBeNull();
    });

    it("distinguishes 'no rule exists' from 'the rule's officer is gone'", () => {
        const unmapped = resolveRoute(RULES, { category: UNMAPPED_CATEGORY, venue: null });
        const broken = resolveRoute(RULES, { category: "Electricity", venue: null });

        expect(unmapped.reason).toBe("unrouted");
        expect(broken.reason).toBe("unrouted");
        expect(unmapped.unroutedBecause).toBe("no-rule");
        expect(broken.unroutedBecause).toBe("ineligible-officer");
        expect(unmapped.matchedRuleId).toBeNull();
        expect(broken.matchedRuleId).not.toBeNull();
    });

    it("lets a disabled rule win nothing, at either tier", () => {
        // Parking has a disabled venue rule and a live fallback. The venue rule is
        // the more specific one, so "disabled" has to actually mean "off" — if
        // specificity alone decided, the case would go to a rule the admin switched
        // off and switched off for a reason.
        const withDisabled = resolveRoute(RULES, { category: "Parking", venue: "Parking" });
        expect(withDisabled.reason).toBe("category-rule");
        expect(withDisabled.officerId).toBe(OFFICER.renu.id);

        const onlyDisabled = RULES.filter((rule) => rule.id === "rule-parking-venue");
        expect(resolveRoute(onlyDisabled, { category: "Parking", venue: "Parking" }).reason).toBe(
            "unrouted"
        );
    });

    it("cannot be made to match a NULL venue against a venue rule", () => {
        // The `= NULL` semantics the fallback design leans on: a report with no
        // venue must never be captured by a rule that names a place, or an unmapped
        // complaint would be handed to the officer for some place nobody mentioned.
        const venueRules = RULES.filter((rule) => rule.venue !== null);
        const decision = resolveRoute(venueRules, { category: "Hostel Water", venue: null });

        expect(decision.reason).toBe("unrouted");
        expect(decision.matchedRuleId).toBeNull();
    });

    it("refuses every tier when the map is empty", () => {
        expect(resolveRoute([], { category: "Electricity", venue: "Main Gate" })).toMatchObject({
            reason: "unrouted",
            officerId: null,
            tier: null,
        });
    });
});

/* ---------------------------------------------------------------- ordering */

describe("candidate ordering", () => {
    it("prefers the most recently updated rule, matching the SQL's tie-break", () => {
        const older: RoutingRule = { ...RULES[1], id: "older", updatedAt: "2026-01-01T00:00:00Z" };
        const newer: RoutingRule = { ...RULES[1], id: "newer", updatedAt: "2026-06-01T00:00:00Z" };

        expect(compareRuleCandidates(newer, older)).toBeLessThan(0);
        // Input order must not decide the outcome.
        expect(resolveRoute([older, newer], { category: "Hostel Water", venue: null }).matchedRuleId)
            .toBe("newer");
        expect(resolveRoute([newer, older], { category: "Hostel Water", venue: null }).matchedRuleId)
            .toBe("newer");
    });

    it("puts a rule with no updated_at last, which is `nulls last`", () => {
        const stamped: RoutingRule = { ...RULES[1], id: "stamped", updatedAt: "2020-01-01T00:00:00Z" };
        const unstamped: RoutingRule = { ...RULES[1], id: "unstamped", updatedAt: null };

        expect(compareRuleCandidates(stamped, unstamped)).toBeLessThan(0);
    });

    it("is total: two rules identical except for id never tie", () => {
        const a: RoutingRule = { ...RULES[1], id: "aaa", updatedAt: "2026-01-01T00:00:00Z" };
        const b: RoutingRule = { ...RULES[1], id: "bbb", updatedAt: "2026-01-01T00:00:00Z" };

        expect(compareRuleCandidates(a, b)).toBe(-1);
        expect(compareRuleCandidates(b, a)).toBe(1);
        expect(compareRuleCandidates(a, a)).toBe(0);
    });
});

/* ---------------------------------------------------------------- preview */

describe("previewRoute, the admin's simulator", () => {
    it("answers the same question the resolver answers", () => {
        const target = { category: "Hostel Water", venue: "Hostels - Girls" };
        const preview = previewRoute(RULES, target);

        expect(preview.reason).toBe(resolveRoute(RULES, target).reason);
        expect(preview.officerId).toBe(OFFICER.arjun.id);
        expect(preview.matchedRuleId).toBe("rule-hostel-girls");
    });

    it("shows the tier that won and every rule it looked past", () => {
        const preview = previewRoute(RULES, { category: "Parking", venue: "Parking" });

        // The disabled venue rule is still listed, marked inactive: an admin
        // wondering why the fallback answered has to be able to see the rule that
        // did not.
        expect(preview.considered.map((rule) => rule.ruleId)).toContain("rule-parking-venue");
        expect(preview.considered.find((rule) => rule.ruleId === "rule-parking-venue")?.active)
            .toBe(false);
        expect(preview.considered.find((rule) => rule.ruleId === "rule-parking-any")?.active).toBe(true);
    });

    it("names the venue as uncovered when the fallback is what answered", () => {
        const preview = previewRoute(RULES, { category: "Hostel Water", venue: "Hostels - Boys" });

        expect(preview.fellBackToCategoryTier).toBe(true);
        expect(preview.warnings.join(" ")).toMatch(/category fallback/i);
    });

    it("warns that a case with no venue can only ever be caught by the fallback", () => {
        const preview = previewRoute(RULES, { category: "Hostel Water", venue: null });

        expect(preview.warnings.join(" ")).toMatch(/only a category fallback/i);
    });

    it("says when a rule fired but its officer is the problem, not the map", () => {
        const preview = previewRoute(RULES, { category: "Electricity", venue: null });

        expect(preview.reason).toBe("unrouted");
        expect(preview.warnings.join(" ")).toMatch(/neither its officer nor its backup/i);
    });

    it("flags a category outside the campus vocabulary without refusing to route it", () => {
        // Advisory: legacy rows and a renamed category must still resolve, so an
        // unknown category is a warning and not a veto.
        const preview = previewRoute(RULES, { category: "Slipway", venue: null });

        expect(preview.categoryIsKnown).toBe(false);
        expect(preview.reason).toBe("unrouted");
        expect(preview.warnings.join(" ")).toMatch(/lib\/campus\.ts/);
    });

    it("flags a venue that is not one of the campus places", () => {
        const preview = previewRoute(RULES, { category: "Hostel Water", venue: "Hostel B, block 4" });

        expect(preview.venueIsKnown).toBe(false);
        expect(preview.warnings.join(" ")).toMatch(/not one of the campus places/i);
    });

    it("normalises the blank a browser sends into the fallback tier's null", () => {
        // `''` and `null` are the same slot in the map, and `0112`'s
        // `nullif(btrim(...), '')` is what makes them so here too. Left as `''` the
        // preview would look for a venue literally named empty string.
        const blank = previewRoute(RULES, { category: "Hostel Water", venue: "  " });
        const nothing = previewRoute(RULES, { category: "Hostel Water", venue: null });

        expect(blank.target.venue).toBeNull();
        expect(blank.reason).toBe(nothing.reason);
    });

    it("resolves an unsaved draft over the saved map rather than beside it", () => {
        // The draft occupies the same (category, venue) slot as `rule-hostel-girls`,
        // so the preview must not see two rules for one place.
        const draft: RoutingRule = {
            ...RULES[0],
            id: "draft",
            officerId: OFFICER.priya.id,
            officerName: OFFICER.priya.name,
            officerRole: OFFICER.priya.role,
        };
        const merged = [
            ...RULES.filter((rule) => !(rule.category === draft.category && rule.venue === draft.venue)),
            draft,
        ];

        const preview = previewRoute(merged, { category: "Hostel Water", venue: "Hostels - Girls" });
        expect(preview.officerId).toBe(OFFICER.priya.id);
        expect(preview.matchedRuleId).toBe("draft");
    });

    it("wouldLeaveUnrouted agrees with the resolver on every fixture case", () => {
        for (const testCase of TIER_CASES) {
            expect(wouldLeaveUnrouted(RULES, { category: testCase.category, venue: testCase.venue })).toBe(
                testCase.reason === "unrouted"
            );
        }
    });
});

/* -------------------------------------------------- never steal a live case */

describe("re-routing leaves work an officer has already touched alone", () => {
    it("reports a move when the case has no incumbent yet", () => {
        const decision = resolveRoute(RULES, { category: "Hostel Water", venue: "Hostels - Girls" });

        expect(wouldMoveIncumbent(decision, null)).toBe(true);
    });

    it("reports no move when the map's answer is the incumbent", () => {
        const decision = resolveRoute(RULES, { category: "Hostel Water", venue: "Hostels - Girls" });

        expect(wouldMoveIncumbent(decision, OFFICER.arjun.id)).toBe(false);
    });

    it("reports a move when the map now points elsewhere", () => {
        const decision = resolveRoute(RULES, { category: "Hostel Water", venue: "Hostels - Girls" });

        expect(wouldMoveIncumbent(decision, OFFICER.renu.id)).toBe(true);
    });

    it("never reports a move for an unrouted case, because there is nobody to move it to", () => {
        // The SQL's conflict guard is written the same way: an unrouted resolution
        // does not touch an existing assignment, so a broken map cannot clear a
        // live case off an officer's list.
        const decision = resolveRoute(RULES, { category: UNMAPPED_CATEGORY, venue: null });

        expect(wouldMoveIncumbent(decision, OFFICER.arjun.id)).toBe(false);
        expect(decision.officerId).toBeNull();
    });

    /**
     * The half this file cannot test, tested as text instead.
     *
     * "An officer has already acted on it" is a fact about `report_updates`, and
     * only the database can join it. So the assertion here is that the guard is
     * written at all, and that it is written on the CONFLICT path rather than as an
     * early return — because an early return would leave the divergence invisible,
     * which is the "I changed the map and nothing happened" mystery.
     */
    it("pins the guard to a report_updates existence test in the SQL", () => {
        expect(ROUTE_REPORT).toMatch(/exists\s*\(\s*select 1 from report_updates ru where ru\.report_id = p_report_id\s*\)/i);
        // And the guard has to be joined to the officer actually changing, or a
        // re-run over a stable map would be recorded as a conflict.
        expect(ROUTE_REPORT).toMatch(/v_previous\.officer_id is distinct from v_officer/i);
    });
});

/* --------------------------------------- the SQL mirror, and its own limits */

/**
 * The conditions this file knows how to evaluate, keyed by the exact SQL text.
 *
 * The map is the test. If `0111` gains, loses or rewrites a condition in a tier's
 * WHERE clause, the extracted text no longer matches a key here, `mirror()` throws,
 * and the suite fails with the unknown predicate named. That is a drift detector,
 * and it is deliberately not a general SQL evaluator: generalising it would mean
 * writing a database, and a hand-written database is the thing being checked.
 */
const SQL_CONDITIONS: Record<string, (rule: RoutingRule, target: { category: string; venue: string | null }) => boolean> = {
    "rr.active = true": (rule) => rule.active === true,
    "rr.category = v_report.category": (rule, target) => rule.category === target.category,
    "rr.venue = v_report.venue": (rule, target) =>
        // SQL `=` with either side NULL is not true. That is the fallback design,
        // and the mirror has to reproduce it exactly rather than "helpfully"
        // treating NULL as equal — which would route an unplaced complaint into a
        // named officer's queue.
        rule.venue !== null && target.venue !== null && rule.venue === target.venue,
    "rr.venue is null": (rule) => rule.venue === null,
};

function extractTierWhere(sql: string, fromMarker: string, toMarker: string): string[] {
    const start = sql.indexOf(`-- tier: ${fromMarker}`);
    const end = toMarker ? sql.indexOf(`-- tier: ${toMarker}`, start) : sql.length;
    if (start === -1 || end === -1) throw new Error(`tier marker "${fromMarker}" not found in 0111`);

    const block = sql.slice(start, end);
    const where = block.match(/where([\s\S]*?)order by/i);
    if (!where) throw new Error(`no WHERE clause found for tier "${fromMarker}"`);

    return where[1]
        .split(/\band\b/i)
        .map((part) => part.replace(/\s+/g, " ").trim().replace(/;$/, ""))
        .filter(Boolean);
}

function mirrorResolve(rules: readonly RoutingRule[], target: { category: string; venue: string | null }) {
    for (const tier of SEARCH_TIERS) {
        const next = tier === "venue-rule" ? "category-rule" : "backup";
        const conditions = extractTierWhere(ROUTE_REPORT, tier, next);

        for (const condition of conditions) {
            if (!SQL_CONDITIONS[condition]) {
                throw new Error(
                    `0111's ${tier} tier applies "${condition}", which tests/routing does not mirror. ` +
                        `The two implementations have drifted: update the mirror, or revert the SQL.`
                );
            }
        }

        const matched = rules
            .filter((rule) => conditions.every((condition) => SQL_CONDITIONS[condition](rule, target)))
            .sort(compareRuleCandidates)[0];

        if (matched) return { tier, rule: matched };
    }
    return null;
}

describe("the TypeScript resolver and route_report() agree on every fixture row", () => {
    it("finds the four tier markers, in the order the resolver searches", () => {
        const markers = [...ROUTE_REPORT.matchAll(/--\s*tier:\s*([a-z-]+)/g)].map((match) => match[1]);

        // Pinned to the pure module's own list, so a rename on one side fails here.
        expect(markers).toEqual([...ROUTE_TIERS]);
        expect(markers).toEqual(["venue-rule", "category-rule", "backup", "unrouted"]);
    });

    it("searches exactly two tiers, and both are mirrored", () => {
        expect(SEARCH_TIERS).toEqual(["venue-rule", "category-rule"]);
        // The mirror throws on an unmirrored condition, so calling it at all is the
        // assertion that the two WHERE clauses are still the two this file knows.
        expect(() => mirrorResolve(RULES, { category: "Hostel Water", venue: null })).not.toThrow();
    });

    it.each(TIER_CASES)("mirrors the tier for: $name", ({ category, venue, matchedRuleId }) => {
        const mirrored = mirrorResolve(RULES, { category, venue });
        const ts = resolveRoute(RULES, { category, venue });

        // The SQL mirror returns the rule the tier search lands on. For an unmapped
        // category there is no rule in either implementation, so both are null and
        // the comparison is still a comparison.
        expect(mirrored?.rule.id ?? null).toBe(matchedRuleId);
        expect(ts.matchedRuleId).toBe(matchedRuleId);
        expect(mirrored?.tier ?? null).toBe(ts.tier);
    });

    it("refuses to compare when the SQL predicate text is changed unknowingly", () => {
        // A falsification check: if the detector could not notice a changed
        // predicate, every agreement assertion above would be vacuous.
        const tampered = ROUTE_REPORT.replace("rr.venue is null", "rr.venue is not null");
        expect(() => {
            const conditions = extractTierWhere(tampered, "category-rule", "backup");
            conditions.forEach((condition) => {
                if (!SQL_CONDITIONS[condition]) throw new Error(`unmirrored: ${condition}`);
            });
        }).toThrow(/unmirrored|drifted/);
    });

    it("keeps the eligibility test the same pair of roles in both implementations", () => {
        const sqlRoleChecks = ROUTE_REPORT.match(/u\.role in \('official', 'admin'\)/gi) ?? [];
        // Primary and backup, tested separately: two doors, one definition.
        expect(sqlRoleChecks.length).toBeGreaterThanOrEqual(2);
    });

    it("orders candidates in SQL exactly as compareRuleCandidates orders them", () => {
        expect(ROUTE_REPORT).toMatch(
            /order by rr\.updated_at desc nulls last, rr\.id/i
        );
    });

    it("writes the assignment with the conflict clause the queue depends on", () => {
        // `on conflict (report_id, officer_id) do nothing` is what keeps a re-run of
        // the trigger from duplicating an assignment row and from rewriting
        // assigned_at, which the "waiting" column sorts on.
        expect(ROUTE_REPORT).toMatch(/on conflict \(report_id, officer_id\) do nothing/i);
    });

    it("is a security definer function with a pinned search path", () => {
        expect(ROUTE_REPORT).toMatch(/create or replace function route_report\(p_report_id uuid\)/i);
        expect(ROUTE_REPORT).toMatch(/security definer/i);
        expect(ROUTE_REPORT).toMatch(/set search_path = public/i);
    });

    it("routes every new report and re-resolves only category and venue", () => {
        expect(ROUTE_REPORT).toMatch(/create trigger reports_route_on_insert\s+after insert on reports/i);
        expect(ROUTE_REPORT).toMatch(
            /when \(\s*old\.category is distinct from new\.category\s+or old\.venue is distinct from new\.venue\s*\)/i
        );
    });

    it("records only the five reasons 0110's check constraint allows", () => {
        const tables = readFileSync(resolve(MIGRATIONS, "0110_routing_tables.sql"), "utf8");
        const allowed = tables.match(/reason in\s*\(([^)]*)\)/i)?.[1] ?? "";
        const values = allowed.split(",").map((value) => value.trim().replace(/'/g, ""));

        const automatic: RouteReason[] = [...ROUTE_TIERS];
        for (const reason of automatic) expect(values).toContain(reason);
        // `manual` is the admin override, which no tier can produce.
        expect(values).toContain("manual");
    });
});
