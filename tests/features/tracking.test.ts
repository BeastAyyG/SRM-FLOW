import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Tracking tokens, tested as pure logic plus migration text.
 *
 * WHAT THIS CAN AND CANNOT PROVE, because the difference matters more here than
 * anywhere else in the suite. There are no Supabase credentials in this
 * environment, so nothing below executes SQL: the definer function
 * `report_status_by_token` is asserted to EXIST, to CHECK THE TOKEN AS AN
 * ARGUMENT and to FILTER REVOKED ROWS — that it is granted narrowly and that no
 * anon-readable path bypasses it. That a real Postgres honours those grants is
 * what supabase/verify_lost_found.sql is for, once there is a project to run it
 * against.
 *
 * What IS proven here, for real: the shape of a token, that a report id can never
 * be one, what a public payload may contain, and that an internal note cannot
 * survive the projection. Those are functions and a text file, and both are
 * available offline.
 *
 * NOTHING HERE IMPORTS lib/supabase.ts OR lib/supabase-server.ts. The action
 * itself is not under test for exactly that reason — app/actions/track-report.ts
 * builds a client, and a unit test that pulls it in dies at collection when the
 * env vars are absent, which is every run here.
 */

import {
    NEVER_PUBLIC_REPORT_FIELDS,
    PUBLIC_REPORT_COLUMNS,
    TRACKING_TOKEN_ALPHABET,
    TRACKING_TOKEN_BYTES,
    TRACKING_TOKEN_LENGTH,
    findNeverPublicField,
    isTrackingToken,
    looksLikeReportId,
    mintTrackingToken,
    parseTrackingToken,
    toPublicReport,
    toPublicTimeline,
    trackPath,
} from "@/lib/tracking";
import { validateCode } from "@/app/track/validation";

const MIGRATION = readFileSync(
    resolve(__dirname, "../../supabase/migrations/0100_report_tracking_tokens.sql"),
    "utf8",
);

/** `--` comments removed, so an assertion cannot match prose about the leak. */
const MIGRATION_BODY = MIGRATION
    .split("\n")
    .map((line) => {
        const at = line.indexOf("--");
        return at === -1 ? line : line.slice(0, at);
    })
    .join("\n");

/** A row straight out of `reports` — everything a token must never reveal. */
function fullReportRow() {
    return {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d01",
        user_id: "6b2f1a90-0000-4000-8000-000000000001",
        category: "Hostel Water",
        severity: 7,
        description: "No water on the second floor of Boys Hostel Block C, room 214.",
        lat: 12.6916,
        lng: 80.2094,
        image_url: "https://example.test/reports/photograph.png",
        officer_id: "6b2f1a90-0000-4000-8000-000000000002",
        status: "IN_PROGRESS",
        created_at: "2026-09-29T04:00:00.000Z",
        upvotes: 12,
    };
}

describe("minting — 500 tokens", () => {
    const minted = Array.from({ length: 500 }, () =>
        mintTrackingToken(new Uint8Array(randomBytes(TRACKING_TOKEN_BYTES))),
    );

    it("produces no collisions", () => {
        expect(new Set(minted).size).toBe(500);
    });

    it("produces the documented length", () => {
        expect(TRACKING_TOKEN_LENGTH).toBe(40);
        for (const token of minted.slice(0, 50)) {
            expect(token).toHaveLength(TRACKING_TOKEN_LENGTH);
        }
    });

    it("produces only lowercase hex, and nothing outside the alphabet", () => {
        expect(TRACKING_TOKEN_ALPHABET).toBe("0123456789abcdef");
        for (const token of minted.slice(0, 50)) {
            expect(token).toMatch(/^[0-9a-f]+$/);
            for (const character of token) {
                expect(TRACKING_TOKEN_ALPHABET).toContain(character);
            }
        }
    });

    it("accepts every token it mints, and mints at least 128 bits", () => {
        for (const token of minted) expect(isTrackingToken(token)).toBe(true);
        // 20 bytes is 160 bits: more unpredictable than the brief's floor, and
        // chosen so a 16-byte uuid can never share the shape. See lib/tracking.ts.
        expect(TRACKING_TOKEN_BYTES * 8).toBeGreaterThanOrEqual(128);
    });

    it("refuses entropy that is too short rather than padding it", () => {
        expect(() => mintTrackingToken(new Uint8Array(randomBytes(8)))).toThrow(/entropy/i);
    });

    it("does not produce two adjacent tokens that differ only in a counter", () => {
        // A walkable surface is the failure mode. Two random tokens share at most
        // a short prefix; a sequence would share almost all of it.
        const [a, b] = [minted[0], minted[1]];
        let shared = 0;
        for (let index = 0; index < a.length; index += 1) {
            if (a[index] !== b[index]) break;
            shared += 1;
        }
        expect(shared).toBeLessThan(6);
    });
});

