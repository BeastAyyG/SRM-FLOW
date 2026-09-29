import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";

/**
 * The routing block's grants, tested as TEXT — the assertions this file adds on top
 * of `tests/routing/migrations.test.ts`, which already owns numbering,
 * idempotency, the tier markers, the fixture-driven SQL/engine agreement and the
 * queue read path.
 *
 * Same ceiling, said again because it is the thing a green tick most easily
 * over-promises: no Supabase credentials exist in this repo, so nothing here is
 * applied, no trigger fires and no policy is ever exercised by a real query. Text
 * proves a policy is PRESENT AND NOT LEAKING. It does not prove a policy is
 * CORRECT — only a real project with `verify_*.sql` run against it does that.
 *
 * What is specifically ours: the falsification of the permissive-policy detector
 * (an assertion that cannot fail on the known-bad legacy file cannot pass
 * meaningfully here), the `to anon` question, the three-role revoke, and whether a
 * policy predicate reads the request rather than the row.
 */

const MIGRATIONS = resolve(__dirname, "../../supabase/migrations");
const routingFiles = readdirSync(MIGRATIONS)
    .filter((name) => /^011[0-9].*\.sql$/.test(name))
    .sort();

const bodies = routingFiles.map((name) => [name, strip(readFileSync(resolve(MIGRATIONS, name), "utf8"))] as const);
const allSql = bodies.map(([, body]) => body).join("\n");

/** Comments out: these files argue about the very patterns they forbid. */
function strip(source: string): string {
    return source
        .split("\n")
        .map((line) => {
            const index = line.indexOf("--");
            return index === -1 ? line : line.slice(0, index);
        })
        .join("\n");
}

