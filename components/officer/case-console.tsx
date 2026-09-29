"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
    Camera,
    Circle,
    Loader2,
    Send,
    ShieldCheck,
    TriangleAlert,
    X,
} from "lucide-react";
import { compressImage } from "@/lib/image-utils";
import { claimCaseAction, postUpdateAction, resolveCaseAction } from "@/app/actions/demo";
import type { DemoResult } from "@/lib/demo/store";
import { postOfficerUpdate, type PostUpdateResult } from "@/app/actions/officer-case";
import type { ReportUpdateType } from "@/lib/types";

/**
 * The officer's console: everything that can be said about a case, and the one
 * thing that can end it.
 *
 * ONE CONSOLE, TWO BACKENDS, switched by `mode` at the call site rather than by
 * two components. The rule it enforces is the product, so it must be the same
 * component in a demo and in production — otherwise a demo proves nothing about
 * the real screen:
 *
 *   A CASE IS NOT CLOSED ON AN OFFICER'S WORD ALONE. `Resolution` is the only step
 *   that changes a case's state, it is blocked until a photo of the finished work
 *   is attached, and in live mode the same rule is enforced again inside Postgres
 *   (officer_post_update in supabase/migrations/0106_officer_case_actions.sql),
 *   because a rule that only exists in a React form is a rule that lasts until
 *   someone posts a cURL request.
 *
 * `mode = "live"` also drops the Claim step. Taking a case and being assigned one
 * are routing's decision — which officer is responsible for this category or
 * venue — and routing is being built separately. A claim button here would be
 * inventing an assignment rule.
 *
 * FEEDBACK IS ON POINTER-DOWN. Every control commits visually the moment it is
 * pressed (`active:scale-[0.98]`, a 200 ms transform/opacity transition) rather
 * than waiting for the response. Nothing animates a layout property, and a long
 * fixed-duration animation on a button a person can touch is a button that feels
 * broken when they touch it twice.
 */

type Step = ReportUpdateType | "claim";

type StepDef = { value: Step; label: string; hint: string };

const DEMO_STEPS: readonly StepDef[] = [
    { value: "claim", label: "Claim case", hint: "Takes the case and moves it to In progress." },
    { value: "progress", label: "Progress update", hint: "Visible to the citizen." },
    { value: "resolution", label: "Resolution", hint: "Closes the case. Photo required." },
    { value: "note", label: "Internal note", hint: "Hidden from the citizen." },
];

const LIVE_STEPS: readonly StepDef[] = [
    { value: "progress", label: "Progress update", hint: "Visible to the citizen on their status page." },
    { value: "resolution", label: "Resolution", hint: "Closes the case. A photo of the finished work is required." },
    { value: "note", label: "Internal note", hint: "Never shown to the citizen." },
];

/** Photos travel as a data URL inside the action body, so they stay small. */
const PHOTO_BUDGET_KB = 220;

function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read that image."));
        reader.readAsDataURL(file);
    });
}