describe("the enumeration guard — a report id is not a token", () => {
    const uuid = "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d01";

    it("rejects a canonical uuid, and a bare 32-hex one", () => {
        expect(looksLikeReportId(uuid)).toBe(true);
        expect(looksLikeReportId(uuid.replaceAll("-", ""))).toBe(true);
        expect(isTrackingToken(uuid)).toBe(false);
        // The point of the 40-character token: the undashed form, which IS 32 hex
        // characters, still cannot be mistaken for one.
        expect(isTrackingToken(uuid.replaceAll("-", ""))).toBe(false);
    });

    it("names the reason instead of returning a bland false", () => {
        expect(parseTrackingToken(uuid)).toEqual({ ok: false, reason: "report_id" });
        expect(parseTrackingToken(uuid.replaceAll("-", ""))).toEqual({
            ok: false,
            reason: "report_id",
        });
    });

    it("refuses a uuid through the same gate the form uses", () => {
        expect(validateCode(uuid, "live")).toBeNull();
        expect(validateCode(uuid.replaceAll("-", ""), "live")).toBeNull();
    });

    it("refuses everything that is not a token at all", () => {
        for (const junk of ["", "   ", "1234", "TRK-8F2K-3QZ1", "null", "undefined"]) {
            expect(parseTrackingToken(junk).ok, `rejected ${junk}`).toBe(false);
        }
        expect(parseTrackingToken(null).ok).toBe(false);
        expect(parseTrackingToken(undefined).ok).toBe(false);
        // The demo shape is refused by the LIVE gate — each mode validates against
        // its own credential rules, which is why /track/[token] branches on the
        // flag before either gate runs.
        const demoShaped = parseTrackingToken("TRK-8F2K-3QZ1");
        expect(demoShaped.ok).toBe(false);
        if (!demoShaped.ok) expect(demoShaped.reason).toBe("malformed");
    });

    it("tolerates what a human does to a pasted token", () => {
        const token = oneFreshToken()[0];
        expect(parseTrackingToken(`  ${token}  `)).toEqual({ ok: true, token });
        expect(parseTrackingToken(token.toUpperCase())).toEqual({ ok: true, token });
    });

    it("never builds a path that could address a report by id", () => {
        const token = oneFreshToken()[0];
        expect(trackPath(token)).toBe(`/track/${token}`);
        // A uuid would produce a navigable, enumerable URL. It is refused upstream,
        // and `trackPath` is only ever handed something that passed that gate.
        expect(trackPath(token)).not.toContain("b1f0c2a4");
    });
});

/** One fresh token, away from the 500 the suite above asserts on. */
function oneFreshToken(): string[] {
    return [mintTrackingToken(new Uint8Array(randomBytes(TRACKING_TOKEN_BYTES)))];
}