describe("routing grants: what the block must never do", () => {
    it("is checking more than one file, so a loop is not running over nothing", () => {
        expect(routingFiles.length).toBeGreaterThanOrEqual(4);
        // Every one of them contributes SQL text, or the assertions below are vacuous.
        expect(allSql.trim().length).toBeGreaterThan(1000);
    });

    /**
     * The detector, falsified before it is trusted.
     *
     * `supabase_schema.sql` contains the real historical bug — a policy named
     * "Public can update upvotes" whose body is `for update using (true)`, which is
     * how an anonymous visitor could close complaints. If this file's patterns do
     * not fire on THAT, then "no permissive policy in the routing block" is a
     * statement about the regex rather than about the SQL.
     */
    it("catches the known-bad legacy policy, and finds nothing like it in the block", () => {
        const permissive = [
            /create\s+policy[^;]*?for\s+update[^;]*?using\s*\(\s*true\s*\)/gi,
            /create\s+policy[^;]*?using\s*\(\s*true\s*\)/gi,
            /create\s+policy[^;]*?with\s+check\s*\(\s*true\s*\)/gi,
        ];

        const legacy = strip(readFileSync(resolve(MIGRATIONS, "../../supabase_schema.sql"), "utf8"));
        expect(legacy.match(permissive[1]), "detector fired on nothing — the check below is meaningless")
            .not.toBeNull();

        for (const [name, body] of bodies) {
            for (const pattern of permissive) {
                expect(body.match(pattern), `${name} carries a permissive policy`).toBeNull();
            }
        }
    });

    it("addresses no policy at anon anywhere in the block", () => {
        // `to anon` is how 0001 and 0006 legitimately say "public feed". Nothing in
        // routing is public: the map says who is responsible for what, and the audit
        // trail says why a case moved. Neither is a page an anonymous visitor reads.
        expect(allSql).not.toMatch(/create\s+policy[\s\S]*?\bto\s+anon\b/i);
    });

    it("authorises nothing from the request, in any policy", () => {
        const forPatterns = [
            /current_setting\s*\(\s*['"]request\./i,
            /request\.jwt/i,
            // A policy that only asks whether a caller exists is not a policy: it is a
            // login requirement written in the one place that evaluates rows.
            /using\s*\(\s*auth\.uid\(\)\s+is\s+not\s+null\s*\)/i,
            /with\s+check\s*\(\s*auth\.uid\(\)\s+is\s+not\s+null\s*\)/i,
        ];

        for (const [name, body] of bodies) {
            for (const pattern of forPatterns) {
                expect(body.match(pattern), `${name} reads the request in a policy`).toBeNull();
            }
        }

        // Positive half: every predicate names a row column, auth.uid(), or a role
        // lookup. A policy that named none of those would be `using (true)` wearing
        // a hat.
        const policies = allSql.match(/create\s+policy[\s\S]*?;/gi) ?? [];
        expect(policies.length).toBeGreaterThan(0);
        for (const policy of policies) {
            const predicate = policy.match(/(?:using|with check)\s*\(([\s\S]*)/i)?.[1] ?? "";
            expect(
                /auth\.uid\(\)|officer_id|exists\s*\(\s*select/i.test(predicate),
                `policy with no row or principal reference: ${policy.slice(0, 80)}`
            ).toBe(true);
        }
    });

    it("enables RLS on each new table and revokes all three anon-adjacent roles", () => {
        for (const table of ["routing_rule", "report_route", "routing_change_log"]) {
            expect(allSql, `${table} must have RLS enabled`).toMatch(
                new RegExp(`alter\\s+table\\s+${table}\\s+enable\\s+row\\s+level\\s+security`, "i")
            );
            // `from public` alone leaves the separate `anon` and `authenticated` ACL
            // entries that Supabase's DEFAULT PRIVILEGES created at table birth.
            expect(allSql, `${table} must be revoked from anon, public and authenticated`).toMatch(
                new RegExp(`revoke all on public\\.${table} from anon, public, authenticated`, "i")
            );
        }
    });

    it("creates every table and index conditionally, and drops a trigger before making it", () => {
        for (const [name, body] of bodies) {
            expect(body, `${name} has a bare create table`).not.toMatch(/create table\s+(?!if not exists)/i);
            expect(body, `${name} has a bare create index`).not.toMatch(/create index\s+(?!if not exists)/i);

            if (/create\s+trigger/i.test(body)) {
                expect(body, `${name} creates a trigger without dropping it`).toMatch(
                    /drop trigger if exists/i
                );
            }
        }
    });

    it("adds no column to a core table except the one the brief declares", () => {
        // `tests/features/migrations.test.ts` carries the approved-exception list for
        // the whole 01xx range; this pins the routing block's own copy of the rule, so
        // a second `alter table` sneaked into 0112 is caught here as well as there.
        for (const [name, body] of bodies) {
            for (const statement of body.match(/alter\s+table[^;]*;/gi) ?? []) {
                const normalised = statement.replace(/\s+/g, " ").trim().replace(/;$/, "").toLowerCase();
                const allowed =
                    normalised === "alter table reports add column if not exists venue text" ||
                    /^alter table (routing_rule|report_route|routing_change_log) enable row level security$/.test(
                        normalised
                    );
                expect(allowed, `${name} has an undeclared alter table: ${normalised}`).toBe(true);
            }
        }
    });

    it("never tries to grant a role, which is 0005's job and cannot be done from here", () => {
        // `guard_users_role_change` raises for a role change with auth.uid() non-null,
        // so a definer function attempting one is either broken or an escalation path.
        expect(allSql).not.toMatch(/update\s+users\s+set\s+role/i);
        expect(allSql).not.toMatch(/insert\s+into\s+users\s*\([^)]*role/i);
    });

    it("keeps the map's writes behind a definer function rather than a policy", () => {
        const rulesPolicies = (allSql.match(/create policy[\s\S]*?;/gi) ?? []).filter((policy) =>
            /\bon routing_rule\b/i.test(policy)
        );
        expect(rulesPolicies.length).toBeGreaterThan(0);
        for (const policy of rulesPolicies) {
            expect(policy).not.toMatch(/for\s+(insert|update|delete)/i);
        }
    });
});
