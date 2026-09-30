import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import { migrationNumber, undeclared } from "../migration-blocks";

/**
 * THE LEDGER MIGRATIONS, TESTED AS TEXT.
 *
 * WHAT THIS CAN AND CANNOT PROVE, because a green check here is easy to
 * over-trust. There is no migration runner in this repo — no `supabase` dependency,
 * no config.toml, and supabase_schema.sql says the files are pasted into the SQL
 * Editor by a human — and there are no credentials, so 0120-0123 are never applied
 * and no hold is ever really moved.
 *
 *   CAN prove: the revoke is there. The role check is there. The append-only guard
 *              is there. No policy is `using (true)`. No `create policy` runs
 *              without a preceding drop. No amount comes in from a caller. No
 *              forbidden table is touched.
 *   CANNOT prove: that a policy is CORRECT, that a function compiles, that the
 *              release trigger fires in the transaction assumed, that the advisory
 *              lock serialises what it claims to, that the CHECK constraint really
 *              refuses the write it describes, or that the migration applies at all.
 *
 * A pass therefore means "present, and not obviously leaking" — a floor, not a
 * guarantee. supabase/verify_lost_found.sql is the other half: assertions a human
 * runs once there is a real project behind them.
 *
 * Comments are stripped before most assertions, for the reason
 * tests/features/migrations.test.ts documents: these files discuss the very patterns
 * they forbid. 0122's header explains, in prose, that RLS cannot see a request and
 * that the previous iteration leaked every claim token — so a naive
 * `not.toMatch(/using \(true\)/)` would match the explanation and fail a good file.
 */

const MIGRATIONS_DIR = resolve(__dirname, "../../supabase/migrations");

/** The block this feature owns. 0110-0119 is routing, 02xx is timetable. */
const BLOCK = /^012\d.*\.sql$/;

function files(): string[] {
    return readdirSync(MIGRATIONS_DIR)
        .filter((file) => file.endsWith(".sql"))
        .sort();
}

function cautionFiles(): string[] {
    return files().filter((file) => BLOCK.test(file));
}

function read(name: string): string {
    return readFileSync(resolve(MIGRATIONS_DIR, name), "utf8");
}

function sqlOnly(source: string): string {
    return source
        .split("\n")
        .map((line) => {
            const index = line.indexOf("--");
            return index === -1 ? line : line.slice(0, index);
        })
        .join("\n");
}

/**
 * Whitespace flattened to single spaces.
 *
 * Needed because the migrations write long statements across several lines — an
 * `alter table ... add column ... check (...)` over three, a plpgsql parameter list
 * over five — and a regex written against the wrapped text will not match the
 * wrapped source. Flattening first means the assertion is about the SQL, not about
 * where somebody happened to put a newline.
 */
function flatten(source: string): string {
    return source.replace(/\s+/g, " ");
}

/** The whole caution block as one comment-stripped script, for cross-file checks. */
function block(): string {
    return cautionFiles().map((name) => sqlOnly(read(name))).join("\n");
}

/** One file's body, comment-stripped. */
function body(name: string): string {
    return sqlOnly(read(name));
}

