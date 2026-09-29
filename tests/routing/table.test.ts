import { describe, expect, it } from "vitest";
import {
    previewRoute,
    resolveRoute,
    rulesWithIneligibleOfficer,
    wouldLeaveUnrouted,
    wouldMoveIncumbent,
} from "@/lib/routing";
import { CASES } from "./table-cases";
import {
    ADMIN_PRIYA,
    BROKEN_RULE_IDS,
    OFFICER_KARTHIK,
    OFFICER_MEERA,
    OFFICER_RENU,
    RULES,
    VENUE_AB1,
    VENUE_BOYS_HOSTELS,
    VENUE_CANTEEN,
    VENUE_GIRLS_HOSTELS,
    VENUE_LIBRARY,
    VENUE_MAIN_GATE,
    VENUE_MESS,
} from "./fixture";

/**
 * The routing table, driven from `tests/routing/fixture.ts`.
 *
 * Every row is a complaint shape and the answer the map must give. `sql-agreement`
 * pins the same rows against the SQL text; this file pins them against the pure
 * engine the admin's preview uses. Between them the two engines cannot disagree
 * without something failing — and the specific rows called out below are the
 * ones that decide whether a complaint gets worked or dies quietly.
 */


describe("routing resolver, table-driven", () => {
    it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
        const decision = resolveRoute(RULES, { category: c.category, venue: c.venue });

        expect(decision.reason, "reason").toBe(c.reason);
        expect(decision.officerId, "officer").toBe(c.officerId);
        expect(decision.matchedRuleId, "matched rule").toBe(c.matchedRuleId);
        expect(decision.usedBackup, "used backup").toBe(c.usedBackup === true);

        if (c.tier !== undefined) expect(decision.tier, "tier").toBe(c.tier);
        if (c.because) expect(decision.unroutedBecause, "why unrouted").toBe(c.because);
    });

    it("covers the four reasons the enum allows, and the ordering the owner asked for", () => {
        const reasons = new Set(CASES.map((c) => c.reason));
        expect([...reasons].sort()).toEqual(
            ["backup", "category-rule", "unrouted", "venue-rule"]
        );

        // venue-rule beats category-rule, and category-rule beats unrouted, on the
        // SAME category — which is the only way the claim means anything.
        expect(
            resolveRoute(RULES, { category: "Cleanliness", venue: VENUE_CANTEEN }).reason
        ).toBe("venue-rule");
        expect(
            resolveRoute(RULES, { category: "Cleanliness", venue: VENUE_LIBRARY }).reason
        ).toBe("category-rule");
        expect(
            resolveRoute(RULES, { category: "Medical", venue: null }).reason
        ).toBe("unrouted");
    });

    it("states the backup-versus-category precedence it is committing to", () => {
        // Mess Food @ Mess: the venue rule's primary is a citizen with an eligible
        // deputy, and the category rule behind it has a WORKING primary. This
        // engine answers `backup` (the deputy), not `category-rule` (the working
        // fallback) — i.e. `backup` is a property of the rule that matched, not a
        // tier below the category tier. The owner's brief lists the four reasons in
        // an order that can also be read the other way, so the choice is pinned
        // here rather than left implicit: if the intent is that no deputy may take
        // a case a working primary would have caught, both `route_report()` and
        // `decideFromRule()` have to change together, and THIS row is what fails.
        const decision = resolveRoute(RULES, { category: "Mess Food", venue: VENUE_MESS });
        expect(decision.reason).toBe("backup");
        expect(decision.usedBackup).toBe(true);
        expect(decision.matchedRuleId).toBe("r-mess");
    });

    it("refuses to name a citizen or a deleted user as the officer, anywhere in the map", () => {
        const broken = rulesWithIneligibleOfficer(RULES).map((r) => r.id).sort();
        expect(broken).toEqual([...BROKEN_RULE_IDS].sort());

        for (const c of CASES) {
            const decision = resolveRoute(RULES, { category: c.category, venue: c.venue });
            // A report is never handed to somebody whose role is not official/admin.
            if (!decision.officerId) continue;
            const rule = RULES.find((r) => r.id === decision.matchedRuleId);
            const role =
                decision.officerId === rule?.officerId ? rule?.officerRole : rule?.backupRole;
            expect(["official", "admin"], `${c.name}: ${decision.officerId}`).toContain(role);
        }
    });

    it("makes previewRoute answer exactly what resolveRoute answers", () => {
        for (const c of CASES) {
            const target = { category: c.category, venue: c.venue };
            const direct = resolveRoute(RULES, target);
            const preview = previewRoute(RULES, target);

            expect(preview.reason, c.name).toBe(direct.reason);
            expect(preview.officerId, c.name).toBe(direct.officerId);
            expect(preview.matchedRuleId, c.name).toBe(direct.matchedRuleId);
            expect(preview.usedBackup, c.name).toBe(direct.usedBackup);
        }
    });

    it("warns before a rule change would uncover a category", () => {
        // Removing the Parking fallback leaves Parking with nothing: the preview on
        // the edited map says so, which is the whole reason the simulator exists.
        const withoutParking = RULES.filter((r) => r.id !== "r-parking-any");
        expect(wouldLeaveUnrouted(withoutParking, { category: "Parking", venue: VENUE_MAIN_GATE })).toBe(true);
        expect(wouldLeaveUnrouted(RULES, { category: "Parking", venue: VENUE_MAIN_GATE })).toBe(false);
    });

    it("shows an admin the consequences of a rule that cannot fire", () => {
        const preview = previewRoute(RULES, { category: "Plumbing", venue: null });
        expect(preview.reason).toBe("unrouted");
        expect(preview.warnings.join(" ")).toMatch(/role, not another rule/i);
    });

    it("flags the missing venue rather than pretending the map is fine", () => {
        // reports.venue is NULL for every row today, so this is the ordinary case
        // and the preview has to say it out loud.
        const preview = previewRoute(RULES, { category: "Hostel Water", venue: null });
        expect(preview.warnings.join(" ")).toMatch(/only a category fallback/i);
        expect(preview.fellBackToCategoryTier).toBe(false); // no venue was offered at all
    });

    it("names the venue that has no rule of its own", () => {
        const preview = previewRoute(RULES, { category: "Hostel Water", venue: VENUE_GIRLS_HOSTELS });
        expect(preview.fellBackToCategoryTier).toBe(true);
        expect(preview.warnings.join(" ")).toMatch(/no rule of its own/i);
    });

    it("tells the admin when a change would move a case off its current owner", () => {
        const decision = resolveRoute(RULES, { category: "Hostel Water", venue: VENUE_BOYS_HOSTELS });
        expect(wouldMoveIncumbent(decision, null)).toBe(true);
        expect(wouldMoveIncumbent(decision, OFFICER_RENU)).toBe(false);
        expect(wouldMoveIncumbent(decision, OFFICER_MEERA)).toBe(true);

        // An unrouted decision never "moves" anything: there is nobody to move it to.
        const parked = resolveRoute(RULES, { category: "Plumbing", venue: null });
        expect(wouldMoveIncumbent(parked, OFFICER_MEERA)).toBe(false);
    });
});
