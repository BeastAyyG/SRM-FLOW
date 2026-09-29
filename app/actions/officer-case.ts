"use server";

/**
 * The live officer case surface: read one case with its full timeline, and post
 * to it.
 *
 * WHY THIS FILE EXISTS NEXT TO officer.ts RATHER THAN IN IT. app/actions/officer.ts
 * belongs to the fixes branch, and its shapes are not safe to build on: its writes
 * return values nobody checks, and its queue is a geolocation radius. This is the
 * case-page half, and it is deliberately small.
 *
 * TWO THINGS EVERY ACTION HERE DOES, because neither is automatic:
 *
 *   1. IT AUTHORISES ITSELF. Middleware never runs for a server action — Next
 *      dispatches by action id, not by path — so a caller who posts directly to
 *      the action bypasses the /officer gate entirely. The write therefore goes
 *      through `officer_post_update`, a `security definer` function that tests
 *      `auth.uid()` against `public.users.role`; the SQL is the authority and this
 *      file only asks politely first. A client cannot forge that, because the
 *      role check happens server-side inside Postgres against a JWT.
 *
 *   2. IT USES A COOKIE-BORING CLIENT. `lib/supabase-server.ts` builds a client
 *      with the anon key and no session, so `auth.uid()` is NULL through it and
 *      every RLS predicate that names a principal is false. Reads would work (the
 *      report tables are world-readable) and writes would silently do nothing or
 *      be refused for the wrong reason. So the session is carried here the same way
 *      middleware.ts carries it.
 *
 * WHAT CANNOT WORK YET, in one place so it is not discovered during a demo:
 * `public.users` has no rows — nothing in the repo creates one, which is the fixes
 * branch's F11. Until it does, the role check above refuses every caller, and
 * `canWork` comes back false with the reason. The console shows that instead of
 * offering a button that would fail, and it never reports success it did not have.
 */

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import type { Report, ReportUpdate, ReportUpdateType } from "@/lib/types";

const BUCKET = "report-images";

/** Officer uploads live under their own prefix; see 0106 §3. */
const EVIDENCE_PREFIX = "officer-evidence";

/**
 * A compressed photo arrives as a data URL, and the compressed output is capped at
 * a few hundred kilobytes by the client. This is the server's own ceiling: an
 * action that accepts an arbitrary base64 blob is a memory-exhaustion primitive.
 */
const MAX_EVIDENCE_BYTES = 1_500_000;

/** The whole point of the module, expressed as an error the officer can read. */
const NEEDS_PHOTO =
    "A case is not closed on your word alone. Attach the photo of the finished work.";

async function sessionClient() {
    const cookieStore = await cookies();

    return createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                get(name: string) {
                    return cookieStore.get(name)?.value;
                },
                set(name: string, value: string, options: CookieOptions) {
                    try {
                        cookieStore.set({ name, value, ...options });
                    } catch {
                        // Called from a Server Component render, where cookies are
                        // read-only. The session still works for this request.
                    }
                },
                remove(name: string, options: CookieOptions) {
                    try {
                        cookieStore.set({ name, value: "", ...options });
                    } catch {
                        // As above.
                    }
                },
            },
        },
    );
}

export type OfficerCaseView = {
    report: Report | null;
    updates: ReportUpdate[];
    /** True when the timeline could not be read at all. */
    degraded: boolean;
    reason?: string;
    /** Whether this session may post to the case, and why not if it cannot. */
    canWork: boolean;
    workBlockedBecause?: string;
};

const EMPTY_VIEW: OfficerCaseView = {
    report: null,
    updates: [],
    degraded: true,
    canWork: false,
};

/**
 * One case, with every update including the internal notes.
 *
 * An officer is the audience notes are written FOR, so they are read here and
 * marked as internal in the UI. The citizen projection of the same rows — without
 * notes — is `report_status_public` in 0100. Same data, different scope; never one
 * page standing in for the other.
 */
