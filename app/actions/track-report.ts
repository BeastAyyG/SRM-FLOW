"use server";

/**
 * The live half of the citizen status page: given a tracking token, show what a
 * token holder is entitled to see, and nothing else.
 *
 * HOW THE CREDENTIAL IS CHECKED — and why it is not checked in the application.
 * The token is read from `report_tokens` by `public.report_status_by_token(text)`
 * (supabase/migrations/0100_report_tracking_tokens.sql §4), a `security definer`
 * function that takes the token as an argument. It has to be a function: RLS
 * evaluates the row and cannot see a query parameter, so no policy on this table
 * could ever express "the caller presented the right token". The view
 * `report_status_public` is not granted to a browser role at all, so this action
 * cannot accidentally widen what the projection allows, and it cannot fall back
 * to reading `reports` — which carries the photo, the description, the
 * coordinates and the reporter's id.
 *
 * NO PARTIAL ANSWER. Unknown, malformed and revoked tokens all resolve to the
 * same `not_found`/`invalid` shape with no detail that would confirm a report
 * exists. There is no path here that queries by `report_id`: a status page
 * addressable by row identifier is an enumerable one.
 *
 * Demo mode never reaches this file — app/track/[token]/page.tsx branches on
 * DEMO_MODE first, so no surface silently fakes a live read.
 */

import { createClient } from "@/lib/supabase-server";
import {
    INVALID_MESSAGES,
    toPublicReport,
    toPublicTimeline,
    parseTrackingToken,
    type TrackingOutcome,
} from "@/lib/tracking";

/** The row shape the RPC returns. Nothing here is rendered directly. */
type StatusRow = {
    report_id: string;
    status: string;
    category: string;
    severity: number;
    created_at: string;
    updates: Record<string, unknown>[] | null;
};

/**
 * Look up one complaint's public status with the token its reporter holds.
 *
 * `last_seen_at` is stamped by the function itself, in the same call, so a
 * lookup and its audit trail cannot drift apart across two round trips.
 */
export async function getReportStatusByToken(token: string): Promise<TrackingOutcome> {
    const parsed = parseTrackingToken(token);

    if (!parsed.ok) {
        // Refused on shape, before any client is built and before any query is
        // planned. A report uuid lands here with `reason: "report_id"`.
        return { ok: false, reason: "invalid", detail: INVALID_MESSAGES[parsed.reason] };
    }

    let report: StatusRow | null;

    try {
        const supabase = createClient();

        const { data, error } = await supabase.rpc("report_status_by_token", {
            p_token: parsed.token,
        });

        if (error) {
            // A failure of the plumbing is not a failure of the credential, and
            // saying "not found" here would send a citizen off to re-type a
            // perfectly good code. It is reported as unavailable instead —
            // never as a status.
            console.error("[track] status lookup failed:", error.message);
            return {
                ok: false,
                reason: "unavailable",
                detail: "The status service is not reachable right now. Try again shortly.",
            };
        }

        const rows = (data ?? []) as StatusRow[];
        report = rows.length > 0 ? rows[0] : null;
    } catch (error) {
        // createClient() throws when the Supabase env vars are absent.
        console.error("[track] unavailable:", (error as Error).message);
        return {
            ok: false,
            reason: "unavailable",
            detail: "The status service is not reachable right now. Try again shortly.",
        };
    }

    if (!report) {
        return { ok: false, reason: "not_found" };
    }

    // Projected down to the whitelisted columns even though the view already
    // excludes the rest — a second boundary costs nothing. The RPC names the
    // key `report_id` because a bearer-token endpoint should not echo a row
    // identifier under the name a query would accept it by.
    const publicReport = toPublicReport({
        id: report.report_id,
        status: report.status,
        category: report.category,
        severity: report.severity,
        created_at: report.created_at,
    });

    if (!publicReport) {
        return { ok: false, reason: "not_found" };
    }

    return {
        ok: true,
        report: publicReport,
        updates: toPublicTimeline(report.updates),
    };
}
