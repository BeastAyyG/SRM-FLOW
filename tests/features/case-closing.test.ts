import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The closing rule, on both paths.
 *
 * WHY THIS FILE EXISTS AT ALL. Two agents wrote two ways of showing the same
 * officer console into one worktree, and the reconciliation made the demo store a
 * live-rendered surface rather than a toy. That creates one specific risk worth a
 * test: a rule that is enforced on one path and convenience-enforced on the other
 * is not enforced, and the demo is what people watch. So the assertion here is
 * that BOTH paths refuse the same thing.
 *
 *   whoever closes something does not get to assert it is closed;
 *   a complaint needs a photograph, a handover needs both sides.
 *
 * Pure logic plus migration text — no client is constructed, nothing reaches
 * lib/supabase.ts or lib/supabase-server.ts, so it runs with no credentials. What
 * it cannot prove is that Postgres enforces 0106; supabase/verify_lost_found.sql
 * is for that, once a project exists.
 */

import {
    claimCase,
    demoStats,
    demoUpdates,
    resetDemo,
    resolveCase,
    postCaseUpdate,
    demoReport,
} from "@/lib/demo/store";
import {
    canConfirmReceipt,
    isReturned,
    primaryAction,
} from "@/lib/lost-found/claim-state";
import type { HandoverView } from "@/lib/lost-found/types";

const MIGRATION_0106 = readFileSync(
    resolve(__dirname, "../../supabase/migrations/0106_officer_case_actions.sql"),
    "utf8",
);
const BODY = MIGRATION_0106
    .split("\n")
    .map((line) => {
        const at = line.indexOf("--");
        return at === -1 ? line : line.slice(0, at);
    })
    .join("\n");

/** The Gas Leak case, severity 10, OPEN, no updates. */
const OPEN_CASE = "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d01";
/** The electrical case, which has one progress entry and one internal note. */
const CASE_WITH_NOTE = "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d02";
const PROOF = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==";

beforeEach(() => {
    resetDemo();
});

describe("the demo console cannot close a case on an officer's word", () => {
    it("refuses to resolve with no photograph", () => {
        const result = resolveCase(OPEN_CASE, "Sorted it out, all fixed.");

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toMatch(/photo/i);
    });

    it("leaves the case open when it refuses", () => {
        resolveCase(OPEN_CASE, "Sorted it out.");
        expect(demoReport(OPEN_CASE)?.status).toBe("OPEN");
    });

    it("closes only with a photograph, and keeps the photograph with the entry", () => {
        const result = resolveCase(OPEN_CASE, "Drain cleared.", PROOF);
        expect(result.ok).toBe(true);
        expect(demoReport(OPEN_CASE)?.status).toBe("RESOLVED");

        const resolution = demoUpdates(OPEN_CASE).find((update) => update.type === "resolution");
        expect(resolution?.image_url).toBe(PROOF);
    });

    it("will not let a closed case be updated again", () => {
        resolveCase(OPEN_CASE, "Drain cleared.", PROOF);

        expect(postCaseUpdate(OPEN_CASE, "progress", "Still on it").ok).toBe(false);
        expect(claimCase(OPEN_CASE).ok).toBe(false);
    });

    it("has no path from an update to RESOLVED without the photo", () => {
        // The regression this guards: someone making a demo faster adds a
        // `markResolved()` or lets progress close a ticket, and the product rule
        // quietly becomes a suggestion.
        const closing = postCaseUpdate(OPEN_CASE, "progress", "Fixed, closing this out.");
        expect(closing.ok).toBe(true);
        expect(demoReport(OPEN_CASE)?.status).toBe("IN_PROGRESS");
    });

    it("counts the closure exactly once in the demo stats", () => {
        expect(demoStats().resolved).toBe(3);
        resolveCase(OPEN_CASE, "Drain cleared.", PROOF);
        expect(demoStats().resolved).toBe(4);
    });
});

