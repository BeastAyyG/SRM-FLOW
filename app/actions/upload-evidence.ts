"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { requireOfficer } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";

const BUCKET = "report-images";
const MAX_BYTES = 8 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Uploads an officer's proof photo and returns its public URL.
 *
 * Deliberately not modelled on submit-report.ts:56-85, which catches an upload error and
 * continues with imageUrl = "". A complaint is only closed once its resolution photo exists,
 * so a failed upload has to stop the flow rather than close the ticket with no evidence.
 *
 * reportId is validated before it is interpolated into a storage path, and the extension is
 * reduced to alphanumerics, so neither can be used to write outside resolutions/.
 */
export async function uploadEvidenceFile(reportId: string, file: File): Promise<ActionResult<string>> {
    if (!UUID_PATTERN.test(reportId)) {
        return fail("validation", "That report does not exist.");
    }
    if (!file || file.size === 0) {
        return fail("validation", "A photo is required to close this report.");
    }
    if (!file.type.startsWith("image/")) {
        return fail("validation", "Only image files can be uploaded.");
    }
    if (file.size > MAX_BYTES) {
        return fail("validation", "That image is larger than 8 MB.");
    }

    const principal = await requireOfficer();
    if (!principal.ok) return fail(principal.code, principal.error);

    const rawExt = file.name.split(".").pop() ?? "jpg";
    const ext = rawExt.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const path = `resolutions/${reportId}-${Date.now()}.${ext}`;

    const supabase = await createServerSupabase();
    const { error } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { cacheControl: "3600", upsert: false });

    if (error) {
        console.error("Evidence upload failed:", error);
        return fail("db", error.message);
    }

    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return ok(data.publicUrl);
}
