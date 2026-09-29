"use client";

import { useCallback, useState } from "react";
import { AlertOctagon } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { getUnroutedReports, listRules } from "@/app/actions/routing";
import type { OfficerOption, RoutingRule, UnroutedReport } from "@/lib/routing";
import UnroutedPile from "./unrouted-pile";
import RuleTable from "./rule-table";
import RoutePreviewPanel from "./route-preview";

/**
 * The admin's routing console: one screen, ordered by consequence.
 *
 * The order is the argument. Unrouted first, because a complaint nobody owns is
 * the only failure in this system that produces no signal at all — it is not
 * delayed, it is not refused, it simply never appears in an officer's queue. Then
 * the map, which is the thing you edit to fix it. Then the preview, which is the
 * thing you check before you edit. A surface that put the rule table on top would
 * be optimising for the admin's comfort over the campus's, and the whole brief for
 * this module is that a routing change moves real work between real people.
 *
 * ## Why this component holds the data
 *
 * The three panels are one question asked three ways — who owns what — and writing
 * a rule changes the answer to all three at once. So the reads live here and the
 * children are given data and a `refresh`. A write that only updated the table
 * would leave the unrouted count stale directly above the button that caused it,
 * which is how an admin learns not to trust the pile.
 *
 * ## Wayfinding
 *
 * The page around this supplies the title and the exit; inside, each panel names
 * itself and says what it does not do. "Nothing is saved by asking this" is on the
 * preview because an admin who thinks the preview is a dry-run of a save they
 * already pressed will be wrong in a consequential direction.
 */

export function RoutingConsole({
    rules: initialRules,
    officers,
    unrouted: initialUnrouted,
    loadError,
}: {
    rules: readonly RoutingRule[];
    officers: readonly OfficerOption[];
    unrouted: readonly UnroutedReport[];
    loadError?: string;
}) {
    const [rules, setRules] = useState<RoutingRule[]>([...initialRules]);
    const [unrouted, setUnrouted] = useState<UnroutedReport[]>([...initialUnrouted]);
    const [draft, setDraft] = useState<RoutingRule | null>(null);
    const [refreshFailed, setRefreshFailed] = useState<string | null>(null);

    /**
     * Re-read the map and the pile after a write.
     *
     * A failure here is surfaced rather than swallowed: the admin has just changed
     * something and is about to decide whether their change worked, so showing the
     * pre-write data silently would be actively misleading. What is on screen stays
     * visible, with the reason it can no longer be trusted.
     */
    const refresh = useCallback(async () => {
        const [rulesResult, unroutedResult] = await Promise.all([
            listRules(),
            getUnroutedReports(),
        ]);

        if (rulesResult.ok) setRules(rulesResult.data);
        if (unroutedResult.ok) setUnrouted(unroutedResult.data);

        const failure = [rulesResult, unroutedResult].find((result) => !result.ok);
        setRefreshFailed(
            failure && !failure.ok
                ? `The change was written, but the console could not re-read it: ${failure.error}`
                : null
        );
    }, []);

    return (
        <div className="space-y-5">
            {refreshFailed ? (
                <GlassCard hover={false} className="border-[var(--warning)] bg-[var(--warning-bg)]">
                    <div className="flex items-start gap-3">
                        <AlertOctagon
                            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                            aria-hidden="true"
                        />
                        <p role="alert" className="text-xs leading-relaxed text-[var(--text-muted)]">
                            {refreshFailed}
                        </p>
                    </div>
                </GlassCard>
            ) : null}

            <UnroutedPile
                reports={unrouted}
                officers={officers}
                loadError={loadError}
                onReassigned={(reportId) => {
                    // The report leaves the pile the moment it is assigned, before the
                    // re-read confirms it: the re-read may fail, and a case that has been
                    // handed to a named officer must not still be counted as unowned.
                    setUnrouted((current) => current.filter((report) => report.report_id !== reportId));
                    void refresh();
                }}
            />

            <RuleTable
                rules={rules}
                officers={officers}
                onDraftChange={setDraft}
                onChanged={() => void refresh()}
            />

            <RoutePreviewPanel rules={rules} draft={draft} />
        </div>
    );
}

export default RoutingConsole;