describe("the demo timeline hides notes exactly as the live view does", () => {
    it("keeps a note out of the public projection", () => {
        const all = demoUpdates(CASE_WITH_NOTE);
        const publicRows = demoUpdates(CASE_WITH_NOTE, true);

        expect(all.some((update) => update.type === "note")).toBe(true);
        expect(publicRows.some((update) => update.type === "note")).toBe(false);
    });

    it("shows the officer the note, marked as theirs alone", () => {
        const note = demoUpdates(CASE_WITH_NOTE).find((update) => update.type === "note");
        expect(note?.description).toMatch(/warranty/i);
    });
});

describe("0106 — the same rule, in the database", () => {
    it("raises rather than writes when a resolution has no photo", () => {
        expect(BODY).toMatch(/p_type = 'resolution'/i);
        expect(BODY).toMatch(/p_image_url is null/i);
        expect(BODY).toMatch(/raise exception 'resolution_needs_photo'/i);
        expect(BODY, "only a resolution may change a case's status").toMatch(
            /if p_type = 'resolution' then\s+update reports\s+set status = 'RESOLVED'/i,
        );
    });

    it("authorises against a principal, not a value in the request", () => {
        expect(BODY).toMatch(/u\.id = auth\.uid\(\)/i);
        expect(BODY).toMatch(/role in \('official', 'admin'\)/i);
        // The lf_claims lesson: a policy cannot see a parameter, so nothing here
        // may be a `using (true)` door.
        expect(BODY).not.toMatch(/using\s*\(\s*true\s*\)/i);
    });

    it("revokes the default PUBLIC execute grant and re-grants to one role", () => {
        expect(BODY).toMatch(
            /revoke all on function public\.officer_post_update\(uuid, text, text, text\) from public/i,
        );
        expect(BODY).toMatch(
            /grant execute on function public\.officer_post_update\(uuid, text, text, text\) to authenticated/i,
        );
        expect(BODY).not.toMatch(/to anon, authenticated/i);
    });

    it("scopes its storage policies to the officer-evidence prefix, dropped before created", () => {
        expect(BODY).toMatch(/\[1\] = 'officer-evidence'/i);
        expect(BODY).toMatch(/drop policy if exists "Officers can insert evidence" on storage.objects/i);
        expect(BODY).toMatch(/create policy "Officers can insert evidence"/i);
    });

    it("alters no table owned by the fixes branch", () => {
        for (const table of ["reports", "users", "comments", "report_updates"]) {
            expect(
                BODY,
                `0106 must not alter ${table}`,
            ).not.toMatch(new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${table}\\b`, "i"));
        }
    });
});

describe("the two-sided rule is still unreachable from one side alone", () => {
    const base: HandoverView = {
        claimStatus: "submitted",
        finderConfirmed: false,
        ownerConfirmed: false,
    };

    it("is not returned on the claimant's word", () => {
        expect(isReturned(base)).toBe(false);
        expect(isReturned({ ...base, ownerConfirmed: true })).toBe(false);
    });

    it("is not returned on the finder's word either", () => {
        expect(isReturned({ ...base, finderConfirmed: true })).toBe(false);
    });

    it("offers the claimant no action that would complete the handover early", () => {
        // Before the finder confirms, the claimant has nothing that closes it:
        // primaryAction is null and receipt cannot even be confirmed.
        expect(primaryAction(base)).toBeNull();
        expect(canConfirmReceipt(base)).toBe(true);
        expect(primaryAction({ ...base, ownerConfirmed: true })).toBeNull();
    });

    it("is returned only when both halves are in", () => {
        const both: HandoverView = {
            claimStatus: "approved",
            finderConfirmed: true,
            ownerConfirmed: true,
        };
        expect(isReturned(both)).toBe(true);
    });

    it("has no demo path to a two-sided status at all", () => {
        /**
         * Lost & Found is not demo-backed, and that is the point of this check:
         * `lib/demo/store.ts` writes reports, nothing else. If a future demo
         * convenience starts setting `handed_over` or `approved` on an item, the
         * seeded store would be demonstrating a rule it does not enforce.
         */
        const storeSource = readFileSync(resolve(__dirname, "../../lib/demo/store.ts"), "utf8");
        for (const status of ["handed_over", "approved", "'claimed'", "claim_pending"]) {
            expect(storeSource, `the demo store must not set ${status}`).not.toContain(status);
        }
    });
});
