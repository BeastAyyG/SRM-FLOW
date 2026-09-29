'use server'

import { createServerSupabase } from "@/lib/supabase/server";
import { requireOfficer, requireUser } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import type { Report, ReportAssignment, ReportUpdate, ReportUpdateType } from "@/lib/types";

/**
 * Every function here used to build its own client from a get-only cookie factory, which
 * cannot persist a token refresh (that is why sessions appeared to work at all — middleware.ts
 * renews them per request). They now share createServerSupabase().
 *
 * Server actions are dispatched by action id rather than by path, so middleware.ts never sees
 * them: each action has to authorise itself. claimReport already did; postUpdate only checked
 * that a user existed, and getNearbyReportsForOfficer checked nothing at all.
 */

export async function claimReport(reportId: string): Promise<ActionResult<ReportAssignment>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase
        .from('report_assignments')
        .insert({
            report_id: reportId,
            officer_id: principal.data.user.id,
            status: 'ACTIVE'
        })
        .select()
        .single();

    if (error) {
        console.error("Error claiming report:", error);
        return fail('db', error.message);
    }

    const { error: statusError } = await supabase
        .from('reports')
        .update({ status: 'IN_PROGRESS', officer_id: principal.data.user.id })
        .eq('id', reportId);

    if (statusError) {
        // The assignment already exists, so this is reported rather than swallowed: an
        // officer would otherwise see a claimed ticket still listed as OPEN.
        console.error("Claimed report but could not move it to IN_PROGRESS:", statusError);
    }

    return ok(data as ReportAssignment);
}

/**
 * Posts a progress update, a resolution, or an internal note.
 *
 * A resolution without an image is rejected here, not just in the UI: the whole product
 * promise is "work done, final photo posted, then closed", and a client-side check alone
 * could be bypassed by calling the action directly. work-console.tsx:22-26 discarded the
 * selected file and passed imageUrl: undefined every time, so tickets closed with no proof.
 */
export async function postUpdate(
    reportId: string,
    type: ReportUpdateType,
    description: string,
    imageUrl?: string
): Promise<ActionResult<ReportUpdate>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    if (!description || !description.trim()) {
        return fail('validation', 'Describe the action taken.');
    }
    if (type === 'resolution' && !imageUrl) {
        return fail('validation', 'A resolution photo is required to close this report.');
    }

    const supabase = await createServerSupabase();
    const { data, error } = await supabase
        .from('report_updates')
        .insert({
            report_id: reportId,
            officer_id: principal.data.user.id,
            type,
            description,
            image_url: imageUrl
        })
        .select()
        .single();

    if (error) {
        console.error("Error posting update:", error);
        return fail('db', error.message);
    }

    if (type === 'resolution') {
        const { error: statusError } = await supabase
            .from('reports')
            .update({ status: 'RESOLVED' })
            .eq('id', reportId);

        if (statusError) {
            console.error("Posted resolution but could not close the report:", statusError);
            return fail('db', statusError.message);
        }

        // report_assignments had no UPDATE policy before migration 0008, so this write was
        // rejected by RLS and the result was never checked: a closed ticket stayed in the
        // officer's ACTIVE list forever. The error is still logged, because a policy can be
        // missing again in a database that has not had 0008 applied.
        const { error: assignError } = await supabase
            .from('report_assignments')
            .update({ status: 'COMPLETED' })
            .eq('report_id', reportId)
            .eq('officer_id', principal.data.user.id);

        if (assignError) {
            console.error("Failed to complete assignment:", assignError.message);
        }
    }

    return ok(data as ReportUpdate);
}

/**
 * Returns open complaints within radiusKm of a point. There is no PostGIS in this project,
 * so this is a bounding box followed by an in-memory Euclidean refine.
 */
export async function getNearbyReportsForOfficer(
    lat: number,
    lng: number,
    radiusKm: number = 5
): Promise<ActionResult<Report[]>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const range = radiusKm / 111;

    const { data, error } = await supabase
        .from('reports')
        .select('*')
        .gte('lat', lat - range)
        .lte('lat', lat + range)
        .gte('lng', lng - range)
        .lte('lng', lng + range)
        .neq('status', 'RESOLVED')
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) return fail('db', error.message);

    const rows = (data ?? []) as Report[];
    const within = rows.filter((r) => {
        const d = Math.sqrt(Math.pow(r.lat - lat, 2) + Math.pow(r.lng - lng, 2)) * 111;
        return d <= radiusKm;
    });

    return ok(within);
}

/**
 * Every unresolved complaint, ordered the way the queue is worked: severity first, then the
 * oldest. This is the fallback for an officer whose GPS is denied — /officer/nearby used to
 * render a dead-end permission panel with a retry button and nothing else, which for someone
 * already standing on campus meant the console had no route to any complaint at all.
 *
 * No radius is applied: a campus-wide list must not silently become a filter on wherever the
 * officer happens to be, and lat/lng are the only location reports holds (0001).
 */
export async function getCampusReportsForOfficer(): Promise<ActionResult<Report[]>> {
    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();

    const { data, error } = await supabase
        .from('reports')
        .select('*')
        .neq('status', 'RESOLVED')
        .order('severity', { ascending: false })
        .order('created_at', { ascending: true })
        .limit(100);

    if (error) return fail('db', error.message);

    return ok((data ?? []) as Report[]);
}

export type OfficerAssignment = Report & { assignment_id: string; assigned_at: string };
export async function getMyAssignments(): Promise<ActionResult<OfficerAssignment[]>> {
    const principal = await requireUser();
    if (!principal.ok) return fail(principal.code, principal.error);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase
        .from('report_assignments')
        .select(`
            *,
            reports (*)
        `)
        .eq('officer_id', principal.data.id)
        .eq('status', 'ACTIVE');

    if (error) return fail('db', error.message);

    type Joined = { id: string; assigned_at: string; reports: Report | Report[] | null };
    const assignments = ((data ?? []) as Joined[])
        .map((a) => ({
            ...(Array.isArray(a.reports) ? a.reports[0] : a.reports),
            assignment_id: a.id,
            assigned_at: a.assigned_at
        }))
        .filter((r): r is OfficerAssignment => Boolean(r.id));

    return ok(assignments);
}