describe("the public payload", () => {
    it("carries exactly the whitelisted columns", () => {
        const payload = toPublicReport(fullReportRow());

        expect(Object.keys(payload ?? {}).sort()).toEqual(
            [...PUBLIC_REPORT_COLUMNS].sort(),
        );
        expect(payload?.category).toBe("Hostel Water");
    });

    it("does not carry a photo, coordinates, a description, or either identity", () => {
        const payload = toPublicReport(fullReportRow());

        // The two lists are meant to be disjoint from the projection, and are
        // asserted so rather than assumed: a field cannot be both required and
        // forbidden, and if that ever stops being true the whitelist wins silently.
        for (const field of NEVER_PUBLIC_REPORT_FIELDS) {
            expect(
                PUBLIC_REPORT_COLUMNS,
                `"${field}" is on both the allowed and the forbidden list`,
            ).not.toContain(field);
        }

        expect(findNeverPublicField(payload)).toBeNull();
        expect(payload).not.toHaveProperty("image_url");
        expect(payload).not.toHaveProperty("lat");
        expect(payload).not.toHaveProperty("lng");
        expect(payload).not.toHaveProperty("user_id");
        expect(payload).not.toHaveProperty("officer_id");
        expect(payload).not.toHaveProperty("description");
    });

    it("returns null rather than an empty object when there is no row", () => {
        expect(toPublicReport(null)).toBeNull();
    });

    it("keeps a raw report row from being handed to the page by accident", () => {
        // The guard is the test: the view's projection is the first boundary and
        // this function is the second, because a second boundary costs nothing and
        // a leak costs everything.
        expect(findNeverPublicField(fullReportRow())).toBe("image_url");
    });
});

describe("the public timeline — type='note' never appears", () => {
    const rows = [
        {
            type: "progress",
            description: "Tanker ordered.",
            image_url: null,
            created_at: "2026-09-29T05:00:00.000Z",
        },
        {
            type: "note",
            description: "Vendor quote needed. Room 214 keeps calling.",
            image_url: null,
            created_at: "2026-09-29T05:05:00.000Z",
        },
        {
            type: "resolution",
            description: "Tank refilled, photographed.",
            image_url: "https://example.test/officer-evidence/x.jpg",
            created_at: "2026-09-29T08:00:00.000Z",
        },
    ];

    it("drops the note", () => {
        const timeline = toPublicTimeline(rows);
        expect(timeline).toHaveLength(2);
        expect(timeline.some((entry) => entry.description.includes("Room 214"))).toBe(false);
    });

    it("has no type field to leak back", () => {
        const timeline = toPublicTimeline(rows);
        for (const entry of timeline) {
            expect(Object.keys(entry).sort()).toEqual(["created_at", "description", "image_url"]);
        }
    });

    it("sorts oldest first and survives an empty or null input", () => {
        const timeline = toPublicTimeline(rows);
        expect(Date.parse(timeline[0].created_at)).toBeLessThan(
            Date.parse(timeline[1].created_at),
        );
        expect(toPublicTimeline([])).toEqual([]);
        expect(toPublicTimeline(null)).toEqual([]);
    });

    it("drops an entry with neither words nor a photograph", () => {
        expect(
            toPublicTimeline([{ type: "progress", description: "", image_url: null }]),
        ).toEqual([]);
    });
});

