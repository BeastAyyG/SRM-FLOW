"use server";

/**
 * The routing map's action layer: the admin's hands, the officer's eyes.
 *
 * WHY EVERY FUNCTION HERE CHECKS FOR ITSELF.
 * Next dispatches a server action by its opaque action id, not by the request
 * path, so `middleware.ts` never sees one. A caller who posts directly to
 * `saveRule` has not passed the `/officer` gate and never will. Two independent
 * layers therefore exist here and neither is decoration:
 *
 *   1. This file asks first. `requireAdmin()` reads `public.users.role` for the
 *      session's own `auth.uid()` and returns `forbidden` without touching the
 *      database otherwise. It exists so a refusal is a sentence rather than a
 *      Postgres error, and so a UI can decide what to offer.
 *   2. The database asks last, and is the authority. Every write in
 *      `0112_routing_functions.sql` is `security definer` and calls
 *      `routing_is_admin()`, which resolves `auth.uid()` against a JWT inside
 *      Postgres. That check cannot be skipped by finding another code path into
 *      the same table, because the table has no write policy at all (`0113`) —
 *      there is no door that bypasses it.
 *
 * An action is never trusted to pass a caller's identity to a definer function,
 * and no function in `0112` accepts one: `get_my_routed_queue()` takes no
 * argument at all, so "read somebody else's queue" is not a call that exists to
 * be misused. `reassignReport` is the one place a target officer id is supplied
 * by a person, and there the ADMIN is the caller (`auth.uid()`) and the id is the
 * thing being validated — against `routing_officer_is_eligible`, so an admin
 * cannot hand a complaint to a citizen either.
 *
 * DEMO MODE. `lib/demo/*` seeds a showable app with no credentials, and the
 * officer queue reads it. Routing is not seeded: a simulated routing map would
 * let a demonstration appear to move work between people who are not there, and
 * a demo that implies an officer was routed when nothing was ever written is the
 * kind of demo that gets believed. So the queue's scope control uses these
 * actions only in live mode, and `getMyRoutedQueue` says so explicitly rather
 * than returning an empty list that looks like an honest empty list.
 */

import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { getRole, requireUser } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import {
    previewRoute as previewRouteCore,
    type RoutePreview,
    type RoutingRule,
    type UnroutedReport,
    type RouteTarget,
} from "@/lib/routing";
import {
    officerFromRow,
    rulesFromRows,
    unroutedFromRow,
    type OfficerOption,
    type RoutedQueueRow,
    type RoutingRuleRow,
    type UnroutedReportRow,
} from "@/lib/routing/rows";

const ADMIN_ROLE = "admin";

/**
 * Postgres errors that mean "the map is not installed here", as opposed to
 * "you may not". A project with 0110-0113 not yet applied returns PGRST202 for
 * every one of these calls, and an admin console that reported that as a
 * permission failure would send the operator chasing a role they already have.
 */
const MISSING_FUNCTION_CODES = new Set(["PGRST202", "42883"]);

function notInstalled(detail: string): ActionResult<never> {
    return fail(
        "not_found",
        `The routing module is not applied to this project yet. Run supabase/migrations/0110-0113. (${detail})`
    );
}

function describeError(error: { message?: string; code?: string } | null | undefined): string {
    if (!error) return "unknown error";
    const code = error.code ? `${error.code}: ` : "";
    return `${code}${error.message ?? "no message"}`;
}

/** True when the failure is an absent function rather than a refused caller. */
function isMissing(error: { message?: string; code?: string } | null | undefined): boolean {
    if (!error) return false;
    return MISSING_FUNCTION_CODES.has(error.code ?? "") || /does not exist/i.test(error.message ?? "");
}

/** A SQL `raise exception 'routing_admin_required'` arriving through PostgREST. */
function isRefusal(message: string | undefined, needle: string): boolean {
    return typeof message === "string" && message.includes(needle);
}

/**
 * The one authorisation gate in this file.
 *
 * Reads the role for the caller's own session id. A caller cannot supply one:
 * `requireUser()` asks Supabase's `auth.getUser()`, which verifies the JWT, and
 * `getRole()` reads `public.users` for that id and that id only.
 */
