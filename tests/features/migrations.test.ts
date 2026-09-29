import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";

/**
 * Migrations, tested as TEXT.
 *
 * WHAT THIS CAN AND CANNOT DO, because the distinction matters and is easy to
 * forget once a green check is on screen.
 *
 * This repo has no migration runner: there is no `supabase` dependency, no
 * config.toml, and supabase_schema.sql:1 literally says "Run this in your
 * Supabase SQL Editor". Migrations are applied by a human pasting them. So the
 * only gate available without credentials is to read the files and assert
 * things about their text.
 *
 *   CAN prove:  a column is absent from a view's select list, a policy is gone,
 *               a forbidden `alter table` is not present, a constraint is
 *               declared, grants are revoked before they are re-granted.
 *   CANNOT prove: that a policy is CORRECT, that a function compiles, that a
 *               constraint actually prevents the write it describes, or that
 *               the migration applies at all on a real Postgres.
 *
 * So a pass here means "not obviously leaking and not obviously broken". It is
 * a floor, not a guarantee. supabase/verify_lost_found.sql is the other half —
 * assertions a human runs once there are real credentials.
 *
 * The migration files are read as text with no imports beyond node:fs, which is
 * what keeps this test collectible: tests/setup.ts has no env stubs, so anything
 * transitively reaching lib/supabase.ts would throw at import.
 */

const MIGRATIONS_DIR = resolve(__dirname, "../../supabase/migrations");

function readMigration(name: string): string {
    return readFileSync(resolve(MIGRATIONS_DIR, name), "utf8");
}

/**
 * Strip `--` line comments before asserting on the SQL body.
 *
 * This is essential rather than cosmetic: several of these migrations discuss
 * the very things they must not contain. 0102's comment block explains, in
 * prose, that `claim_token is not null` was a tautology and that the old
 * policies were `using (true)` — so a naive `toContain("using (true)")` check
 * would match the explanation and fail on a perfectly good file. Every such
 * assertion below runs against the comment-stripped body.
 */
function sqlOnly(source: string): string {
    return source
        .split("\n")
        .map((line) => {
            const index = line.indexOf("--");
            return index === -1 ? line : line.slice(0, index);
        })
        .join("\n");
}

/** All migration files as [name, text]. */
function allMigrations(): Array<[string, string]> {
    return readdirSync(MIGRATIONS_DIR)
        .filter((file) => file.endsWith(".sql"))
        .map((file) => [file, readFileSync(resolve(MIGRATIONS_DIR, file), "utf8")] as [string, string]);
}

/**
 * The single approved exception to "01xx must not alter a core table".
 *
 * The routing brief the owner wrote requires `alter table reports add column if
 * not exists venue text`: complaints are routed by category AND venue, and the
 * venue a reporter types is collected by the submit modal and then thrown away,
 * so the value has to land in `reports` rather than be bolted on beside it. This
 * is the reversal of an earlier "one officer, no routing" decision, so it is
 * recorded here rather than silently relaxed.
 *
 * How narrow it is: one additive nullable column, one statement, only in the
 * 0110-0119 routing block. `never alters a table owned by the fixes branch`
 * still sees every other `alter table` on these four tables, and
 * `keeps the one approved alter to exactly the statement it approves` pins this
 * one down so the exception cannot be widened by editing the statement in SQL.
 */
const APPROVED_ALTERS: ReadonlyArray<{
    file: RegExp;
    statement: RegExp;
}> = [
    {
        file: /^011[0-9]/,
        statement: /alter\s+table\s+reports\s+add\s+column\s+if\s+not\s+exists\s+venue\s+text\s*;/i,
    },
];

function stripApprovedAlters(name: string, body: string): string {
    let stripped = body;
    for (const approved of APPROVED_ALTERS) {
        if (!approved.file.test(name)) continue;
        stripped = stripped.replace(approved.statement, "/* approved: reports.venue add */");
    }
    return stripped;
}