export async function getOfficerCase(reportId: string): Promise<OfficerCaseView> {
    if (!isUuid(reportId)) {
        return { ...EMPTY_VIEW, reason: "That is not a case id." };
    }

    let supabase: Awaited<ReturnType<typeof sessionClient>>;
    try {
        supabase = await sessionClient();
    } catch (error) {
        return { ...EMPTY_VIEW, reason: describe(error) };
    }

    const { data: report, error: reportError } = await supabase
        .from("reports")
        .select("*")
        .eq("id", reportId)
        .maybeSingle();

    if (reportError) {
        return { ...EMPTY_VIEW, reason: reportError.message };
    }

    if (!report) {
        return { ...EMPTY_VIEW, degraded: false, reason: "No case with that id." };
    }

    // The timeline goes through the definer function, so whether internal notes
    // reach this page is decided by a role in the database rather than by a
    // client-side filter that any caller can skip.
    const { data: timeline, error: timelineError } = await supabase.rpc(
        "officer_case_timeline",
        { p_report_id: reportId },
    );

    if (timelineError) {
        console.error("[officer-case] timeline read failed:", timelineError.message);
    }

    const updates = ((timeline ?? []) as OfficerTimelineRow[]).map(toReportUpdate);

    /**
     * Whether this session may post to the case, decided by the SAME read that
     * decided whether it may see the notes. Three outcomes:
     *
     *   the function answered  → an officer role in `public.users` said yes, and
     *                            the console is live;
     *   the function is missing → 0106 has not been applied here, so nothing can be
     *                            authorised and nothing is offered;
     *   the function refused    → no session, no users row, or not an officer.
     *
     * A half-installed schema therefore produces an honest locked console rather
     * than a form that appears to work and saves nothing.
     */
    const canWork = !timelineError;
    const workBlockedBecause = timelineError
        ? isMissingFunction(timelineError)
            ? "The officer write functions are not installed on this project yet — apply supabase/migrations/0106_officer_case_actions.sql."
            : `Officer writes are refused for this session: ${timelineError.message}`
        : undefined;

    return {
        report: report as Report,
        updates,
        degraded: Boolean(timelineError) && !isMissingFunction(timelineError),
        reason: timelineError?.message,
        canWork,
        workBlockedBecause,
    };
}

type OfficerTimelineRow = {
    id: string;
    officer_id: string | null;
    officer_name: string | null;
    type: string;
    description: string | null;
    image_url: string | null;
    created_at: string;
};

function toReportUpdate(row: OfficerTimelineRow): ReportUpdate {
    return {
        id: row.id,
        report_id: "",
        officer_id: row.officer_id ?? "",
        officer_name: row.officer_name ?? "Officer",
        type: (row.type ?? "progress") as ReportUpdateType,
        description: row.description ?? "",
        image_url: row.image_url ?? undefined,
        created_at: row.created_at,
    };
}

export type PostUpdateInput = {
    reportId: string;
    type: ReportUpdateType;
    description: string;
    /** Compressed photo as a data URL, from the console. */
    photoDataUrl?: string;
};

export type PostUpdateResult =
    | { ok: true; updateId: string }
    | { ok: false; error: string };

/**
 * Post progress, an internal note, or the resolution that closes a case.
 *
 * The photo is stored BEFORE the row is written, and the write is refused if the
 * store failed — a case must never reach RESOLVED with a missing proof, which is
 * the exact bug this whole exercise is fixing.
 */