async function requireAdmin(): Promise<ActionResult<{ userId: string }>> {
    const userResult = await requireUser();
    if (!userResult.ok) return fail(userResult.code, userResult.error);

    const role = await getRole(userResult.data.id);
    if (role !== ADMIN_ROLE) {
        return fail("forbidden", "Only an admin may change the routing map.");
    }

    return ok({ userId: userResult.data.id });
}

/** A session, any session. Queue reads need one; they do not need a role. */
async function requireSession(): Promise<ActionResult<{ userId: string }>> {
    const userResult = await requireUser();
    if (!userResult.ok) return fail(userResult.code, userResult.error);
    return ok({ userId: userResult.data.id });
}

/* ------------------------------------------------------------------ reads */

export async function listRules(): Promise<ActionResult<RoutingRule[]>> {
    const session = await requireSession();
    if (!session.ok) return fail(session.code, session.error);

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { data, error } = await supabase.rpc("list_routing_rules");
    if (error) {
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] list_routing_rules failed:", error.message);
        return fail("db", `The routing map could not be read. ${error.message}`);
    }

    return ok(rulesFromRows((data ?? []) as RoutingRuleRow[]));
}

export async function listOfficers(): Promise<ActionResult<OfficerOption[]>> {
    const session = await requireSession();
    if (!session.ok) return fail(session.code, session.error);

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { data, error } = await supabase.rpc("list_routing_officers");
    if (error) {
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] list_routing_officers failed:", error.message);
        return fail("db", `The officer list could not be read. ${error.message}`);
    }

    const options = ((data ?? []) as { id: string; name: string | null; role: string }[])
        .map(officerFromRow)
        .filter((option): option is OfficerOption => option !== null);

    return ok(options);
}

/**
 * The unrouted pile. Admin only, because it names every unowned complaint on
 * campus and the fix belongs to whoever may edit the map.
 */
export async function getUnroutedReports(limit = 100): Promise<ActionResult<UnroutedReport[]>> {
    const admin = await requireAdmin();
    if (!admin.ok) return fail(admin.code, admin.error);

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { data, error } = await supabase.rpc("admin_get_unrouted_reports", {
        p_limit: clampLimit(limit, 100, 500),
    });

    if (error) {
        if (isRefusal(error.message, "routing_admin_required")) {
            return fail("forbidden", "Only an admin may read the unrouted pile.");
        }
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] admin_get_unrouted_reports failed:", error.message);
        return fail("db", `The unrouted pile could not be read. ${error.message}`);
    }

    return ok(((data ?? []) as UnroutedReportRow[]).map(unroutedFromRow));
}

/**
 * The caller's own routed queue.
 *
 * There is no officer id to pass, in this signature or in the function behind it.
 * `get_my_routed_queue()` resolves `auth.uid()` inside Postgres and filters
 * `report_assignments.officer_id = auth.uid()` while the caller's own RLS policy
 * on that table applies as well, because the function is SECURITY INVOKER. Two
 * independent restrictions, and neither can be lifted from the client: an admin
 * calling it gets their own assignments, not the room's.
 *
 * A failure here degrades to an empty list WITH `reason` set, because this is
 * reached from the officer's working surface and an officer staring at a blank
 * table cannot tell "nothing is yours" from "the database is unreachable".
 */
export type MyRoutedQueue = {
    rows: RoutedQueueRow[];
    /** True when the read failed. Empty rows and degraded are different sentences. */
    degraded: boolean;
    reason?: string;
};

export async function getMyRoutedQueue(): Promise<ActionResult<MyRoutedQueue>> {
    const session = await requireSession();
    if (!session.ok) return fail(session.code, session.error);

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return ok({ rows: [], degraded: true, reason: (error as Error).message });
    }

    const { data, error } = await supabase.rpc("get_my_routed_queue");

    if (error) {
        console.error("[routing] get_my_routed_queue failed:", error.message);
        const reason = isMissing(error)
            ? "The routed queue is not installed on this project yet — apply supabase/migrations/0110-0113."
            : error.message;
        return ok({ rows: [], degraded: true, reason });
    }

    return ok({ rows: (data ?? []) as RoutedQueueRow[], degraded: false });
}