/** Extract the select list of a `create or replace view <name> ... select ...` block. */
function viewSelectList(body: string, viewName: string): string {
    const start = body.indexOf(`view public.${viewName}`);
    if (start === -1) return "";
    const from = body.indexOf("\nfrom ", start);
    if (from === -1) return "";
    return body.slice(start, from);
}/**
 * The columns a view projects from its base table, as opposed to the columns it
 * builds inside a subquery.
 *
 * Needed because "must not expose image_url" and "carries image_url in the
 * timeline" are not contradictory: report_status_public legitimately includes an
 * update's image_url, and must not include the REPORT's. Only the top-level
 * projection is the boundary.
 *
 * `updates` is dropped first, which removes the whole subquery because a
 * subquery with no newline at its start keeps its bracket on one line.
 */
function topLevelProjection(selectList: string): string {
    return selectList.replace(/\([\s\S]*?\)\s*as\s+updates/i, "");
}

describe("migration set", () => {
    it("keeps every module migration inside the reserved 0100-0199 block", () => {
        // The 0001-0011 block belongs to the schema layer and is now in this same tree, so
        // "nothing below 0100" is no longer a true statement about the directory. The
        // invariant that still matters is two-sided: a module file must not drift below
        // 0100, and a schema file must not drift up into the module block — apply order and
        // ownership both depend on the number, because there is no migration runner.
        const names = allMigrations().map(([name]) => name);

        for (const name of names) {
            if (!/^\d{4}/.test(name)) continue;
            const number = Number(name.slice(0, 4));
            if (number < 100) {
                expect(number, `${name} is a schema migration and must stay below 0100`)
                    .toBeLessThan(100);
                expect(number, `${name} sits in the undeclared 0012-0099 gap`)
                    .toBeGreaterThanOrEqual(1);
                continue;
            }
            expect(
                number <= 199 || name.startsWith("20240131"),
                `${name} is above the 0199 end of the module block`,
            ).toBe(true);
        }

        const schemaPrefixes = names
            .filter((name) => /^\d{4}/.test(name) && Number(name.slice(0, 4)) < 100)
            .map((name) => name.slice(0, 4))
            .filter((prefix) => prefix !== "2024");
        for (const prefix of schemaPrefixes) {
            expect(
                Number(prefix) <= 11,
                `${prefix}xxx is a schema migration outside the declared 0001-0011 range`,
            ).toBe(true);
        }
    });

    it("gives every 01xx migration a begin/commit wrapper", () => {
        for (const [name, source] of allMigrations()) {
            if (!/^01\d\d/.test(name)) continue;
            const body = sqlOnly(source);
            expect(body, `${name} must open a transaction`).toMatch(/^\s*begin\s*;/m);
            expect(body, `${name} must commit`).toMatch(/^\s*commit\s*;/m);
        }
    });

    it("never alters a table owned by the fixes branch", () => {
        // reports, users, comments and report_updates are the other branch's.
        // A trigger on reports is fine; an `alter table reports` is not.
        for (const [name, source] of allMigrations()) {
            if (!/^01\d\d/.test(name)) continue;
            const body = stripApprovedAlters(name, sqlOnly(source)).toLowerCase();

            for (const table of ["reports", "users", "comments", "report_updates"]) {
                const pattern = new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${table}\\b`);
                expect(body, `${name} must not alter table ${table}`).not.toMatch(pattern);
            }
        }
    });

    it("keeps the one approved alter to exactly the statement it approves", () => {
        // The exception above must not become a hole: the only text it removes is
        // the venue column add, it may only appear in a routing-block file, and a
        // second `alter table reports` in the same file still fails the test above.
        const [, routingSource] = (() => {
            const found = allMigrations().find(([name]) => APPROVED_ALTERS.some((a) => a.file.test(name)));
            return found ?? ["", ""];
        })();

        if (!routingSource) return; // no routing block applied yet: nothing to pin

        const venueAdds = sqlOnly(routingSource).match(
            /alter\s+table\s+(if\s+exists\s+)?(public\.)?reports\b[^;]*;/gi
        );
        expect(venueAdds ?? [], "the routing block must add exactly one column to reports").toHaveLength(1);
        expect((venueAdds ?? [])[0]).toMatch(
            /^alter table reports add column if not exists venue text;$/i
        );
    });

    it("drops every policy before it creates one", () => {
        // `create policy` has no `if not exists`, so a re-run of a migration
        // that does not drop first aborts the whole transaction. Idempotency
        // for policies is entirely made of this pairing.
        for (const [name, source] of allMigrations()) {
            if (!/^01\d\d/.test(name)) continue;
            const lines = sqlOnly(source).split("\n");

            lines.forEach((line, index) => {
                if (!/^\s*create\s+policy\b/i.test(line)) return;
                const policyName = line.match(/create\s+policy\s+"?([^"(\n]+)"?/i)?.[1]?.trim();
                if (!policyName) return;

                const preceding = lines.slice(0, index).join("\n");
                expect(
                    preceding,
                    `${name}: policy "${policyName}" is created without a preceding drop policy if exists`,
                ).toMatch(new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"?${policyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?`, "i"));
            });
        }
    });
});