export async function postOfficerUpdate(input: PostUpdateInput): Promise<PostUpdateResult> {
    if (!isUuid(input.reportId)) return { ok: false, error: "That is not a case id." };
    if (!["progress", "resolution", "note"].includes(input.type)) {
        return { ok: false, error: "Unrecognised update type." };
    }

    const description = (input.description ?? "").trim().slice(0, 4000);
    const isResolution = input.type === "resolution";

    if (isResolution && !input.photoDataUrl) {
        return { ok: false, error: NEEDS_PHOTO };
    }
    if (!isResolution && !description && !input.photoDataUrl) {
        return { ok: false, error: "Write something first, or attach a photo." };
    }

    let supabase: Awaited<ReturnType<typeof sessionClient>>;
    try {
        supabase = await sessionClient();
    } catch (error) {
        return { ok: false, error: `Not signed in. ${describe(error)}` };
    }

    let imageUrl: string | null = null;

    if (input.photoDataUrl) {
        const stored = await storeEvidence(supabase, input.reportId, input.photoDataUrl);
        if (!stored.ok) return { ok: false, error: stored.error };
        imageUrl = stored.url;
    }

    const { data, error } = await supabase.rpc("officer_post_update", {
        p_report_id: input.reportId,
        p_type: input.type,
        p_description: description,
        p_image_url: imageUrl,
    });

    if (error) {
        console.error("[officer-case] write failed:", error.message);
        return { ok: false, error: explainWriteFailure(error.message) };
    }

    revalidatePath(`/officer/reports/${input.reportId}`);
    revalidatePath("/officer/queue");
    revalidatePath("/");

    return { ok: true, updateId: String(data) };
}

/**
 * data URL → object in the bucket → public URL.
 *
 * Returns an error rather than null so the caller cannot mistake "no photo" for
 * "photo stored": the resolution path treats a failure here as a refused close.
 */
async function storeEvidence(
    supabase: Awaited<ReturnType<typeof sessionClient>>,
    reportId: string,
    dataUrl: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    const decoded = decodeDataUrl(dataUrl);

    if (!decoded) {
        return { ok: false, error: "That photo could not be read. Try taking it again." };
    }
    if (decoded.bytes.length > MAX_EVIDENCE_BYTES) {
        return { ok: false, error: "That photo is too large to attach here." };
    }

    const path = `${EVIDENCE_PREFIX}/${reportId}/${crypto.randomUUID()}.${decoded.extension}`;

    const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(path, decoded.bytes, { contentType: decoded.mimeType, upsert: false });

    if (uploadError) {
        console.error("[officer-case] evidence upload failed:", uploadError.message);
        return {
            ok: false,
            error: "The photo could not be stored, so nothing was posted. Try again.",
        };
    }

    const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(path);

    if (!urlData?.publicUrl) {
        // Stored but not addressable: the row would carry a proof nobody can open.
        return { ok: false, error: "The photo was stored but cannot be displayed yet." };
    }

    return { ok: true, url: urlData.publicUrl };
}

const MIME_EXTENSION: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
};

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; mimeType: string; extension: string } | null {
    const match = /^data:(image\/[a-z+.-]+);base64,(.*)$/i.exec(dataUrl);
    if (!match) return null;

    const mimeType = match[1].toLowerCase();
    const extension = MIME_EXTENSION[mimeType];
    if (!extension) return null;

    try {
        return { bytes: new Uint8Array(Buffer.from(match[2], "base64")), mimeType, extension };
    } catch {
        return null;
    }
}

/** SQL exception text → a sentence an officer can act on. */
function explainWriteFailure(message: string): string {
    if (message.includes("resolution_needs_photo")) return NEEDS_PHOTO;
    if (message.includes("not_officer")) {
        return "This session is not recognised as an officer account, so nothing was posted. The campus directory has no officer rows yet.";
    }
    if (message.includes("no_such_report")) return "That case no longer exists.";
    if (message.includes("empty_update")) return "Write something first, or attach a photo.";
    if (message.includes("bad_type")) return "Unrecognised update type.";
    return "The update could not be saved. Nothing has changed — try again.";
}

function isMissingFunction(error: { message?: string; code?: string } | null): boolean {
    if (!error) return false;
    return error.code === "PGRST202" || /does not exist/i.test(error.message ?? "");
}

/** Postgres `uuid`, in the canonical 8-4-4-4-12 text form only. */
function isUuid(value: unknown): value is string {
    return typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