describe("migration block", () => {
    it("owns files in 0120-0129 and nowhere else", () => {
        const owned = cautionFiles();
        expect(owned.length, "the caution feature should ship several migrations").toBeGreaterThan(0);

        for (const name of owned) {
            const number = Number(name.slice(0, 4));
            expect(
                number >= 120 && number <= 129,
                `${name} is outside the 0120-0129 block reserved for caution money`,
            ).toBe(true);
        }
    });

    it("keeps its own files inside the 0120-0129 block and nothing in a gap", () => {
        // Written when only routing and the timetable lived elsewhere; it globbed the whole
        // directory and called anything outside its block a stray, which the merge proved wrong
        // — routing's 0110-0113 files are legitimately in this tree now. The real invariant is
        // the shared one: no file sits in an undeclared gap, and caution's block is populated.
        expect(undeclared(files()), "files in no declared migration block").toEqual([]);
        const own = files().filter((name) => {
            const number = migrationNumber(name);
            return number !== null && number >= 120 && number <= 129;
        });
        expect(own.length, "the caution block is empty").toBeGreaterThan(0);
    });

    it("wraps every file in a transaction, so a failure leaves nothing half-built", () => {
        for (const name of cautionFiles()) {
            const source = body(name);
            expect(source, `${name} must open a transaction`).toMatch(/^\s*begin\s*;/m);
            expect(source, `${name} must commit`).toMatch(/^\s*commit\s*;/m);
            // Exactly one of each: a nested `begin` inside a plpgsql body would be a
            // second transaction in a file that is supposed to be atomic.
            expect(source.match(/^\s*begin\s*;/gm), `${name} opens more than one`).toHaveLength(1);
            expect(source.match(/^\s*commit\s*;/gm), `${name} commits more than once`).toHaveLength(1);
        }
    });

    it("never alters a table owned by the schema layer", () => {
        for (const name of cautionFiles()) {
            const source = body(name).toLowerCase();
            for (const table of ["reports", "users", "comments", "report_updates"]) {
                const pattern = new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${table}\\b`);
                expect(source, `${name} must not alter table ${table}`).not.toMatch(pattern);
            }
        }
    });

    it("alters only lf_items, the one existing table this feature extends", () => {
        const altered = [...block().matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_]+)/gi)].map(
            (match) => match[1],
        );
        const unexpected = altered.filter(
            (table) => table !== "lf_items" && !table.startsWith("caution_"),
        );
        expect(unexpected).toEqual([]);
    });

    it("drops every policy before it creates one", () => {
        for (const name of cautionFiles()) {
            const lines = body(name).split("\n");

            lines.forEach((line, index) => {
                if (!/^\s*create\s+policy\b/i.test(line)) return;
                const policyName = line.match(/create\s+policy\s+"?([^"(\n]+)"?/i)?.[1]?.trim();
                if (!policyName) return;

                const preceding = lines.slice(0, index).join("\n");
                expect(
                    preceding,
                    `${name}: policy "${policyName}" is created without a preceding drop policy if exists`,
                ).toMatch(
                    new RegExp(
                        `drop\\s+policy\\s+if\\s+exists\\s+"?${policyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?`,
                        "i",
                    ),
                );
            });
        }
    });

    it("leaves no tautological policy anywhere in the block", () => {
        const source = block().toLowerCase();
        expect(source).not.toMatch(/using\s*\(\s*true\s*\)/);
        expect(source).not.toMatch(/with\s+check\s*\(\s*true\s*\)/);
    });
});

/* -------------------------------------------------------------------------- */
/* THE LEDGER'S OWN PROTECTIONS                                                */
/* -------------------------------------------------------------------------- */

