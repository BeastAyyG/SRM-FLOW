import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import { resolveRoute, sortQueue, type RoutingRule } from "@/lib/routing";
import { CASES } from "./table-cases";
import { RULES } from "./fixture";

/**
 * The routing migrations, asserted as TEXT.
 *
 * WHAT THIS CAN PROVE, stated exactly because a green check invites over-trust:
 * that a policy is present, that it is not obviously leaking, that a revoke is
 * written, that a grant is narrow, that the resolver's tier blocks appear in a
 * stated order with stated predicates, and that this order and those predicates
 * produce the same answer as the TypeScript engine for every fixture row.
 *
 * WHAT IT CANNOT PROVE: that any of it is CORRECT. No migration is applied, no
 * trigger fires, no queue is read from a database — this environment holds
 * placeholder Supabase credentials only. A `using (officer_id = auth.uid())` that
 * named the WRONG column would pass every check in this file. Text assertions are
 * a floor under the design, not evidence about a running system; the live checks
 * are `supabase/verify_fixes.sql` and a human with real credentials.
 *
 * The TS/SQL agreement reads the tier BLOCKS out of the migration in file order
 * and applies each block's predicate to the fixture rows. Change the SQL's order
 * and the per-row comparison moves; change a predicate's text and the fragment
 * assertion fails; change the TypeScript engine and the same comparison fails
 * against the file as written. Drift detection, not a Postgres simulation.
 */

const MIGRATIONS = resolve(process.cwd(), "supabase", "migrations");
const ROUTING_BLOCK = /^011[0-9]_/;

function read(name: string): string {
    return readFileSync(resolve(MIGRATIONS, name), "utf8");
}

/**
 * Strip `--` line comments, so prose that DISCUSSES a forbidden pattern cannot
 * fail a check written to catch that pattern. These migrations explain at length
 * why `using (true)` is the F5 bug; an assertion that read those words as SQL
 * would fail on correct files.
 */
function sqlOnly(source: string): string {
    return source
        .split("\n")
        .map((line) => {
            const i = line.indexOf("--");
            return i === -1 ? line : line.slice(0, i);
        })
        .join("\n");
}

const routingFiles = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql") && ROUTING_BLOCK.test(f))
    .sort();

const ALL_SQL = routingFiles.map(read).join("\n");
const ALL_SQL_ONLY = sqlOnly(ALL_SQL);
const RESOLVER_FILE = routingFiles.find((f) => f.startsWith("0111")) ?? routingFiles[0];
const RESOLVER_RAW = read(RESOLVER_FILE);