describe("0100, as text — the doors a token can be checked through", () => {
    it("mints from 20 random bytes, so no uuid shares the shape", () => {
        expect(MIGRATION_BODY).toMatch(/gen_random_bytes\(20\)/);
        expect(MIGRATION_BODY).toMatch(/token text primary key/i);
        expect(MIGRATION_BODY).not.toMatch(/gen_random_bytes\(16\)/);
    });

    it("keeps exactly one live token per report", () => {
        expect(MIGRATION_BODY).toMatch(
            /create unique index uq_report_tokens_live on report_tokens \(report_id\)\s*where revoked_at is null/i,
        );
    });

    it("reads through a definer function that takes the token as an argument", () => {
        // The lesson of lf_claims: RLS evaluates the row and cannot see a query
        // parameter, so a bearer credential cannot be enforced by a policy.
        expect(MIGRATION_BODY).toMatch(
            /create or replace function public\.report_status_by_token\(p_token text\)/i,
        );
        expect(MIGRATION_BODY).toMatch(/security definer/i);
        expect(MIGRATION_BODY).toMatch(/set search_path = public/i);
    });

    it("filters revoked rows out of every token path", () => {
        // Two lookups, one rule: a revoked token resolves to nothing at all, which
        // is the same answer an unknown token gets — see NOT_FOUND_MESSAGE.
        const lookups = MIGRATION_BODY.match(/from report_tokens[\s\S]{0,200}?for update/gi) ?? [];
        expect(lookups.length).toBeGreaterThanOrEqual(2);
        for (const lookup of lookups) {
            expect(lookup, "a token lookup forgot the revoked filter").toMatch(
                /revoked_at is null/i,
            );
        }
    });

    it("revokes the old row when rotating, before minting the new one", () => {
        expect(MIGRATION_BODY).toMatch(/report_token_rotate/i);
        const rotate = MIGRATION_BODY.slice(
            MIGRATION_BODY.indexOf("function public.report_token_rotate"),
        );
        expect(rotate).toMatch(/set revoked_at = now\(\)/i);
        expect(rotate.search(/set revoked_at = now\(\)/i)).toBeLessThan(
            rotate.search(/insert into report_tokens \(report_id, token\)/i),
        );
    });

    it("validates the token shape inside the function as well as outside it", () => {
        const guards = MIGRATION_BODY.match(/v_token !~ '\^\[0-9a-f\]\{40\}\$'/g) ?? [];
        expect(guards.length, "both token functions should refuse on shape").toBeGreaterThanOrEqual(
            2,
        );
    });

    /**
     * THE ONE THAT MATTERS MOST. The original brief asked for the view to be
     * readable by `anon`. A view with no row predicate that anon can select is a
     * list of every complaint on campus, and its readability does not depend on
     * holding a token — which means the token is not the capability and the status
     * page is not private. Both the table and the view are therefore revoked from
     * the browser roles, and only the definer function reaches them.
     */
    it("grants neither the token table nor the view to a browser role", () => {
        expect(MIGRATION_BODY).toMatch(
            /revoke all on public\.report_tokens from anon, authenticated/i,
        );
        expect(MIGRATION_BODY).toMatch(
            /revoke all on public\.report_status_public from anon, authenticated/i,
        );
        expect(MIGRATION_BODY).not.toMatch(
            /grant select on public\.report_status_public to anon/i,
        );
    });

    it("revokes execute before granting it, because execute defaults to PUBLIC", () => {
        const names = ["report_status_by_token", "report_token_rotate"];
        for (const name of names) {
            expect(
                MIGRATION_BODY,
                `${name} must be revoked from public before anything else`,
            ).toMatch(new RegExp(`revoke all on function public\\.${name}\\(text\\) from public`, "i"));
            expect(
                MIGRATION_BODY,
                `${name} must be granted to the two roles that need it, and no wider`,
            ).toMatch(
                new RegExp(
                    `grant execute on function public\\.${name}\\(text\\) to anon, authenticated`,
                    "i",
                ),
            );
        }
    });

    it("still excludes the reporter's sensitive columns from the projection", () => {
        const view = MIGRATION_BODY.slice(
            MIGRATION_BODY.indexOf("view public.report_status_public"),
            MIGRATION_BODY.indexOf("from reports r"),
        );
        for (const column of ["lat", "lng", "user_id", "officer_id"]) {
            expect(view, `the view must not read r.${column}`).not.toMatch(
                new RegExp(`r\\.${column}\\b`),
            );
        }
        expect(view).not.toMatch(/r\.description\b/);
        expect(view).not.toMatch(/r\.image_url\b/);
        expect(view).toMatch(/u\.type <> 'note'/i);
    });
});