describe("0121 — the ledger", () => {
    const source = body("0121_caution_ledger.sql");

    it("creates both tables, and one hold per claim", () => {
        expect(source).toMatch(/create table if not exists caution_holds\b/i);
        expect(source).toMatch(/create table if not exists caution_ledger\b/i);
        // `unique` on claim_id is what makes "one row per claim" a constraint
        // instead of a convention.
        expect(source).toMatch(/claim_id uuid unique/i);
    });

    it("names the four states and the four actions, as constraints", () => {
        expect(source).toMatch(/check\s*\(\s*state\s+in\s*\(\s*'held'\s*,\s*'released'\s*,\s*'refunded'\s*,\s*'forfeited'\s*\)\s*\)/i);
        expect(source).toMatch(/check\s*\(\s*action\s+in\s*\(\s*'hold'\s*,\s*'release'\s*,\s*'refund'\s*,\s*'forfeit'\s*\)\s*\)/i);
        expect(source).toMatch(/check\s*\(\s*band\s+in\s*\(\s*'low'\s*,\s*'mid'\s*,\s*'high'\s*,\s*'unknown'\s*\)\s*\)/i);
    });

    /**
     * THE FORFEITURE RULE AS A COLUMN CONSTRAINT — the same technique 0102 used for
     * the two-sided claim, and the strongest enforcement available: not a function
     * that remembers to check, but a row that cannot exist otherwise.
     */
    it("makes a forfeiture without an adjudicator and a reason unrepresentable", () => {
        expect(source).toMatch(/state\s*=\s*'forfeited'/i);
        expect(source).toMatch(/decided_by\s+is\s+not\s+null/i);
        expect(source).toMatch(/btrim\s*\(\s*reason\s*\)\s*,\s*''\s*\)\s*<>\s*''/i);
    });

    it("captures the amount, and records what it was sized from", () => {
        expect(source).toMatch(/amount_inr integer not null check\s*\(\s*amount_inr > 0\s*\)/i);
        expect(source).toMatch(/declared_value_inr integer/i);
    });

    it("enforces the sign convention so a forfeit cannot quietly move money", () => {
        expect(source).toMatch(/action\s*=\s*'hold'\s+and\s+entry_amount_inr\s*<\s*0/i);
        expect(source).toMatch(/action\s+in\s*\(\s*'release'\s*,\s*'refund'\s*\)\s+and\s+entry_amount_inr\s*>\s*0/i);
        expect(source).toMatch(/action\s*=\s*'forfeit'\s+and\s+entry_amount_inr\s*=\s*0/i);
    });

    it("refuses a second entry of the same action against one hold", () => {
        // The double-count backstop under the state machine.
        expect(source).toMatch(/unique\s*\(\s*hold_id\s*,\s*action\s*\)/i);
    });

    it("orders the ledger by insertion, not by random uuid", () => {
        expect(source).toMatch(/id bigint generated always as identity primary key/i);
    });

    describe("append-only", () => {
        it("has a guard function that raises", () => {
            expect(source).toMatch(/create or replace function public\.caution_ledger_append_only\s*\(\s*\)\s*\nreturns trigger/i);
            expect(source).toMatch(/raise exception/i);
        });

        it("refuses UPDATE on the ledger", () => {
            expect(source).toMatch(/create trigger \w+\s+before update on caution_ledger/i);
        });

        it("refuses DELETE on the ledger", () => {
            expect(source).toMatch(/create trigger \w+\s+before delete on caution_ledger/i);
        });

        it("drops both triggers before recreating them, so the file stays re-runnable", () => {
            expect(source).toMatch(/drop trigger if exists \w+ on caution_ledger/i);
            const drops = source.match(/drop trigger if exists/gi) ?? [];
            const creates = source.match(/create trigger/gi) ?? [];
            expect(drops.length).toBe(creates.length);
        });

        it("revokes UPDATE and DELETE from every client role, not only guarding them", () => {
            expect(source).toMatch(/revoke update, delete on caution_ledger from public, anon, authenticated/i);
            expect(source).toMatch(/revoke all on caution_ledger from anon, authenticated/i);
        });

        it("never updates or deletes its own ledger rows anywhere in the block", () => {
            // The guard is not a substitute for the code path: nothing should be
            // trying, and an `update caution_ledger` appearing in 0122 or 0123 would
            // mean a feature that fights its own invariant.
            expect(block()).not.toMatch(/update\s+caution_ledger/i);
            expect(block()).not.toMatch(/delete\s+from\s+caution_ledger/i);
        });
    });

    it("enables RLS with no permissive policy, and revokes everything", () => {
        expect(source).toMatch(/alter table caution_holds enable row level security/i);
        expect(source).toMatch(/alter table caution_ledger enable row level security/i);
        expect(source).not.toMatch(/create policy/i);
    });

    it("derives the balance instead of storing one", () => {
        expect(source).not.toMatch(/balance_inr integer/i);
        expect(block()).toMatch(/sum\s*\(\s*l\.entry_amount_inr\s*\)/i);
    });
});

