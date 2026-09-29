"use client";

import { useEffect, useState, useTransition } from "react";
import { Eye, RotateCcw } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { previewRoute as previewRouteAction } from "@/app/actions/routing";
import { CAMPUS_CATEGORIES, CAMPUS_LOCATIONS } from "@/lib/campus";
import type { RoutePreview, RoutingRule } from "@/lib/routing";
import ReasonBadge from "./reason-badge";

/**
 * The route preview — the consequence, shown before the commit.
 *
 * WHY THIS EXISTS AT ALL. Saving a rule silently moves real complaints to a real
 * person, and the person who loses the work is not in the room when the admin
 * decides. `0111`'s resolver is the only authority, so the honest version of a
 * preview is not a re-derivation in markup but a call into the same pure function
 * the resolver mirrors, over the map as it currently is. That is what
 * `previewRoute` here does: it reads the saved rules server-side and runs
 * `lib/routing/tiers.ts` over them. The preview and the trigger therefore cannot
 * disagree, and `tests/routing` is what keeps that promise rather than the copy.
 *
 * It is a SIMULATOR, not a save. Nothing here writes, which is why there is no
 * confirmation dialog either: a confirmation is for the destructive, and asking
 * somebody to confirm a read trains them to click through the one that matters.
 *
 * `draft` is the rule currently open in the form, merged over the saved map. So an
 * admin can ask "what if the Hostel Girls' mess went to Renu" without saving it,
 * and the panel answers with the map they would have.
 */

const ANY_VENUE = "";

export function RoutePreviewPanel({
    rules,
    draft = null,
}: {
    rules: readonly RoutingRule[];
    draft?: RoutingRule | null;
}) {
    const [category, setCategory] = useState<string>(CAMPUS_CATEGORIES[0]);
    const [venue, setVenue] = useState<string>(ANY_VENUE);
    const [preview, setPreview] = useState<RoutePreview | null>(null);
    const [refused, setRefused] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();

    // Re-runs whenever the question changes, including while a draft form is open,
    // so the answer on screen is the answer to the question actually being asked.
    useEffect(() => {
        let cancelled = false;
        startTransition(async () => {
            const result = await previewRouteAction(
                { category, venue: venue === ANY_VENUE ? null : venue },
                draft
            );
            if (cancelled) return;
            if (result.ok) {
                setPreview(result.data);
                setRefused(null);
            } else {
                setRefused(result.error);
            }
        });
        return () => {
            cancelled = true;
        };
        // `pending` is deliberately not a dependency: a transition re-running its
        // own effect would loop. draft/rules/category/venue are the whole input.
    }, [category, venue, draft, rules.length]);

    const winner = preview?.officerName ?? preview?.officerId ?? null;

    return (
        <GlassCard hover={false} className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                    <Eye className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />
                    Route preview
                </h2>
                <p className="text-xs text-[var(--text-subtle)]">
                    Nothing is saved by asking this.
                </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <div>
                    <label
                        htmlFor="preview-category"
                        className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                    >
                        Category
                    </label>
                    <select
                        id="preview-category"
                        value={category}
                        onChange={(event) => setCategory(event.target.value)}
                        className="input"
                    >
                        {CAMPUS_CATEGORIES.map((option) => (
                            <option key={option} value={option}>
                                {option}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label
                        htmlFor="preview-venue"
                        className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                    >
                        Venue
                    </label>
                    <select
                        id="preview-venue"
                        value={venue}
                        onChange={(event) => setVenue(event.target.value)}
                        className="input"
                    >
                        <option value={ANY_VENUE}>No venue given</option>
                        {CAMPUS_LOCATIONS.map((option) => (
                            <option key={option} value={option}>
                                {option}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {refused ? (
                <p role="alert" className="text-xs text-[var(--error)]">
                    {refused}
                </p>
            ) : null}

            {preview ? (
                <div
                    aria-live="polite"
                    className={`space-y-3 rounded-[var(--radius-md)] border p-3 transition-[background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] motion-reduce:transition-none ${
                        preview.reason === "unrouted"
                            ? "border-[var(--brand)] bg-[var(--error-bg)]"
                            : "border-[var(--glass-border)] bg-[var(--bg-surface)]"
                    }`}
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                            Goes to
                        </span>
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {winner ?? "nobody — it is parked"}
                        </span>
                        <ReasonBadge reason={preview.reason} />
                        {pending ? (
                            <span className="font-mono text-[10px] text-[var(--text-subtle)]">
                                checking…
                            </span>
                        ) : null}
                    </div>

                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        {preview.tier === "venue-rule"
                            ? `The rule for ${preview.target.category} at ${preview.target.venue} owns this.`
                            : preview.tier === "category-rule"
                              ? `No venue rule covers ${preview.target.venue ?? "an unspecified place"} in ${preview.target.category}, so the category fallback answered.`
                              : `Nothing in the map covers ${preview.target.category}${preview.target.venue ? ` at ${preview.target.venue}` : ""}.`}
                        {preview.matchedRuleId ? " The rule that answered is named below." : ""}
                    </p>

                    {preview.considered.length > 0 ? (
                        <ul className="space-y-1 text-xs">
                            {preview.considered.map((rule) => (
                                <li
                                    key={rule.ruleId}
                                    className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]"
                                >
                                    <span
                                        className={
                                            rule.ruleId === preview.matchedRuleId
                                                ? "font-semibold text-[var(--text-primary)]"
                                                : undefined
                                        }
                                    >
                                        {rule.venue ?? "any venue"}
                                    </span>
                                    <span>→</span>
                                    <span>{rule.officerName ?? rule.officerId}</span>
                                    {!rule.active ? (
                                        <span className="badge badge-warning">disabled</span>
                                    ) : !rule.eligible ? (
                                        <span className="badge badge-critical">not an officer</span>
                                    ) : rule.ruleId === preview.matchedRuleId ? (
                                        <span className="font-mono text-[10px] text-[var(--cta-light)]">
                                            wins
                                        </span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-[var(--text-subtle)]">
                            No rule of any kind exists for this category.
                        </p>
                    )}

                    {preview.warnings.length > 0 ? (
                        <ul className="space-y-1 border-t border-[var(--glass-border)] pt-2">
                            {preview.warnings.map((warning) => (
                                <li
                                    key={warning}
                                    className="text-xs leading-relaxed text-[var(--warning)]"
                                >
                                    {warning}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </div>
            ) : (
                !refused && (
                    <p className="text-xs text-[var(--text-subtle)]">
                        Reading the map…
                    </p>
                )
            )}

            <button
                type="button"
                onClick={() => {
                    setCategory(CAMPUS_CATEGORIES[0]);
                    setVenue(ANY_VENUE);
                }}
                className="btn-secondary inline-flex items-center gap-1.5 text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] motion-reduce:active:scale-100"
            >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset the question
            </button>
        </GlassCard>
    );
}

export default RoutePreviewPanel;
