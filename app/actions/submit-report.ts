"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { hashImageFile } from "@/lib/image-hash";

const BUCKET = "report-images";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIN_SEVERITY = 1;
const MAX_SEVERITY = 10;
const MAX_DESCRIPTION_CHARS = 2000;

function readNumber(formData: FormData, key: string): number | null {
    const value = Number.parseFloat(formData.get(key) as string);
    return Number.isFinite(value) ? value : null;
}

/**
 * Files a complaint.
 *
 * Two things were wrong here. The `if (!supabase)` branch returned
 * `{ success: true, message: "Report processed (Mock)" }`, and because the client factory
 * returns a client or throws rather than returning null, that branch was unreachable in the
 * only sense that matters: no deployment can take it, yet its presence invited the reader to
 * believe a mock success path exists. It is gone, and so is every other simulated-success
 * return in this file.
 *
 * It also took `user_id` straight from FormData ("needed for Mock Auth demo") and only
 * overwrote it if `auth.getUser()` happened to answer — on the anon, sessionless client that
 * cannot resolve a session, so the client-supplied id won. Authorship is now read from the
 * caller's own session and FormData `user_id` is ignored; migration 0006 backs that up in the
 * database with `with check ( user_id is null or user_id = auth.uid() )`.
 *
 * An upload failure aborts the submission rather than continuing with `imageUrl = ""`. An
 * empty image_url plus an empty image_hash used to be written silently, which lost both the
 * evidence and the duplicate-detection fingerprint.
 */
export async function submitReportAction(formData: FormData): Promise<ActionResult<string>> {
    const category = ((formData.get("category") as string) ?? "").trim();
    const description = ((formData.get("description") as string) ?? "").trim();
    const severity = readNumber(formData, "severity");
    const lat = readNumber(formData, "lat");
    const lng = readNumber(formData, "lng");
    const imageFile = formData.get("image") as File | null;

    if (!category) {
        return fail("validation", "Choose a category.");
    }
    if (severity === null || severity < MIN_SEVERITY || severity > MAX_SEVERITY) {
        return fail("validation", "Severity must be between 1 and 10.");
    }
    if (lat === null || lng === null) {
        return fail("validation", "A location is required. Allow GPS access or set the pin manually.");
    }
    if (description.length > MAX_DESCRIPTION_CHARS) {
        return fail("validation", `Keep the description under ${MAX_DESCRIPTION_CHARS} characters.`);
    }

    if (imageFile && imageFile.size > 0 && !imageFile.type.startsWith("image/")) {
        return fail("validation", "Only image files can be attached.");
    }
    if (imageFile && imageFile.size > MAX_IMAGE_BYTES) {
        return fail("validation", "That image is larger than 8 MB.");
    }

    const supabase = await createServerSupabase();

    // Anonymous reporting is a supported product path, so a missing session is not an error
    // here — but when a session exists its id is the only one that may be filed.
    const user = await getSessionUser();

    let imageUrl = "";
    let imageHash = "";

    if (imageFile && imageFile.size > 0) {
        const rawExt = imageFile.name.split(".").pop() ?? "jpg";
        const ext = rawExt.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
        const path = `reports/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;

        const { error: uploadError } = await supabase.storage
            .from(BUCKET)
            .upload(path, imageFile, { cacheControl: "3600", upsert: false });

        if (uploadError) {
            console.error("Upload error:", uploadError);
            return fail("db", "The photo could not be uploaded. The report was not filed.");
        }

        imageUrl = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        imageHash = await hashImageFile(imageFile);
    }

    const { data, error } = await supabase
        .from("reports")
        .insert({
            user_id: user?.id ?? null,
            category,
            description,
            severity: Math.round(severity),
            lat,
            lng,
            image_url: imageUrl,
            image_hash: imageHash,
            status: "OPEN",
        })
        .select("id")
        .maybeSingle();

    if (error) {
        console.error("Submission Error:", error);
        return fail("db", "Failed to save report");
    }
    if (!data) {
        // RLS rejects a write by returning zero rows rather than an error, so without this
        // the action would report success for a complaint that was never stored.
        return fail("rls_blocked", "Failed to save report");
    }

    revalidatePath("/");

    return ok(data.id as string);
}