/* -------------------------------------------------------------------------- */
/* THE POLICY FUNCTION                                                         */
/* -------------------------------------------------------------------------- */

describe("0121 — the hold policy in SQL", () => {
    const source = body("0121_caution_ledger.sql");

    it("computes the hold from the declared value alone, never from a caller", () => {
        expect(source).toMatch(/function public\.caution_hold_for\s*\(\s*p_declared_value integer\s*\)/i);
    });

    it("declares every constant with the name of its TypeScript twin", () => {
        // Read RAW: the twin's name lives in a trailing comment, and sqlOnly() would
        // strip exactly the half of the line this assertion needs.
        const source = read("0121_caution_ledger.sql");
        // The paired assertion is in tests/caution/hold-policy.test.ts, which compares
        // the VALUES. This one catches the quieter half of the drift: a constant added
        // to the SQL with no counterpart, so the UI silently predicts from a stale table.
        const named = [...source.matchAll(/constant\s+(?:integer|numeric)\s*:=\s*[\d.]+\s*;\s*--\s*([A-Z0-9_]+)/g)].map(
            (match) => match[1],
        );
        expect(named).toContain("HOLD_FLOOR_RUPEES");
        expect(named).toContain("HOLD_CEILING_RUPEES");
        expect(named).toContain("UNKNOWN_VALUE_HOLD_RUPEES");
        expect(named.length).toBeGreaterThanOrEqual(9);
    });

    it("clamps between the floor and the ceiling", () => {
        expect(source).toMatch(/greatest\s*\(\s*v_floor/i);
        expect(source).toMatch(/least\s*\(\s*v_ceiling/i);
    });

    it("is deterministic and pins its search path", () => {
        const start = source.indexOf("function public.caution_hold_for");
        const fn = source.slice(start, source.indexOf("$$;", start));
        expect(fn).toMatch(/immutable/i);
        expect(fn).toMatch(/set search_path = public/i);
    });
});

/* -------------------------------------------------------------------------- */
/* THE LIFECYCLE                                                               */
/* -------------------------------------------------------------------------- */

describe("0122 — the hold lifecycle", () => {
    const source = body("0122_caution_hold_lifecycle.sql");

    it("keeps lf_open_claim's signature, so the hold arrives without breaking a caller", () => {
        expect(source).toMatch(
            /function public\.lf_open_claim\s*\(\s*p_item_token text,\s*p_claim_token text,\s*p_proof_answer text default null\s*\)/i,
        );
    });

    /**
     * THE ATOMICITY REQUIREMENT: "a claim can never exist without its hold". The
     * three inserts have to be in the same function body, because a hold created by a
     * SECOND rpc is check-then-act across two transactions, and the window between
     * them is where a claim with no deposit lives.
     */
    it("creates the claim, the hold and the ledger entry in one function body", () => {
        const start = source.indexOf("function public.lf_open_claim");
        const end = source.indexOf("create or replace function", start);
        const fn = source.slice(start, end);

        expect(fn).toMatch(/insert into lf_claims/i);
        expect(fn).toMatch(/insert into caution_holds/i);
        expect(fn).toMatch(/insert into caution_ledger/i);
        expect(fn).toMatch(/for update/i);
    });

    it("sizes the hold from the locked row, through the policy function", () => {
        const start = source.indexOf("function public.lf_open_claim");
        const end = source.indexOf("create or replace function", start);
        const fn = source.slice(start, end);

        expect(fn).toMatch(/caution_hold_for\s*\(\s*v_declared\s*\)/i);
        expect(fn).toMatch(/i\.declared_value/i);
    });

    it("takes no amount as an argument, anywhere in the block", () => {
        // The request-supplied-value mistake, tested structurally rather than by
        // reading every signature. `p_amount`, `p_hold`, `p_cost` — any of them would
        // let a caller name its own deposit.
        expect(block()).not.toMatch(/p_(amount|hold|cost|price|value)\w*\s+(integer|numeric|text)/i);
    });

    it("enforces the concurrent cap, and raises the one refusal the caller can act on", () => {
        const start = source.indexOf("function public.lf_open_claim");
        const end = source.indexOf("create or replace function", start);
        const fn = source.slice(start, end);

        expect(fn).toMatch(/raise exception 'too_many_live_claims'/i);
        expect(fn).toMatch(/status in \('submitted', 'disputed'\)/i);
        // Counting without locking is advisory. Two claims by one caller lock two
        // DIFFERENT item rows, so nothing serialises them but an advisory lock.
        expect(fn).toMatch(/pg_advisory_xact_lock/i);
    });

    it("re-derives the settlement authority instead of receiving it", () => {
        const start = source.indexOf("function public.caution_settle_hold");
        const end = source.indexOf("create or replace function", start);
        const fn = source.slice(start, end);

        // No `p_is_officer`, no `p_amount`, no `p_actor`. The actor is auth.uid().
        expect(fn).not.toMatch(/p_(is_officer|actor|amount)/i);
        expect(flatten(fn)).toMatch(/v_actor uuid := auth\.uid\(\)/i);
        expect(flatten(fn)).toMatch(/role in \('official', 'admin'\)/i);
        expect(fn).toMatch(/finder_confirmed_at/i);
        expect(fn).toMatch(/owner_confirmed_at/i);
    });

    it("settles only from 'held', which is the idempotence the double-count test relies on", () => {
        const start = source.indexOf("function public.caution_settle_hold");
        const end = source.indexOf("create or replace function", start);
        const fn = source.slice(start, end);

        expect(fn).toMatch(/v_hold_state <> 'held'/i);
        expect(fn).toMatch(/for update/i);
    });

    it("releases through a trigger on the two-sided state, not by editing 0102", () => {
        expect(source).toMatch(/create trigger \w+\s+after update on lf_claims/i);
        const start = source.indexOf("function public.caution_release_on_approval");
        const fn = source.slice(start, source.indexOf("$$;", start));
        expect(fn).toMatch(/new\.status = 'approved'/i);
        expect(fn).toMatch(/caution_settle_hold/i);
    });

    it("refunds before the withdrawal deletes the claim that identifies the hold", () => {
        const start = source.indexOf("function public.lf_withdraw_claim");
        const end = source.indexOf("revoke all on function public.lf_withdraw_claim", start);
        const fn = source.slice(start, end);

        const settle = fn.search(/caution_settle_hold/i);
        const del = fn.search(/delete from lf_claims/i);
        expect(settle).toBeGreaterThan(-1);
        expect(del).toBeGreaterThan(-1);
        expect(settle, "the refund must be settled while claim_id still resolves").toBeLessThan(del);
    });

    it("warns the claimant from the database, not from a browser-computed figure", () => {
        expect(source).toMatch(/function public\.caution_hold_preview\s*\(\s*p_item_token text\s*\)/i);
        const start = source.indexOf("function public.caution_hold_preview");
        const fn = source.slice(start, source.indexOf("$$;", start));
        expect(fn).toMatch(/caution_hold_for/i);
    });

    it("gives the claimant their own hold by claim token without returning the token", () => {
        // Scoped to the `returns table (...)` block, as 0105's equivalent test is.
        // claim_token IS the parameter — that is the credential being presented — and
        // what must not happen is it coming back out as a column, which would let one
        // door mint a second credential from a first.
        const start = source.indexOf("function public.caution_hold_for_claim");
        const returnsAt = source.indexOf("returns table (", start);
        expect(returnsAt, "expected a returns table block").toBeGreaterThan(-1);

        const returns = source.slice(returnsAt, source.indexOf("\nlanguage", returnsAt));
        expect(returns).not.toMatch(/claim_token/i);
        expect(returns).toMatch(/hold_id/i);
    });
});

/* -------------------------------------------------------------------------- */
/* THE AUTHORISATION SURFACE — the part that shipped broken before              */
/* -------------------------------------------------------------------------- */

describe("definer functions are revoked from public and granted narrowly", () => {
    /**
     * The NAMES of the `security definer` functions this feature adds.
     *
     * Matched by name rather than by full signature: these declarations wrap their
     * parameter lists over half a dozen lines while the `revoke` statements name only
     * the types on one, and a signature-equality test would be asserting about line
     * breaks. Exact signatures for the pre-existing claim doors are already pinned in
     * tests/features/migrations.test.ts, and the grant assertions below do check the
     * signature text — a revoke naming a signature that does not exist aborts the
     * whole migration, so that half is worth pinning.
     */
    function definerFunctions(): string[] {
        const names: string[] = [];
        for (const name of cautionFiles()) {
            const source = body(name);
            for (const match of source.matchAll(/create or replace function public\.([a-z_]+)\s*\(/gi)) {
                const tail = source.slice(match.index ?? 0, (match.index ?? 0) + 1200);
                if (/security definer/i.test(tail)) names.push(match[1]);
            }
        }
        return [...new Set(names)];
    }

    it("finds the definer functions this feature adds", () => {
        const names = definerFunctions();
        expect(names.length).toBeGreaterThanOrEqual(6);
        for (const expected of [
            "caution_settle_hold",
            "lf_open_claim",
            "lf_withdraw_claim",
            "caution_adjudicate_dispute",
            "caution_dispute_queue",
        ]) {
            expect(names, `${expected} should be a security definer function`).toContain(expected);
        }
    });

    /**
     * THE RULE, applied to every one of them. EXECUTE defaults to PUBLIC, so a
     * "private" definer function is public in name only until it is revoked from
     * public — and a definer function that is callable by anyone is a table write
     * path that bypasses every grant on that table. This is the class of bug that
     * leaked every claim token the first time this module shipped.
     */
    it("revokes each one from public", () => {
        const source = block();
        for (const fn of definerFunctions()) {
            expect(
                flatten(source),
                `${fn} is security definer but never revoked from public`,
            ).toMatch(
                new RegExp(
                    `revoke all on function public\\.${fn}\\([^)]*\\) from public`,
                    "i",
                ),
            );
        }
    });

    /**
     * Revoking is half of it. Granting to PUBLIC, or to no one at all, is the same
     * bug wearing a different hat: PostgREST resolves the RPC through `anon` or
     * `authenticated`, so a function granted only to `postgres` is unreachable from
     * the application however correct its checks are.
     */
    it("grants each one to a named role and never to public", () => {
        const source = block();
        const callable = [
            "lf_open_claim",
            "lf_withdraw_claim",
            "caution_hold_preview",
            "caution_hold_for_claim",
            "caution_adjudicate_dispute",
            "caution_dispute_queue",
            "caution_my_summary",
            "caution_my_holds",
            "caution_my_statement",
        ];

        for (const fn of callable) {
            const grant = source.match(
                new RegExp(`grant execute on function public\\.${fn}\\([^;]*\\) to ([^;]+);`, "i"),
            );
            expect(grant, `${fn} is never granted execute to any role`).not.toBeNull();
            expect(grant![1].toLowerCase(), `${fn} is granted to public`).not.toContain("public");
            expect(grant![1].toLowerCase()).toMatch(/anon|authenticated/);
        }
    });

    it("grants the settlement helper to no role at all", () => {
        // The internal door. If a client could call caution_settle_hold directly it
        // could choose which of its own holds to refund.
        const source = block();
        expect(source).toMatch(/revoke all on function public\.caution_settle_hold/i);
        expect(source).not.toMatch(/grant execute on function public\.caution_settle_hold/i);
    });

    it("pins the search path on every definer function", () => {
        // A definer function without a pinned search_path can be redirected through a
        // hostile schema — the standard Supabase footgun, and cheap to assert.
        for (const name of cautionFiles()) {
            const source = body(name);
            for (const match of source.matchAll(/create or replace function public\.[a-z_]+\([^)]*\)/gi)) {
                const tail = source.slice(match.index ?? 0, (match.index ?? 0) + 1200);
                if (!/security definer/i.test(tail)) continue;
                expect(
                    tail,
                    `${name}: a security definer function without 'set search_path = public'`,
                ).toMatch(/set search_path\s*=\s*public/i);
            }
        }
    });

    it("resolves an officer from the session, never from a parameter", () => {
        const source = body("0123_caution_adjudication.sql");
        const start = source.indexOf("function public.caution_adjudicate_dispute");
        const fn = source.slice(start, source.indexOf("revoke all on function public.caution_adjudicate_dispute", start));

        expect(fn).toMatch(/from users u/i);
        expect(fn).toMatch(/u\.id = auth\.uid\(\)/i);
        expect(fn).toMatch(/u\.role in \('official', 'admin'\)/i);
        expect(fn).toMatch(/raise exception 'not_officer'/i);
        expect(fn).toMatch(/raise exception 'adjudication_needs_reason'/i);
        // It cannot approve a claim; it can only settle the money and reject.
        expect(fn).not.toMatch(/set status = 'approved'/i);
        expect(fn).toMatch(/status = 'rejected'/i);
    });

    it("gates every officer read on the same role check", () => {
        for (const fn of ["caution_dispute_queue", "caution_dispute_history"]) {
            const source = body("0123_caution_adjudication.sql");
            const start = source.indexOf(`function public.${fn}`);
            expect(start, `${fn} is missing`).toBeGreaterThan(-1);
            const body_ = source.slice(start, source.indexOf("$$;", start));
            expect(body_).toMatch(/u\.role in \('official', 'admin'\)/i);
            expect(body_).toMatch(/raise exception 'not_officer'/i);
        }
    });

    it("never returns a claim token from any door in the block", () => {
        // 0102's rule for lf_finder_claims and 0105's for lf_claim_by_token, applied
        // to everything this feature adds: whoever can read the credential can perform
        // the confirmation, and both halves together close an item alone.
        for (const name of cautionFiles()) {
            const source = body(name);
            for (const match of source.matchAll(/returns table\s*\(([\s\S]*?)\)\s*\n\s*language/gi)) {
                expect(
                    match[1],
                    `${name} returns a claim_token from a table-returning function`,
                ).not.toMatch(/claim_token/i);
            }
        }
    });
});

/* -------------------------------------------------------------------------- */
/* THE ESTIMATE COLUMN                                                         */
/* -------------------------------------------------------------------------- */

describe("0120 — the declared value", () => {
    const source = body("0120_caution_declared_value.sql");

    it("adds the column to lf_items and to nothing else", () => {
        expect(flatten(source)).toMatch(
            /alter table lf_items add column if not exists declared_value integer/i,
        );
    });

    it("keeps it optional, because forcing it suppresses adoption", () => {
        expect(source).not.toMatch(/declared_value integer[^;]*not null/i);
        expect(source).toMatch(/declared_value is null/i);
    });

    it("bounds it at both ends, so ₹0 is unrepresentable", () => {
        expect(source).toMatch(/declared_value > 0/i);
        expect(source).toMatch(/declared_value <= 10000000/i);
    });

    it("does not widen the public view", () => {
        // 0102 built lf_items_public to keep `contact` out of a browser's hands and
        // enumerates its columns. declared_value is not added to it: the claimant is
        // owed the HOLD, which caution_hold_preview() returns, not the raw estimate.
        expect(block()).not.toMatch(/create or replace view public\.lf_items_public/i);
    });
});
