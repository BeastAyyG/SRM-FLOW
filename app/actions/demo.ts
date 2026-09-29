"use server";

import { revalidatePath } from "next/cache";
import {
    claimCase,
    postCaseUpdate,
    resetDemo,
    resolveCase,
    type DemoResult,
} from "@/lib/demo/store";
import type { ReportUpdateType } from "@/lib/types";

/**
 * Demo-mode actions. They are the only thing the officer buttons call when
 * DEMO_MODE is on, and they mirror what the Supabase-backed actions would do —
 * including the rule that a resolution needs a photo.
 */

function refreshAll(reportId?: string) {
    revalidatePath("/");
    revalidatePath("/officer/queue");
    if (reportId) revalidatePath(`/officer/reports/${reportId}`);
    revalidatePath("/track");
}

export async function claimCaseAction(reportId: string): Promise<DemoResult> {
    const result = claimCase(reportId);
    if (result.ok) refreshAll(reportId);
    return result;
}

export async function postUpdateAction(
    reportId: string,
    type: ReportUpdateType,
    description: string,
    imageUrl?: string
): Promise<DemoResult> {
    const result = postCaseUpdate(reportId, type, description, imageUrl);
    if (result.ok) refreshAll(reportId);
    return result;
}

export async function resolveCaseAction(
    reportId: string,
    description: string,
    photoDataUrl?: string
): Promise<DemoResult> {
    const result = resolveCase(reportId, description, photoDataUrl);
    if (result.ok) refreshAll(reportId);
    return result;
}

export async function resetDemoAction(): Promise<DemoResult> {
    resetDemo();
    refreshAll();
    return { ok: true };
}