describe("routing migrations: numbering and idempotency", () => {
    it("has files, and every one of them is inside the 0110-0119 block", () => {
        expect(routingFiles.length).toBeGreaterThan(2);
        for (const file of routingFiles) {
            const n = Number(file.slice(0, 4));
            expect(n, `${file} is below 0110`).toBeGreaterThanOrEqual(110);
            expect(n, `${file} is above 0119`).toBeLessThanOrEqual(119);
        }
    });

    it("wraps each file in one transaction, so a half-applied paste is impossible", () => {
        for (const file of routingFiles) {
            const body = sqlOnly(read(file));
            expect(body.match(/^\s*begin\s*;/im), `${file} opens a transaction`).toBeTruthy();
            expect(body.match(/^\s*commit\s*;/im), `${file} commits`).toBeTruthy();
        }
    });

    it("drops every policy before creating it, which is the only reason these files re-run", () => {
        for (const file of routingFiles) {
            const lines = sqlOnly(read(file)).split("\n");
            lines.forEach((line, index) => {
                const created = line.match(/^\s*create\s+policy\s+"([^"]+)"/i);
                if (!created) return;
                const before = lines.slice(0, index).join("\n");
                const escaped = created[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                expect(
                    before,
                    `${file}: policy "${created[1]}" has no preceding drop policy`
                ).toMatch(new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"${escaped}"`, "i"));
            });
        }
    });

    it("adds exactly one column to reports and never touches the other reserved tables", () => {
        const RESERVED = ["reports", "users", "comments", "report_updates"];
        const statements = ALL_SQL_ONLY
            .split(";")
            .map((s) => s.replace(/\s+/g, " ").trim())
            .filter((s) => /^alter\s+table\b/i.test(s));

        // `alter table ... enable row level security` is expected and harmless;
        // what must not happen is a schema change to a table the fixes lane owns.
        const onReserved = statements.filter((s) =>
            new RegExp(`^alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?(${RESERVED.join("|")})\\b`, "i").test(s)
        );

        expect(onReserved, "only reports.venue may be added").toHaveLength(1);
        expect(onReserved[0]).toBe("alter table reports add column if not exists venue text");

        for (const table of ["users", "comments", "report_updates"]) {
            expect(
                onReserved.some((s) => new RegExp(`^alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${table}\\b`, "i").test(s)),
                `the routing block must not alter ${table}`
            ).toBe(false);
        }
    });

    it("reuses report_assignments instead of inventing a parallel assignment table", () => {
        const created = [...ALL_SQL_ONLY.matchAll(/create\s+table\s+(if\s+not\s+exists\s+)?([\w."]+)/gi)]
            .map((m) => m[2].toLowerCase().replace(/^public\./, ""));

        expect(created.length).toBeGreaterThan(1);
        for (const name of created) {
            expect(name, "no second assignment table").not.toMatch(/assignment/);
        }
        expect(created).toEqual(
            expect.arrayContaining(["routing_rule", "report_route", "routing_change_log"])
        );

        expect(ALL_SQL_ONLY).toMatch(/insert\s+into\s+report_assignments/i);
        expect(ALL_SQL_ONLY).toMatch(/on\s+conflict\s+\(report_id,\s*officer_id\)\s+do\s+nothing/i);
    });

    it("declares the map's key, the fallback tier and the reason vocabulary the module promises", () => {
        expect(ALL_SQL_ONLY).toMatch(/unique\s+nulls\s+not\s+distinct\s*\(\s*category,\s*venue\s*\)/i);
        expect(ALL_SQL_ONLY).toMatch(/backup_officer_id\s+uuid\s+references\s+/i);

        const enumBlock = ALL_SQL_ONLY.match(/check\s*\(\s*reason\s+in\s*\(([^)]*)\)/i);
        expect(enumBlock, "report_route.reason must be constrained").not.toBeNull();
        const values = (enumBlock?.[1] ?? "").split(",").map((v) => v.trim().replace(/'/g, "")).filter(Boolean);

        expect(values).toEqual(
            expect.arrayContaining(["venue-rule", "category-rule", "backup", "unrouted"])
        );
        for (const v of values) {
            expect(["venue-rule", "category-rule", "backup", "unrouted", "manual"]).toContain(v);
        }
    });
});

describe("routing migrations: authorisation and grants", () => {
    it("revokes and narrowly grants every SECURITY DEFINER function, and pins its search_path", () => {
        const signatures = [...ALL_SQL.matchAll(/create\s+or\s+replace\s+function\s+([\w.]+)\s*\(([^)]*)\)/gi)];
        expect(signatures.length, "the routing module defines functions").toBeGreaterThan(6);

        let definers = 0;
        for (const match of signatures) {
            const head = ALL_SQL.slice(match.index ?? 0, (match.index ?? 0) + 600);
            if (!/security\s+definer/i.test(head)) continue;
            definers += 1;

            expect(head, `${match[1]} pins search_path`).toMatch(/set\s+search_path\s*=/i);

            const name = match[1].replace(/^public\./i, "");
            const revoked = new RegExp(
                `revoke\\s+all\\s+on\\s+function\\s+(public\\.)?${name}\\s*\\([^)]*\\)\\s+from\\s+[^;]*\\bpublic\\b`,
                "i"
            ).test(ALL_SQL);
            const granted = new RegExp(
                `grant\\s+execute\\s+on\\s+function\\s+(public\\.)?${name}\\s*\\([^)]*\\)\\s+to\\s+(authenticated|service_role)\\b`,
                "i"
            ).test(ALL_SQL);

            expect(revoked, `${name} must be revoked from PUBLIC`).toBe(true);
            expect(granted, `${name} must be granted to a real role, narrowly`).toBe(true);
        }

        expect(definers, "route_report and the admin functions are definers").toBeGreaterThan(4);
    });

    it("revokes from anon too, because Supabase's default privileges grant to anon directly", () => {
        // `revoke ... from public` removes the pseudo-role only. Supabase's
        // `alter default privileges ... grant all on functions to anon,
        // authenticated` writes separate ACL entries, so a definer function whose
        // revoke names only PUBLIC stays callable by an anonymous request — and a
        // definer function has no RLS in front of it at all.
        const byFunction = new Map<string, string>();
        for (const m of ALL_SQL.matchAll(/revoke\s+all\s+on\s+function\s+([\w.]+)\s*\([^)]*\)\s+from\s+([^;]+);/gi)) {
            const name = m[1].toLowerCase().replace(/^public\./, "");
            byFunction.set(name, `${byFunction.get(name) ?? ""} ${m[2].toLowerCase()}`);
        }

        expect(byFunction.size, "functions were revoked").toBeGreaterThan(4);
        for (const [name, grantees] of byFunction) {
            expect(grantees, `${name} must be revoked from PUBLIC`).toMatch(/\bpublic\b/);
            expect(grantees, `${name} must be revoked from anon as well`).toMatch(/\banon\b/);
        }
    });

    it("never lets anon read the routing tables", () => {
        for (const table of ["routing_rule", "report_route", "routing_change_log"]) {
            expect(
                new RegExp(`grant[^;]*\\bto[^;]*\\banon\\b[^;]*;`, "i").test(
                    (ALL_SQL.match(new RegExp(`grant[^;]*${table}[^;]*;`, "i")) ?? [""])[0]
                ),
                `${table} must not be granted to anon`
            ).toBe(false);

            for (const policy of policiesOn(table)) {
                expect(policy.target, `${table}: no policy may target anon`).not.toMatch(/\banon\b/);
            }
        }
    });

    it("keeps writes out of RLS entirely, so the definer check is the only door", () => {
        for (const table of ["routing_rule", "report_route"]) {
            for (const verb of ["insert", "update", "delete"]) {
                expect(
                    policiesOn(table).some((p) => p.forVerb === verb),
                    `${table} must have no ${verb} policy — writes belong to 0112's definer functions`
                ).toBe(false);
            }
        }
    });

    it("has no tautological policy predicate anywhere in the block", () => {
        const clauses = [...ALL_SQL_ONLY.matchAll(/\busing\s*\(([\s\S]*?)\)\s*;/g)]
            .map((m) => m[1].replace(/\s+/g, " ").trim().toLowerCase());

        expect(clauses.length, "policies were found to check").toBeGreaterThan(3);

        for (const clause of clauses) {
            expect(clause, `using (${clause})`).not.toBe("true");
            expect(clause).not.toBe("1");
            expect(clause).not.toBe("null is not null");
            expect(clause).toMatch(/auth\.uid\(\)|auth\.role\(\)|routing_is_admin\(\)/);
        }

        // A bearer token or a query parameter cannot be enforced by an RLS
        // predicate, because RLS evaluates the ROW and not the request: any
        // predicate naming a request-supplied value degenerates to using(true).
        // So nothing here may read request settings, and no predicate may be
        // parameterised by the caller.
        expect(ALL_SQL_ONLY).not.toMatch(/current_setting\(\s*'request\./i);
        expect(ALL_SQL_ONLY).not.toMatch(/using\s*\(\s*\$1\b/i);
        expect(ALL_SQL_ONLY).not.toMatch(/auth\.uid\(\)\s+is\s+not\s+null\s*\)\s*for\s+(insert|update|delete)/i);
    });

    it("grants EXECUTE on the resolver to nobody who can call it from a client", () => {
        expect(ALL_SQL).toMatch(
            /revoke\s+all\s+on\s+function\s+(public\.)?route_report\s*\(uuid\)\s+from\s+[^;]*\bauthenticated\b/i
        );
        expect(ALL_SQL).toMatch(
            /grant\s+execute\s+on\s+function\s+(public\.)?route_report\s*\(uuid\)\s+to\s+service_role/i
        );
    });

    it("never grants a role to anybody, from anywhere", () => {
        // Promotion stays a trusted-context SQL statement (0005_role_integrity).
        // If a routing function could write users.role, that guard would be
        // decorative and the admin surface would be a privilege-escalation UI.
        expect(ALL_SQL_ONLY).not.toMatch(/update\s+(public\.)?users\b[\s\S]{0,120}?set\b[^;]*role/i);
        expect(ALL_SQL_ONLY).not.toMatch(/set\s+role\s*=/i);
        expect(ALL_SQL_ONLY).not.toMatch(/insert\s+into\s+(public\.)?users\s*\([^)]*role/i);
    });
});

describe("route_report: tier order, and agreement with the TypeScript engine", () => {
    const MARKER = /--\s*tier:\s*([a-z-]+)/g;

    const blocks: Array<{ tier: string; body: string }> = (() => {
        const marks: Array<{ tier: string; start: number }> = [];
        for (const m of RESOLVER_RAW.matchAll(MARKER)) marks.push({ tier: m[1], start: m.index ?? 0 });

        return marks.map((mark, i) => ({
            tier: mark.tier,
            body: sqlOnly(RESOLVER_RAW.slice(mark.start, marks[i + 1]?.start ?? RESOLVER_RAW.length)),
        }));
    })();

    it("states the four tiers, in the order the brief specified", () => {
        expect(blocks.map((b) => b.tier)).toEqual(["venue-rule", "category-rule", "backup", "unrouted"]);
    });

    it("writes each tier's predicate and outcome inside that tier's own block", () => {
        const byTier = new Map(blocks.map((b) => [b.tier, b.body]));

        expect(byTier.get("venue-rule")).toContain("and rr.venue = v_report.venue");
        expect(byTier.get("venue-rule")).toContain("v_reason := 'venue-rule';");
        expect(byTier.get("venue-rule")).toContain("where rr.active = true");

        expect(byTier.get("category-rule")).toContain("and rr.venue is null");
        expect(byTier.get("category-rule")).toContain("v_reason := 'category-rule';");

        expect(byTier.get("backup")).toContain("v_officer := v_rule.backup_officer_id;");
        expect(byTier.get("backup")).toContain("v_reason := 'backup';");

        expect(byTier.get("unrouted")).toContain("v_officer is null");
        expect(byTier.get("unrouted")).toContain("v_reason := 'unrouted';");

        // The test is a role test, not a foreign-key test.
        expect(sqlOnly(RESOLVER_RAW)).toMatch(/u\.role\s+in\s*\(\s*'official',\s*'admin'\s*\)/i);
    });

    it("resolves every fixture row the same way the TypeScript engine does", () => {
        const roles = new Map<string, string | null>();
        for (const rule of RULES as readonly RoutingRule[]) {
            roles.set(rule.officerId, rule.officerRole);
            if (rule.backupOfficerId) roles.set(rule.backupOfficerId, rule.backupRole ?? null);
        }
        const eligible = (id: string | null | undefined) =>
            !!id && ["official", "admin"].includes(roles.get(id) ?? "");

        // Walk the blocks in FILE order; each block's predicate is the fragment the
        // assertion above pins, applied here as its documented meaning. The
        // semantics being mirrored, stated because it is the one genuine judgement
        // call in the resolver: once a TIER has matched, the search stops there and
        // eligibility is decided inside that rule. A dead primary therefore falls to
        // its own deputy, not to the next tier's working officer. `Mess Food @ Mess`
        // is the row that distinguishes this from the alternative reading, and it is
        // the row that moves if anyone changes the ordering.
        const sqlResolve = (category: string, venue: string | null): string => {
            const cat = category.trim();
            const ven = (venue ?? "").trim() === "" ? null : (venue ?? "").trim();
            const isActive = (r: RoutingRule) => r.active && r.category === cat;

            const matched: Record<string, RoutingRule | undefined> = {
                "venue-rule": RULES.find(
                    (r) => isActive(r) && r.venue !== null && ven !== null && r.venue === ven
                ),
                "category-rule": RULES.find((r) => isActive(r) && r.venue === null),
            };

            const backupTierExists = blocks.some((b) => b.tier === "backup");

            for (const block of blocks) {
                if (block.tier === "backup" || block.tier === "unrouted") continue;

                const rule = matched[block.tier];
                if (!rule) continue;

                // This tier matched. Nothing further up or down the map is consulted.
                if (eligible(rule.officerId)) return block.tier;
                if (backupTierExists && eligible(rule.backupOfficerId)) return "backup";
                return "unrouted";
            }

            return "unrouted";
        };

        for (const c of CASES) {
            const expected = sqlResolve(c.category, c.venue);
            const actual = resolveRoute(RULES, { category: c.category, venue: c.venue }).reason;
            expect(actual, `${c.category} @ ${c.venue ?? "no venue"} — SQL says ${expected}`).toBe(expected);
        }
    });

    it("never re-routes a case an officer has already acted on", () => {
        const body = sqlOnly(RESOLVER_RAW);
        const guard = body.search(/exists\s*\(\s*select\s+1\s+from\s+report_updates/i);
        const assignment = body.search(/insert\s+into\s+report_assignments/i);

        expect(guard, "route_report must check report_updates").toBeGreaterThan(-1);
        expect(assignment, "and must still write assignments").toBeGreaterThan(-1);
        expect(guard, "the acted-on check must come BEFORE any assignment is written").toBeLessThan(assignment);

        expect(body).toMatch(/v_previous\.officer_id\s+is\s+distinct\s+from\s+v_officer/i);
        expect(body).toMatch(/case\s+when\s+v_conflict\s+then\s+v_previous\.officer_id\s+else\s+v_officer\s+end/i);
    });

    it("fires on insert, re-resolves only on category or venue change, and cannot fail the insert", () => {
        expect(RESOLVER_RAW).toMatch(/after\s+insert\s+on\s+reports/i);
        expect(RESOLVER_RAW).toMatch(
            /after\s+update\s+on\s+reports[\s\S]{0,320}?when\s*\(\s*old\.category\s+is\s+distinct\s+from\s+new\.category/i
        );
        expect(RESOLVER_RAW).toMatch(/old\.venue\s+is\s+distinct\s+from\s+new\.venue/i);
        expect(RESOLVER_RAW).toMatch(/exception\s+when\s+others\s+then/i);
        expect(RESOLVER_RAW).toMatch(/current_setting\(\s*'dhaal\.routing_busy'/i);
    });
});

describe("the officer queue read path", () => {
    const fn = (() => {
        const start = ALL_SQL.search(/create\s+or\s+replace\s+function\s+(public\.)?get_my_routed_queue\(\)/i);
        const end = ALL_SQL.indexOf("$fn$;", start);
        return { start, text: ALL_SQL.slice(start, end === -1 ? start + 1600 : end) };
    })();

    it("exists, and takes no officer id, so another officer's queue cannot be asked for", () => {
        expect(fn.start, "get_my_routed_queue must exist").toBeGreaterThan(-1);
        // Empty parentheses: there is no argument to put another officer's id in.
        expect(fn.text).toMatch(/get_my_routed_queue\(\s*\)/);
        expect(fn.text).not.toMatch(/p_officer_id/i);

        // The only mention of officer_id in the whole function is the session filter.
        const mentions = fn.text.match(/officer_id/gi) ?? [];
        expect(mentions.length, "officer_id appears once, as the auth.uid() filter").toBe(1);
        expect(fn.text).toMatch(/where\s+a\.officer_id\s*=\s*auth\.uid\(\)/i);
    });

    it("runs as the caller, so the RLS policy on report_assignments still applies", () => {
        expect(fn.text, "must NOT be security definer").not.toMatch(/security\s+definer/i);
    });

    it("restricts to ACTIVE work and orders severity-desc then oldest-first", () => {
        expect(fn.text).toMatch(/a\.status\s*=\s*'ACTIVE'/i);
        expect(fn.text).toMatch(/order\s+by\s+r\.severity\s+desc,\s*r\.created_at\s+asc/i);

        // The same order, in the pure helper that arranges whatever the RPC returns.
        const rows = [
            { id: "c", severity: 4, created_at: "2026-09-05T00:00:00.000Z" },
            { id: "a", severity: 9, created_at: "2026-09-02T00:00:00.000Z" },
            { id: "b", severity: 9, created_at: "2026-09-01T00:00:00.000Z" },
        ];
        expect(sortQueue(rows).map((r) => r.id)).toEqual(["b", "a", "c"]);
    });

    it("gives the routed officer their own audit rows and an admin all of them, never anon", () => {
        const selects = policiesOn("report_route").filter((p) => p.forVerb === "select");
        expect(selects.length).toBeGreaterThan(0);

        const bodies = selects.map((p) => p.using.toLowerCase());
        expect(bodies.some((b) => /officer_id\s*=\s*auth\.uid\(\)/.test(b)), "the routed officer can read").toBe(true);
        expect(bodies.some((b) => /'admin'/.test(b)), "an admin can read").toBe(true);
        expect(bodies.every((b) => b.includes("auth.uid()")), "every predicate resolves the session").toBe(true);
    });
});

/** Parse `create policy` statements on a table into their parts. */
function policiesOn(table: string): Array<{ name: string; target: string; forVerb: string; using: string }> {
    const out: Array<{ name: string; target: string; forVerb: string; using: string }> = [];
    const re = new RegExp(
        `create\\s+policy\\s+"([^"]+)"\\s+on\\s+(?:public\\.)?${table}\\s+for\\s+(\\w+)([\\s\\S]*?);`,
        "gi"
    );
    for (const m of ALL_SQL.matchAll(re)) {
        const tail = m[3] ?? "";
        out.push({
            name: m[1],
            forVerb: (m[2] ?? "").toLowerCase(),
            target: (tail.match(/\bto\s+([^]*?)(?=\busing\b|\bwith\b|\bwhere\b|;)/i)?.[1] ?? "").trim(),
            using: (tail.match(/\busing\s*\(([\s\S]*?)\)\s*(?:with|;|$)/i)?.[1] ?? "").trim(),
        });
    }
    return out;
}