/* ----------------------------------------------------------------- writes */

export type SaveRuleInput = {
    category: string;
    /** `null`, `''` or omitted all mean the category fallback tier. */
    venue?: string | null;
    officerId: string;
    backupOfficerId?: string | null;
    note?: string | null;
    active?: boolean;
};

/**
 * Create or replace the rule for one (category, venue) slot. Admin only.
 *
 * There is no rule id in this input, by design: `routing_rule` is keyed by
 * (category, venue) with `unique nulls not distinct`, so "edit a rule" and "add a
 * rule that replaces it" are the same upsert and cannot create a second rule for
 * one slot. A UI that let an admin change a rule's CATEGORY would be deleting one
 * slot and creating another, which is why the edit form keeps category and venue
 * read-only.
 *
 * `previewRoute` is what the admin is expected to have looked at before this is
 * called. It is not enforced here — the same map is what both read, and an
 * enforcement that only re-runs the resolver on the way in proves nothing.
 */
export async function saveRule(input: SaveRuleInput): Promise<ActionResult<RoutingRule>> {
    const admin = await requireAdmin();
    if (!admin.ok) return fail(admin.code, admin.error);

    const category = (input.category ?? "").trim();
    if (!category) return fail("validation", "Choose a category.");
    if (!(input.officerId ?? "").trim()) return fail("validation", "Choose which officer owns it.");

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { data, error } = await supabase.rpc("admin_upsert_routing_rule", {
        p_category: category,
        p_venue: (input.venue ?? "").trim() || null,
        p_officer_id: input.officerId.trim(),
        p_backup_officer_id: (input.backupOfficerId ?? "").trim() || null,
        p_note: (input.note ?? "").trim() || null,
        p_active: input.active !== false,
    });

    if (error) {
        if (isRefusal(error.message, "routing_admin_required")) {
            return fail("forbidden", "Only an admin may change the routing map.");
        }
        if (isRefusal(error.message, "routing_officer_not_eligible")) {
            return fail("validation", "That person is not an officer account, so no rule may point at them.");
        }
        if (isRefusal(error.message, "routing_backup_not_eligible")) {
            return fail("validation", "The backup is not an officer account either.");
        }
        if (isRefusal(error.message, "routing_category_required")) {
            return fail("validation", "Choose a category.");
        }
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] admin_upsert_routing_rule failed:", error.message);
        return fail("db", "The rule was not saved. Nothing has changed.");
    }

    const saved = (data as RoutingRuleRow[] | RoutingRuleRow | null);
    const rows = Array.isArray(saved) ? saved : saved ? [saved] : [];
    const rule = rulesFromRows(rows)[0];

    if (!rule) {
        // A definer function that returns no row wrote nothing. Reporting success
        // here would be the exact bug this repo already fixed twice elsewhere.
        return fail("rls_blocked", "The rule was not saved. Nothing has changed.");
    }

    revalidatePath("/officer/routing");
    return ok(rule);
}

/**
 * Disable, or re-enable. The reversible half of the only destructive-looking
 * operation in this surface: switching a rule off keeps the row, keeps
 * `routing_change_log`, and keeps every `report_route` row that already fired
 * from it — so the person who used to own that work stays visible.
 */