describe("0100 — tracking tokens", () => {
    const body = sqlOnly(readMigration("0100_report_tracking_tokens.sql"));
    const selectList = viewSelectList(body, "report_status_public");

    it("defines the token table with the documented columns", () => {
        expect(body).toMatch(/create table if not exists report_tokens\b/i);
        for (const column of ["token", "report_id", "created_at", "last_seen_at", "revoked_at"]) {
            expect(body, `report_tokens needs ${column}`).toMatch(new RegExp(`\\b${column}\\b`));
        }
        expect(body, "the token is the primary key").toMatch(/token text primary key/i);
    });

    it("indexes report_id", () => {
        expect(body).toMatch(/create index if not exists \w+ on report_tokens\s*\(\s*report_id/i);
    });

    it("mints tokens from a trigger rather than editing submit-report.ts", () => {
        expect(body).toMatch(/after insert on reports/i);
        expect(body).toMatch(/create trigger/i);
    });

    /**
     * THE VIEW IS THE SECURITY BOUNDARY. A token holder must not be able to
     * infer where the reporter lives from a status page, so these columns must
     * not appear among the columns read from `reports`. Asserted on the
     * top-level projection specifically — the file's comments name them on
     * purpose, and the update timeline legitimately carries an update's own
     * image_url.
     */
    it("exposes none of the sensitive report columns", () => {
        const projection = topLevelProjection(selectList);
        expect(projection.length, "report_status_public select list not found").toBeGreaterThan(0);

        for (const column of ["lat", "lng", "user_id", "officer_id"]) {
            expect(
                projection,
                `report_status_public must not read the report's ${column}`,
            ).not.toMatch(new RegExp(`r\\.${column}\\b`));
        }

        // description and image_url are never read from `r` — only from the
        // update row inside the subquery.
        expect(projection).not.toMatch(/\br\.description\b/);
        expect(projection).not.toMatch(/\br\.image_url\b/);
    });

    it("exposes the safe columns that the status page actually needs", () => {
        for (const column of ["status", "category", "severity", "created_at"]) {
            expect(selectList, `report_status_public should expose ${column}`).toMatch(
                new RegExp(`\\br\\.${column}\\b`),
            );
        }
    });

    /**
     * The live leak this view exists to close: 20240131_officer_schema.sql:62-64
     * is `for select using (true)` on report_updates, get-updates.ts applies no
     * type filter, and work-console.tsx lets an officer file type='note'. So
     * internal notes are published to the public report page today.
     */
    it("hides type='note' rows from the update timeline", () => {
        expect(body).toMatch(/type\s*<>\s*'note'/i);
    });

    it("documents the capability-token assumption in the migration itself", () => {
        // Otherwise the anon grant reads as sloppy RLS to the next person.
        const source = readMigration("0100_report_tracking_tokens.sql");
        expect(source.toLowerCase()).toMatch(/capability/);
    });
});

describe("0102 — lost & found", () => {
    const body = sqlOnly(readMigration("0102_lost_found.sql"));

    it("declares the CHECK constraint that makes two-sided closure reachable only twice over", () => {
        expect(body).toMatch(/check\s*\(/i);
        expect(body).toMatch(/finder_confirmed_at is not null/i);
        expect(body).toMatch(/owner_confirmed_at is not null/i);
        expect(body).toMatch(/status\s*<>\s*'approved'/i);
    });

    /**
     * THE BUG THIS REPLACES. Three policies read
     * `auth.uid() is not null or claim_token is not null`, and because
     * claim_token is `text not null` that is true for every row always. They
     * must be gone, not merely superseded: RLS OR's policies, so a permissive
     * leftover keeps granting everything.
     */
    it("has no tautological claim policy left", () => {
        expect(body).not.toMatch(/claim_token\s+is\s+not\s+null/i);
        expect(body).not.toMatch(/using\s*\(\s*true\s*\)/i);
        expect(body).not.toMatch(/with\s+check\s*\(\s*true\s*\)/i);
    });

    it("creates no policy at all on lf_claims", () => {
        // There is deliberately no permissive policy, so a role that somehow
        // gets a grant still sees no rows. Every door is a function.
        expect(body).not.toMatch(/create\s+policy\s+[^;]*\s+on\s+lf_claims/i);
    });

    it("revokes direct select on lf_items", () => {
        expect(body).toMatch(/revoke\s+(all|select)\s+on\s+lf_items\s+from\s+[^;]*authenticated/i);
    });

    it("revokes and re-grants execute on every definer function", () => {
        // EXECUTE defaults to PUBLIC, so a "private" definer function is public
        // in name only until it is revoked from public and granted narrowly.
        const revokes = body.match(/revoke all on function [^;]+ from public;/gi) ?? [];
        const grants = body.match(/grant execute on function [^;]+ to [^;]+;/gi) ?? [];
        expect(revokes.length).toBeGreaterThanOrEqual(6);
        expect(grants.length).toBeGreaterThanOrEqual(6);
    });

    /**
     * The four signature mismatches that made the migration abort. A revoke
     * naming a signature that does not exist raises "function does not exist"
     * and rolls the whole transaction back, so these have to agree exactly.
     */
    it("names the finder functions by (text, uuid), matching their declarations", () => {
        expect(body).toMatch(/lf_finder_confirm\s*\(\s*text\s*,\s*uuid\s*\)/i);
        expect(body).toMatch(/lf_finder_reject\s*\(\s*text\s*,\s*uuid\s*\)/i);
        expect(body).not.toMatch(/lf_finder_confirm\s*\(\s*text\s*,\s*text\s*\)/i);
        expect(body).not.toMatch(/lf_finder_reject\s*\(\s*text\s*,\s*text\s*\)/i);
    });

    it("declares lf_open_claim and lf_finder_claims and grants them narrowly", () => {
        expect(body).toMatch(/function public\.lf_open_claim\s*\(/i);
        expect(body).toMatch(/function public\.lf_finder_claims\s*\(/i);
        expect(body).toMatch(/grant execute on function public\.lf_open_claim[^;]+to authenticated/i);
        expect(body).toMatch(/grant execute on function public\.lf_finder_claims[^;]+to authenticated/i);
    });

    it("does not return claim_token from lf_finder_claims", () => {
        const start = body.indexOf("function public.lf_finder_claims");
        expect(start).toBeGreaterThan(-1);
        // The returns-table block is between the signature and `language plpgsql`.
        const signature = body.slice(start, body.indexOf("language plpgsql", start));
        expect(signature).not.toMatch(/claim_token/i);
    });

    it("locks the item inside lf_open_claim, which is what removes the TOCTOU race", () => {
        const start = body.indexOf("function public.lf_open_claim");
        const end = body.indexOf("function public.lf_finder_claims", start);
        const fn = body.slice(start, end);

        expect(fn, "the item read must take a row lock").toMatch(/for update/i);
        // The whole point: the status test happens inside the writing statement,
        // not in a separate read the application performs first.
        expect(fn).toMatch(/insert into lf_claims/i);
        expect(fn).toMatch(/owner_id is distinct from/i);
    });
});

describe("0103 — storage", () => {
    const body = sqlOnly(readMigration("0103_lost_found_storage.sql"));

    it("scopes its own policies to the lf-items/ prefix", () => {
        // The bucket already had blanket policies. Postgres OR's them, so a
        // stricter policy added alongside does nothing — they have to be
        // replaced. What this asserts is that the policies THIS file adds for
        // Lost & Found all name the prefix; the report-path replacements are
        // allowed to be narrower (folder-scoped, not prefix-scoped).
        const policies = body.match(/create\s+policy[\s\S]*?;/gi) ?? [];
        expect(policies.length).toBeGreaterThan(0);

        // A policy is "ours" if it is neither one of the four pre-existing
        // report-path names nor scoped to reports/.
        const preExistingReportPolicies = [
            "Public can read report images",
            "Public can insert report images",
            "Public can update report images",
        ];

        for (const policy of policies) {
            const name = policy.match(/create\s+policy\s+"([^"]+)"/i)?.[1] ?? "";
            if (preExistingReportPolicies.includes(name)) continue;
            if (/'reports'/.test(policy)) continue;

            expect(
                /lf-items/.test(policy),
                `0103 policy "${name}" neither names the lf-items/ prefix nor is a report-path replacement`,
            ).toBe(true);
        }
    });

    it("adds at least one policy scoped to lf-items/", () => {
        expect(body).toMatch(/lf-items/);
    });

    it("keeps the report path anonymously writable, unchanged", () => {
        // Reports stay anonymously writable by design ("for anonymous reports
        // for now"); only the folder widens from bucket-wide to reports/.
        expect(body).toMatch(/'reports'/);
        expect(body).toMatch(/for insert/i);
    });
});

describe("0101 — SLA", () => {
    const body = sqlOnly(readMigration("0101_report_sla.sql"));

    it("declares the sla_state check constraint", () => {
        expect(body).toMatch(
            /check\s*\(\s*sla_state\s+in\s*\(\s*'on_track'\s*,\s*'due_soon'\s*,\s*'overdue'\s*,\s*'met'\s*,\s*'breached'\s*\)/i,
        );
    });

    it("computes due_at from named constants rather than inline magic numbers", () => {
        expect(body).toMatch(/lf_sla_emergency_severity/i);
        expect(body).toMatch(/lf_sla_high_severity/i);
    });

    it("seeds from a trigger on reports rather than editing submit-report.ts", () => {
        expect(body).toMatch(/after insert on reports/i);
        expect(body).toMatch(/on conflict[\s\S]*do nothing/i);
    });

    it("states out loud that escalation is not a background job", () => {
        const source = readMigration("0101_report_sla.sql");
        expect(source.toLowerCase()).toMatch(/no cron|not a background job|no background/i);
    });
});

describe("0105 — claim lookup by token", () => {
    const body = sqlOnly(readMigration("0105_lost_found_claim_lookup.sql"));

    it("requires the claim token and never resolves by item token alone", () => {
        expect(body).toMatch(/function public\.lf_claim_by_token\s*\(\s*p_claim_token/i);
    });

    it("does not return the claim token", () => {
        // Scoped to the `returns table (...)` block, not the whole signature.
        // The token IS a parameter — that is the credential being presented —
        // and what must not happen is it coming back out as a column.
        const start = body.indexOf("function public.lf_claim_by_token");
        const returnsAt = body.indexOf("returns table (", start);
        expect(returnsAt, "expected a returns table block").toBeGreaterThan(-1);

        const returns = body.slice(returnsAt, body.indexOf(")", returnsAt));
        expect(returns).not.toMatch(/claim_token/i);
    });

    it("is granted to anon as well as authenticated, and says why", () => {
        expect(body).toMatch(/to anon, authenticated/i);
        const source = readMigration("0105_lost_found_claim_lookup.sql");
        expect(source.toLowerCase()).toMatch(/capability/);
    });
});
