import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
    byRoutedQueueOrder,
    isEligibleOfficerRole,
    sortQueue,
    matchesScope,
    parseQueueScope,
    QUEUE_SCOPES,
    EMERGENCY_SEVERITY,
    isEmergencyRow,
    rulesFromRows,
    unroutedFromRow,
    officerFromRow,
    type QueueSortable,
    type RoutingRuleRow,
    type UnroutedReportRow,
} from "@/lib/routing";

/**
 * The queue read: ordering, scope, and the row mapping in between.
 *
 * `get_my_routed_queue()` is the only thing that decides what an officer sees as
 * theirs, and it is SECURITY INVOKER with the caller resolved inside Postgres. That
 * cannot be executed here — there are no credentials — so this file tests the three
 * things that ARE pure (the order, the scope predicate, the row mapping) and asserts
 * the shape of the SQL and of the action as text, which is what makes "you cannot ask
 * for another officer's queue" a claim rather than a hope.
 */

const QUEUE_SQL = readFileSync(
    resolve(__dirname, "../../supabase/migrations/0112_routing_functions.sql"),
    "utf8"
);
const ACTIONS = readFileSync(resolve(__dirname, "../../app/actions/routing.ts"), "utf8");

const row = (over: Partial<QueueSortable>): QueueSortable => ({
    severity: 5,
    created_at: "2026-09-01T00:00:00Z",
    id: "r-0",
    ...over,
});

describe("queue ordering", () => {
    it("puts the worst case first regardless of age", () => {
        const ordered = sortQueue([
            row({ id: "old-urgent", severity: 9, created_at: "2026-08-01T00:00:00Z" }),
            row({ id: "new-trivial", severity: 2, created_at: "2026-09-20T00:00:00Z" }),
        ]);

        expect(ordered.map((item) => item.id)).toEqual(["old-urgent", "new-trivial"]);
    });

    it("metes out equal severity by who waited longer", () => {
        const ordered = sortQueue([
            row({ id: "later", severity: 7, created_at: "2026-09-10T00:00:00Z" }),
            row({ id: "earlier", severity: 7, created_at: "2026-09-02T00:00:00Z" }),
        ]);

        expect(ordered.map((item) => item.id)).toEqual(["earlier", "later"]);
    });

    it("is total, so identical rows never tie on input order", () => {
        const a = row({ id: "aaa", severity: 4, created_at: "2026-09-01T00:00:00Z" });
        const b = row({ id: "bbb", severity: 4, created_at: "2026-09-01T00:00:00Z" });

        expect(byRoutedQueueOrder(a, b)).toBe(-1);
        expect(byRoutedQueueOrder(b, a)).toBe(1);
    });

    it("does not mutate the caller's array", () => {
        const input = [row({ id: "b", severity: 1 }), row({ id: "a", severity: 8 })];
        const snapshot = input.map((item) => item.id);

        sortQueue(input);
        expect(input.map((item) => item.id)).toEqual(snapshot);
    });

    it("agrees with the ORDER BY the SQL actually writes", () => {
        // Text, not behaviour: this asserts the comparator mirrors the statement, and
        // that the statement is the one the queue's copy promises.
        expect(QUEUE_SQL).toMatch(
            /order by r\.severity desc, r\.created_at asc, a\.id asc/i
        );
    });

    it("counts an emergency at the severity the campus uses", () => {
        expect(isEmergencyRow(row({ severity: EMERGENCY_SEVERITY }))).toBe(true);
        expect(isEmergencyRow(row({ severity: EMERGENCY_SEVERITY - 1 }))).toBe(false);
    });
});

describe("queue scope", () => {
    it("offers exactly the three scopes, with all as the default", () => {
        expect([...QUEUE_SCOPES].sort()).toEqual(["all", "mine", "unrouted"]);
        expect(parseQueueScope(undefined)).toBe("all");
    });

    it("falls back to all on anything it does not recognise", () => {
        // A query parameter is user-controlled text. An unrecognised scope must show
        // the whole queue rather than throwing or silently showing nothing: this page
        // degrades, and a scope that hid cases on a typo is the failure it exists to
        // prevent.
        for (const junk of ["", "someone-else's", "MINE", "all; delete", "null"]) {
            expect(parseQueueScope(junk)).toBe("all");
        }
    });

    it("narrows a list without ever widening it", () => {
        const rows = [
            { isMine: true, isUnrouted: false },
            { isMine: false, isUnrouted: true },
            { isMine: false, isUnrouted: false },
        ];

        expect(rows.filter((item) => matchesScope("mine", item))).toHaveLength(1);
        expect(rows.filter((item) => matchesScope("unrouted", item))).toHaveLength(1);
        // `all` is the superset, always.
        expect(rows.filter((item) => matchesScope("all", item))).toHaveLength(rows.length);
    });
});