export async function disableRule(ruleId: string, active = false): Promise<ActionResult<RoutingRule>> {
    const admin = await requireAdmin();
    if (!admin.ok) return fail(admin.code, admin.error);

    if (!(ruleId ?? "").trim()) return fail("validation", "That is not a rule.");

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { data, error } = await supabase.rpc("admin_set_routing_rule_active", {
        p_rule_id: ruleId.trim(),
        p_active: active === true,
    });

    if (error) {
        if (isRefusal(error.message, "routing_admin_required")) {
            return fail("forbidden", "Only an admin may change the routing map.");
        }
        if (isRefusal(error.message, "routing_rule_not_found")) {
            return fail("not_found", "That rule no longer exists.");
        }
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] admin_set_routing_rule_active failed:", error.message);
        return fail("db", "The rule was not changed. Nothing has moved.");
    }

    const rows = (Array.isArray(data) ? data : data ? [data] : []) as RoutingRuleRow[];
    const rule = rulesFromRows(rows)[0];
    if (!rule) return fail("rls_blocked", "The rule was not changed. Nothing has moved.");

    revalidatePath("/officer/routing");
    return ok(rule);
}

/**
 * Move one case off the map's answer, by hand. Admin only, and recorded as
 * `reason = 'manual'`.
 *
 * The reason matters more here than anywhere else in the module: an override
 * written as `category-rule` would tell the next reader that a rule chose that
 * officer, and they would go looking for a rule that says so and find one that
 * says something else. The audit trail is allowed to admit it was a person.
 */
export async function reassignReport(
    reportId: string,
    officerId: string
): Promise<ActionResult<"manual">> {
    const admin = await requireAdmin();
    if (!admin.ok) return fail(admin.code, admin.error);

    if (!(reportId ?? "").trim()) return fail("validation", "That is not a case.");
    if (!(officerId ?? "").trim()) return fail("validation", "Choose which officer takes it.");

    let supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    try {
        supabase = await createServerSupabase();
    } catch (error) {
        return fail("db", (error as Error).message);
    }

    const { error } = await supabase.rpc("admin_reassign_report", {
        p_report_id: reportId.trim(),
        p_officer_id: officerId.trim(),
    });

    if (error) {
        if (isRefusal(error.message, "routing_admin_required")) {
            return fail("forbidden", "Only an admin may reassign a case.");
        }
        if (isRefusal(error.message, "routing_officer_not_eligible")) {
            return fail("forbidden", "That person is not an officer account, so the case cannot be handed to them.");
        }
        if (isRefusal(error.message, "report_not_found")) {
            return fail("not_found", "That case no longer exists.");
        }
        if (isMissing(error)) return notInstalled(describeError(error));
        console.error("[routing] admin_reassign_report failed:", error.message);
        return fail("db", "The case was not reassigned. Nothing has moved.");
    }

    revalidatePath("/officer/routing");
    revalidatePath("/officer/queue");
    return ok("manual");
}

/* --------------------------------------------------------------- simulator */

/**
 * The admin's preview, over the map as it is saved.
 *
 * Pure logic (`lib/routing/tiers.ts`) over a read that has already been
 * authorised, so the answer is the same answer the trigger would give — and no
 * write happens on the way to saying so. `candidate` lets an unsaved rule be
 * merged in, which is the actual question being asked while a form is open:
 * "what would happen if I did this", not "what happens now".
 */
export async function previewRoute(
    target: RouteTarget,
    candidate?: RoutingRule | null
): Promise<ActionResult<RoutePreview>> {
    const session = await requireSession();
    if (!session.ok) return fail(session.code, session.error);

    const rulesResult = await listRules();
    if (!rulesResult.ok) return fail(rulesResult.code, rulesResult.error);

    const rules = candidate
        ? // The candidate replaces whatever already occupies its slot rather than
          // joining it, because that is what saving would do. Leaving both in the
          // list would preview a map with two rules for one (category, venue),
          // which the unique constraint makes unrepresentable.
          mergeCandidate(rulesResult.data, candidate)
        : rulesResult.data;

    return ok(previewRouteCore(rules, target));
}

function mergeCandidate(rules: readonly RoutingRule[], candidate: RoutingRule): RoutingRule[] {
    const replaced = rules.filter(
        (rule) => !(rule.category === candidate.category && (rule.venue ?? null) === (candidate.venue ?? null))
    );
    return [...replaced, candidate];
}

function clampLimit(value: number, fallback: number, max: number): number {
    const n = Number.isFinite(value) ? Math.floor(value) : fallback;
    return Math.max(1, Math.min(n, max));
}