export default function CaseConsole({
    reportId,
    closed,
    mode,
    canWork = true,
    blockedBecause,
}: {
    reportId: string;
    closed: boolean;
    mode: "demo" | "live";
    /** Live only: false when the session is not an officer the database recognises. */
    canWork?: boolean;
    blockedBecause?: string;
}) {
    const router = useRouter();
    const steps = mode === "demo" ? DEMO_STEPS : LIVE_STEPS;

    const [step, setStep] = useState<Step>(mode === "demo" ? "claim" : "progress");
    const [description, setDescription] = useState("");
    const [photo, setPhoto] = useState<string | null>(null);
    const [photoError, setPhotoError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();

    const isClaim = step === "claim";
    const needsPhoto = step === "resolution";
    const trimmed = description.trim();

    /**
     * Inline validation, while the person is still typing — not a rejection after
     * they pressed the button. What is missing is named, in the same words the
     * rule uses.
     */
    const missing: string | null = !needsPhoto && !isClaim && trimmed.length === 0
        ? "Say what was done, or attach a photo."
        : needsPhoto && !photo
          ? "Attach the photo of the finished work."
          : null;

    async function pickFile(file: File | undefined) {
        setPhotoError(null);
        if (!file) return;
        try {
            const compressed = await compressImage(file, PHOTO_BUDGET_KB);
            setPhoto(await readAsDataUrl(compressed));
        } catch {
            setPhotoError("That image could not be processed. Try another one.");
        }
    }

    function settle(result: DemoResult | PostUpdateResult, successMessage: string) {
        if (!result.ok) {
            setError("error" in result ? result.error : "Nothing was saved.");
            return;
        }
        setError(null);
        setDescription("");
        setPhoto(null);
        setDone(successMessage);
        router.refresh();
    }

    function submit() {
        setError(null);
        setDone(null);

        startTransition(async () => {
            // Narrowed on the step value itself rather than on `isClaim`, so what
            // is left after this block is provably a ReportUpdateType.
            if (step === "claim") {
                if (mode !== "demo") {
                    setError("Claiming a case is not available here.");
                    return;
                }
                const result = await claimCaseAction(reportId);
                if (result.ok) setStep("progress");
                settle(result, "Case claimed. It now shows as In progress.");
                return;
            }

            const successMessage = needsPhoto
                ? "Closed with proof. The citizen sees the photo on their status page."
                : step === "note"
                  ? "Internal note saved. It is not shown to the citizen."
                  : "Progress posted to the public timeline.";

            if (mode === "demo") {
                const result = needsPhoto
                    ? await resolveCaseAction(reportId, description, photo ?? undefined)
                    : await postUpdateAction(reportId, step, description, photo ?? undefined);
                settle(result, successMessage);
                return;
            }

            const result = await postOfficerUpdate({
                reportId,
                type: step,
                description,
                photoDataUrl: photo ?? undefined,
            });
            settle(result, successMessage);
        });
    }

    /* ------------------------------------------------------------- end states */

    if (closed) {
        return (
            <div className="flex items-start gap-3 rounded-[var(--radius-lg)] border border-[var(--success)]/40 bg-[var(--success-bg)] p-5">
                <ShieldCheck
                    className="mt-0.5 h-5 w-5 shrink-0 text-[var(--cta)]"
                    aria-hidden="true"
                />
                <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                        This case is closed.
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                        A closed case is read-only, and the photograph that closed it is part of the
                        record.{" "}
                        {mode === "demo"
                            ? "Use Reset demo data in the demo panel to open it again."
                            : "Reopening a case is a decision for whoever owns the queue, not a button here."}
                    </p>
                </div>
            </div>
        );
    }

    if (mode === "live" && !canWork) {
        /**
         * Not "an error", and not a form that looks usable. The reader is told what
         * is missing and that nothing they type will be saved, which is the only
         * honest thing to say when the authority to write has not been established.
         */
        return (
            <div className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--glass-border)] bg-[var(--bg-surface)] p-5">
                <div className="flex items-start gap-3">
                    <TriangleAlert
                        className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning)]"
                        aria-hidden="true"
                    />
                    <div>
                        <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                            Work console locked
                        </h3>
                        <p className="mt-2 text-sm text-[var(--text-primary)]">
                            This session cannot post to the case.
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                            {blockedBecause ??
                                "The database has no officer accounts to authorise against yet, so nothing here can be saved."}
                        </p>
                    </div>
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                    The case itself, its photograph and its timeline are still readable above — a
                    locked console hides nothing from you, it just cannot write.
                </p>
            </div>
        );
    }

    /* ----------------------------------------------------------------- form */

    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}
            className="glass-card-static space-y-4 lg:sticky lg:top-20"
        >
            <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                Work console
                {mode === "demo" ? (
                    <span className="ml-2 font-mono text-[10px] normal-case tracking-normal text-[var(--warning)]">
                        demo store
                    </span>
                ) : null}
            </h3>

            <div className="space-y-1.5">
                {steps.map((entry, index) => {
                    const active = step === entry.value;
                    return (
                        <button
                            key={entry.value}
                            type="button"
                            onClick={() => {
                                setStep(entry.value);
                                setError(null);
                                setDone(null);
                            }}
                            aria-pressed={active}
                            className={`w-full rounded-[var(--radius-md)] border px-3 py-2.5 text-left transition-[transform,border-color,background-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] ${
                                active
                                    ? stepTone(entry.value)
                                    : "border-[var(--glass-border)] bg-[var(--bg-surface)] hover:border-[var(--glass-border-hover)]"
                            }`}
                        >
                            <span className="flex items-center gap-2">
                                {active ? (
                                    <Circle
                                        className="h-3 w-3 fill-current text-[var(--brand-light)]"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <span className="w-3 text-center font-mono text-[10px] text-[var(--text-subtle)]">
                                        {index + 1}
                                    </span>
                                )}
                                <span
                                    className={`text-[11px] font-bold uppercase tracking-[0.08em] ${
                                        active
                                            ? "text-[var(--text-primary)]"
                                            : "text-[var(--text-muted)]"
                                    }`}
                                >
                                    {entry.label}
                                </span>
                            </span>
                            {active ? (
                                <span className="mt-1 block pl-5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                                    {entry.hint}
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </div>

            {isClaim ? (
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    Claiming takes the case and moves it to In progress. It closes nothing.
                </p>
            ) : (
                <>
                    <label className="block space-y-1">
                        <span className="text-xs text-[var(--text-secondary)]">
                            {needsPhoto
                                ? "What was fixed? The citizen sees this with the photo."
                                : step === "note"
                                  ? "Internal only — the citizen never sees this."
                                  : "Describe the action taken."}
                        </span>
                        <textarea
                            value={description}
                            onChange={(event) => setDescription(event.target.value)}
                            rows={4}
                            maxLength={4000}
                            disabled={pending}
                            placeholder={
                                needsPhoto
                                    ? "Street drained, grate cleared, photo taken at the same spot."
                                    : step === "note"
                                      ? "Vendor quote needed before this can be closed."
                                      : "Attended the site, isolated the valve, maintenance dispatched."
                            }
                            className="input w-full resize-none"
                        />
                    </label>

                    <div className="flex items-center justify-between gap-3">
                        <label
                            data-testid="photo-picker"
                            className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-muted)] transition-colors duration-200 hover:text-[var(--text-primary)]"
                        >
                            <span className="grid h-9 w-9 place-items-center rounded-[var(--radius-md)] bg-[var(--bg-elevated)]">
                                <Camera className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <span className="text-xs font-medium">
                                {photo
                                    ? "Photo attached"
                                    : needsPhoto
                                      ? "Add proof photo (required)"
                                      : "Add photo (optional)"}
                            </span>
                            <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                disabled={pending}
                                onChange={(event) => pickFile(event.target.files?.[0])}
                            />
                        </label>

                        {photo ? (
                            <button
                                type="button"
                                onClick={() => setPhoto(null)}
                                aria-label="Remove the attached photo"
                                className="grid h-9 w-9 place-items-center rounded-[var(--radius-md)] text-[var(--text-subtle)] transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:bg-[var(--bg-hover)] hover:text-[var(--error)] active:scale-[0.98]"
                            >
                                <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                        ) : null}
                    </div>

                    {photoError ? (
                        <p role="alert" className="text-xs text-[var(--error)]">
                            {photoError}
                        </p>
                    ) : null}

                    {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={photo}
                            alt="Attached proof of work"
                            className="h-32 w-full rounded-[var(--radius-md)] border border-[var(--glass-border)] object-cover"
                        />
                    ) : null}

                    {needsPhoto ? (
                        <div
                            className={`flex items-start gap-2 rounded-[var(--radius-md)] border p-3 transition-colors duration-200 ${
                                photo
                                    ? "border-[var(--success)]/40 bg-[var(--success-bg)]"
                                    : "border-[var(--warning)]/40 bg-[var(--warning-bg)]"
                            }`}
                        >
                            {photo ? (
                                <ShieldCheck
                                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cta)]"
                                    aria-hidden="true"
                                />
                            ) : (
                                <TriangleAlert
                                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                                    aria-hidden="true"
                                />
                            )}
                            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                                {photo
                                    ? "Photo attached. Closing will publish it as the proof of work the citizen sees."
                                    : "Closing requires a photo. A case is never closed on an officer’s word alone — the photograph is the evidence, and it is the only thing that moves this case to Resolved."}
                            </p>
                        </div>
                    ) : null}
                </>
            )}

            {/* Four kinds of feedback: this is the warning, kept separate from the
                error below so a person can tell "not yet" from "that failed". */}
            {missing && !error ? (
                <p className="text-[11px] leading-relaxed text-[var(--warning)]">{missing}</p>
            ) : null}

            {error ? (
                <p role="alert" className="rounded-[var(--radius-md)] border border-[var(--error)]/40 bg-[var(--error-bg)] p-3 text-xs leading-relaxed text-[var(--brand-lighter)]">
                    {error}
                </p>
            ) : null}

            {done ? (
                <p
                    role="status"
                    className="rounded-[var(--radius-md)] border border-[var(--success)]/40 bg-[var(--success-bg)] p-3 text-xs leading-relaxed text-[var(--cta-light)]"
                >
                    {done}
                </p>
            ) : null}

            <button
                type="submit"
                disabled={pending || missing !== null}
                className={`w-full transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-50 ${
                    needsPhoto ? "btn-cta" : "btn-primary"
                } w-full`}
            >
                {pending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                )}
                {pending
                    ? "Working…"
                    : needsPhoto
                      ? "Close case with photo"
                      : isClaim
                        ? "Claim this case"
                        : step === "note"
                          ? "Save internal note"
                          : "Post progress update"}
            </button>

            <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                {mode === "demo"
                    ? "Writes go to the in-memory demo store. Nothing here touches a database, and a restart resets it."
                    : "Nothing is saved until the database accepts it. If the photo cannot be stored, the case does not close."}
            </p>
        </form>
    );
}

function stepTone(value: Step): string {
    if (value === "resolution") {
        return "border-[var(--cta)]/50 bg-[var(--success-bg)]";
    }
    if (value === "claim") {
        return "border-[var(--brand)]/60 bg-[var(--error-bg)]";
    }
    if (value === "note") {
        return "border-[var(--glass-border-hover)] bg-[var(--bg-elevated)]";
    }
    return "border-[var(--info)]/50 bg-[var(--info-bg)]";
}