describe("whose queue it is, as text that cannot be fudged", () => {
    it("the SQL function takes no parameter at all", () => {
        expect(QUEUE_SQL).toMatch(/function get_my_routed_queue\(\s*\)/i);
        expect(QUEUE_SQL).toMatch(/where a\.officer_id = auth\.uid\(\)/i);
    });

    it("the action takes no parameter either, so there is nothing to forge", () => {
        // Two halves of one property. If the action accepted an officer id, the
        // database-side filter would still be auth.uid() — but the signature being
        // empty is what stops a future caller passing one and believing it mattered.
        const signature = ACTIONS.match(/export async function getMyRoutedQueue\(([^)]*)\)/);
        expect(signature, "getMyRoutedQueue signature").not.toBeNull();
        expect(signature![1].trim()).toBe("");
        expect(ACTIONS).toMatch(/supabase\.rpc\("get_my_routed_queue"\)/);
    });

    it("the function is invoker, so the assignment policy stacks on top", () => {
        const start = QUEUE_SQL.indexOf("function get_my_routed_queue(");
        const block = QUEUE_SQL.slice(start, QUEUE_SQL.indexOf("commit;", start));
        expect(block).not.toMatch(/security\s+definer/i);
    });
});

describe("row mapping fails closed", () => {
    const baseRow: RoutingRuleRow = {
        id: "rule-1",
        category: "Plumbing",
        venue: "Library",
        officer_id: "u-1",
        officer_name: "Nobody",
        officer_role: "citizen",
        backup_officer_id: null,
        backup_name: null,
        backup_role: null,
        active: true,
        note: null,
        updated_at: null,
    };

    it("maps an unrecognised role to null rather than guessing one", () => {
        // Guessing 'citizen' for a row that simply was not there would be a lie about
        // data, and guessing 'official' would hand a complaint to a stranger. null
        // means "cannot be proven to be an officer", which is what the resolver acts
        // on. A real 'citizen' value is kept as 'citizen' because the database said
        // so — refusing it is the resolver's job, not the mapper's.
        for (const role of ["wizard", "", null, undefined]) {
            const rule = rulesFromRows([{ ...baseRow, officer_role: role as string | null }])[0]!;
            expect(rule.officerRole).toBeNull();
        }

        const citizen = rulesFromRows([{ ...baseRow, officer_role: "citizen" }])[0]!;
        expect(citizen.officerRole).toBe("citizen");
        expect(isEligibleOfficerRole(citizen.officerRole)).toBe(false);
    });

    it("accepts the two roles that may own work", () => {
        expect(rulesFromRows([{ ...baseRow, officer_role: "official" }])[0]!.officerRole).toBe("official");
        expect(rulesFromRows([{ ...baseRow, officer_role: "admin" }])[0]!.officerRole).toBe("admin");
    });

    it("collapses an empty venue to the fallback tier's null", () => {
        // A '' would occupy the same slot as NULL in the UI while failing to match the
        // category tier in the resolver, and the two would disagree about what the
        // rule means.
        for (const venue of ["", "   ", null]) {
            expect(rulesFromRows([{ ...baseRow, venue: venue as string | null }])[0]!.venue).toBeNull();
        }
    });

    it("treats a report with no route row as unrouted, with no rule to blame", () => {
        const missing: UnroutedReportRow = {
            report_id: "r-1",
            category: "Transport",
            venue: null,
            severity: 3,
            status: "OPEN",
            description: null,
            created_at: "2026-09-01T00:00:00Z",
            matched_rule_id: null,
            officer_id: null,
            attempted_at: null,
        };

        const report = unroutedFromRow(missing);
        expect(report.ruleExists).toBe(false);
        expect(report.reason).toBe("unrouted");

        const brokenRule = unroutedFromRow({ ...missing, matched_rule_id: "rule-9" });
        expect(brokenRule.ruleExists).toBe(true);
    });

    it("drops an officer option the resolver would refuse to use", () => {
        expect(officerFromRow({ id: "u-2", name: "Reporter", role: "citizen" })).toBeNull();
        expect(officerFromRow({ id: "u-3", name: "Arjun", role: "official" })).toMatchObject({
            id: "u-3",
        });
    });
});
