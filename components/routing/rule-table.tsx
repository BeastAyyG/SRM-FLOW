"use client";

import { useMemo, useState, useTransition } from "react";
import { Pencil, Plus, Power } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { disableRule, saveRule } from "@/app/actions/routing";
import { CAMPUS_CATEGORIES, CAMPUS_LOCATIONS } from "@/lib/campus";
import { isEligibleOfficerRole, type OfficerOption, type RoutingRule } from "@/lib/routing";

/**
 * The map, and the only form that writes it.
 *
 * INLINE, not a page of its own: an admin maintaining a routing map is working a
 * list, and a list you have to navigate away from to change is a list you stop
 * maintaining. The form sits under the table and is either editing a slot or
 * filling an empty one.
 *
 * ## Why `category` and `venue` are locked while editing
 *
 * Those two columns are the key, not data about the rule. A rule's job is to answer
 * one question — who owns *this* place for *this* kind of complaint — and "edit"
 * that changes the question rather than the answer. Saving Hostel/Women's Hostel
 * onto the row that was Hostel/Men's Hostel is a delete plus a create with the
 * `routing_change_log` history of the first attached to the second. The UI therefore
 * offers the truth: pick the slot, then choose the person. Changing a slot's owner
 * is an edit; changing its slot is a new rule, and the table shows both afterwards.
 *
 * ## Disable, not delete
 *
 * There is no delete button here, and that is a product decision rather than an
 * omission. Disabling keeps the row, keeps the previous owner visible in every
 * `report_route` row that already fired from it, and is one click to undo. Deleting
 * `0110`-`0113` supports (`admin_delete_routing_rule`) and is deliberately not
 * offered: the reason a case went to a particular officer three months ago has to
 * survive the person who decided it leaving. A confirmation dialog is reserved for
 * genuine deletion, so a surface with no deletion has no dialogs to desensitise
 * anybody with.
 *
 * ## Validation is inline and as-you-go
 *
 * A save that fails with "choose an officer" after the click is a form that wasted
 * the click. The officer control is marked required, the hint appears while the
 * field is wrong rather than when the button is pressed, and the save button says
 * what is missing.
 */

type Draft = {
    category: string;
    venue: string;
    officerId: string;
    backupOfficerId: string;
    note: string;
    active: boolean;
};

const EMPTY: Draft = {
    category: CAMPUS_CATEGORIES[0],
    venue: "",
    officerId: "",
    backupOfficerId: "",
    note: "",
    active: true,
};

/** A venue of `""` means the fallback tier, which is a real choice and not a blank. */
const ANY_VENUE = "";

export function RuleTable({
    rules,
    officers,
    onDraftChange,
    onChanged,
}: {
    rules: readonly RoutingRule[];
    officers: readonly OfficerOption[];
    onDraftChange: (draft: RoutingRule | null) => void;
    onChanged: () => void;
}) {
    const [editingId, setEditingId] = useState<string | null>(null);
    const [draft, setDraft] = useState<Draft>(EMPTY);
    const [refused, setRefused] = useState<string | null>(null);
    const [saved, setSaved] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();

    const grouped = useMemo(() => {
        // By category, venue rules first, then the category's fallback row: the
        // shape of the table is the shape of the resolver, so a missing fallback
        // is visible as a gap rather than as a row somewhere else.
        const byCategory = new Map<string, RoutingRule[]>();
        for (const rule of rules) {
            const list = byCategory.get(rule.category) ?? [];
            list.push(rule);
            byCategory.set(rule.category, list);
        }
        return Array.from(byCategory.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([category, list]) => [
                category,
                [...list].sort((a, b) =>
                    a.venue === null ? 1 : b.venue === null ? -1 : (a.venue ?? "").localeCompare(b.venue ?? "")
                ),
            ] as const);
    }, [rules]);

    const officerMissing = !draft.officerId;

    function pushDraft(next: Draft) {
        setDraft(next);
        onDraftChange(toRule(next, editingId, officers));
    }

    function startNew() {
        setEditingId(null);
        setRefused(null);
        setSaved(null);
        pushDraft(EMPTY);
    }

    function startEdit(rule: RoutingRule) {
        setEditingId(rule.id);
        setRefused(null);
        setSaved(null);
        pushDraft({
            // `CAMPUS_CATEGORIES` is advisory: a saved rule may name a category the
            // list has moved on from, and the form must be able to show it.
            category: rule.category,
            venue: rule.venue ?? ANY_VENUE,
            officerId: rule.officerId,
            backupOfficerId: rule.backupOfficerId ?? "",
            note: rule.note ?? "",
            active: rule.active,
        });
    }

    function save() {
        if (officerMissing) return;
        setRefused(null);
        setSaved(null);
        startTransition(async () => {
            const result = await saveRule({
                category: draft.category,
                venue: draft.venue === ANY_VENUE ? null : draft.venue,
                officerId: draft.officerId,
                backupOfficerId: draft.backupOfficerId || null,
                note: draft.note || null,
                active: draft.active,
            });
            if (!result.ok) {
                setRefused(result.error);
                return;
            }
            setSaved(
                `${result.data.category} · ${result.data.venue ?? "any venue"} → ${
                    officers.find((officer) => officer.id === result.data.officerId)?.name ?? "the chosen officer"
                }`
            );
            setEditingId(null);
            setDraft(EMPTY);
            onDraftChange(null);
            onChanged();
        });
    }

    function toggle(rule: RoutingRule) {
        setRefused(null);
        setSaved(null);
        startTransition(async () => {
            const result = await disableRule(rule.id, !rule.active);
            if (!result.ok) {
                setRefused(result.error);
                return;
            }
            setSaved(
                rule.active
                    ? `Disabled ${rule.category} · ${rule.venue ?? "any venue"}. Cases already routed by it are untouched.`
                    : `Re-enabled ${rule.category} · ${rule.venue ?? "any venue"}.`
            );
            onChanged();
        });
    }

    return (
        <GlassCard hover={false} className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                    The map
                </h2>
                <button
                    type="button"
                    onClick={startNew}
                    className="btn-secondary inline-flex items-center gap-1.5 text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] motion-reduce:active:scale-100"
                >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    New rule
                </button>
            </div>

            {/* ------------------------------------------------------------ table */}
            <div className="overflow-x-auto">
                <table className="w-full">
                    <caption className="sr-only">
                        Which officer owns which category and venue, and whether the rule is live
                    </caption>
                    <thead className="border-b border-[var(--glass-border)]">
                        <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                            <th className="p-2 font-medium" scope="col">Category</th>
                            <th className="p-2 font-medium" scope="col">Venue</th>
                            <th className="p-2 font-medium" scope="col">Officer</th>
                            <th className="p-2 font-medium" scope="col">Backup</th>
                            <th className="p-2 font-medium" scope="col">Live</th>
                            <th className="p-2 font-medium" scope="col">
                                <span className="sr-only">Edit</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {grouped.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-8 text-center">
                                    <p className="text-sm text-[var(--text-primary)]">
                                        The map is empty
                                    </p>
                                    <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
                                        Every complaint filed from here on is unrouted. Start with one
                                        rule per category with no venue — that covers the whole category
                                        at once — and narrow it venue by venue afterwards.
                                    </p>
                                </td>
                            </tr>
                        ) : (
                            grouped.map(([category, list]) =>
                                list.map((rule, index) => (
                                    <tr
                                        key={rule.id}
                                        className={`border-b border-[var(--glass-border)] last:border-0 ${
                                            rule.active ? "" : "opacity-60"
                                        }`}
                                    >
                                        <td className="p-2 text-sm text-[var(--text-primary)]">
                                            {/* The category repeats down a group; only the first
                                                row of each says it, so the eye reads places. */}
                                            {index === 0 ? category : <span aria-hidden="true">·</span>}
                                        </td>
                                        <td className="p-2 text-xs text-[var(--text-muted)]">
                                            {rule.venue ?? (
                                                <span className="italic text-[var(--text-subtle)]">
                                                    any venue
                                                </span>
                                            )}
                                        </td>
                                        <td className="p-2 text-xs">
                                            <span className="text-[var(--text-primary)]">
                                                {rule.officerName ?? rule.officerId}
                                            </span>
                                            {!isEligibleOfficerRole(rule.officerRole) ? (
                                                <span className="badge badge-critical ml-2">
                                                    not an officer
                                                </span>
                                            ) : null}
                                        </td>
                                        <td className="p-2 text-xs text-[var(--text-muted)]">
                                            {rule.backupOfficerId
                                                ? rule.backupName ?? rule.backupOfficerId
                                                : "—"}
                                            {rule.backupOfficerId &&
                                            !isEligibleOfficerRole(rule.backupRole) ? (
                                                <span className="badge badge-warning ml-2">
                                                    ineligible
                                                </span>
                                            ) : null}
                                        </td>
                                        <td className="p-2">
                                            <button
                                                type="button"
                                                onClick={() => toggle(rule)}
                                                disabled={pending}
                                                aria-pressed={rule.active}
                                                aria-label={
                                                    rule.active
                                                        ? `Disable the rule for ${rule.category} at ${rule.venue ?? "any venue"}`
                                                        : `Re-enable the rule for ${rule.category} at ${rule.venue ?? "any venue"}`
                                                }
                                                className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--glass-border)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] transition-[transform,background-color,border-color,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--glass-border-hover)] active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-50"
                                            >
                                                <Power className="h-3 w-3" aria-hidden="true" />
                                                {rule.active ? "on" : "off"}
                                            </button>
                                        </td>
                                        <td className="p-2 text-right">
                                            <button
                                                type="button"
                                                onClick={() => startEdit(rule)}
                                                aria-label={`Edit the rule for ${rule.category} at ${rule.venue ?? "any venue"}`}
                                                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--glass-border)] px-2 py-1 text-[11px] text-[var(--text-muted)] transition-[transform,background-color,border-color,color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--brand)] hover:text-[var(--text-primary)] active:scale-[0.98] motion-reduce:active:scale-100"
                                            >
                                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                                Edit
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )
                        )}
                    </tbody>
                </table>
            </div>

            {/* ------------------------------------------------------------- form */}
            <form
                className="space-y-3 rounded-[var(--radius-md)] border border-dashed border-[var(--glass-border)] p-3"
                onSubmit={(event) => event.preventDefault()}
            >
                <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                    {editingId ? "Editing a slot" : "Adding a rule"}
                </p>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <label
                            htmlFor="rule-category"
                            className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                        >
                            Category
                        </label>
                        <select
                            id="rule-category"
                            value={draft.category}
                            disabled={editingId !== null}
                            onChange={(event) => pushDraft({ ...draft, category: event.target.value })}
                            className="input disabled:opacity-60"
                        >
                            {!CAMPUS_CATEGORIES.includes(draft.category as never) ? (
                                <option value={draft.category}>{draft.category}</option>
                            ) : null}
                            {CAMPUS_CATEGORIES.map((option) => (
                                <option key={option} value={option}>
                                    {option}
                                </option>
                            ))}
                        </select>
                        {editingId ? (
                            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                                Locked: category and venue are what a rule is. To move the slot, add a
                                rule for the new one and switch this one off.
                            </p>
                        ) : null}
                    </div>

                    <div>
                        <label
                            htmlFor="rule-venue"
                            className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                        >
                            Venue
                        </label>
                        <select
                            id="rule-venue"
                            value={draft.venue}
                            disabled={editingId !== null}
                            onChange={(event) => pushDraft({ ...draft, venue: event.target.value })}
                            className="input disabled:opacity-60"
                        >
                            <option value={ANY_VENUE}>Any venue for this category</option>
                            {!CAMPUS_LOCATIONS.includes(draft.venue as never) &&
                            draft.venue !== ANY_VENUE ? (
                                <option value={draft.venue}>{draft.venue}</option>
                            ) : null}
                            {CAMPUS_LOCATIONS.map((option) => (
                                <option key={option} value={option}>
                                    {option}
                                </option>
                            ))}
                        </select>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                            {draft.venue === ANY_VENUE
                                ? "The fallback tier. It answers for this category wherever the complaint is, including places nobody has mapped."
                                : "More specific than the fallback, so it wins whenever the complaint names this place."}
                        </p>
                    </div>

                    <div>
                        <label
                            htmlFor="rule-officer"
                            className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                        >
                            Officer <span className="text-[var(--error)]">*</span>
                        </label>
                        <select
                            id="rule-officer"
                            value={draft.officerId}
                            aria-required="true"
                            aria-invalid={officerMissing}
                            onChange={(event) => pushDraft({ ...draft, officerId: event.target.value })}
                            className={`input ${officerMissing ? "border-[var(--warning)]" : ""}`}
                        >
                            <option value="">Choose who owns it…</option>
                            {officers.map((officer) => (
                                <option key={officer.id} value={officer.id}>
                                    {officer.name ?? officer.id} ({officer.role})
                                </option>
                            ))}
                        </select>
                        {/* Inline, while the field is wrong — not after the click. */}
                        {officerMissing ? (
                            <p className="mt-1 text-[11px] leading-relaxed text-[var(--warning)]">
                                A rule with no officer cannot be saved: it would park every complaint in
                                this slot rather than route it.
                            </p>
                        ) : null}
                        {officers.length === 0 ? (
                            <p className="mt-1 text-[11px] leading-relaxed text-[var(--warning)]">
                                There are no officer accounts on this project yet, so no rule can be
                                created. A `public.users` row with role `official` or `admin` has to exist
                                first.
                            </p>
                        ) : null}
                    </div>

                    <div>
                        <label
                            htmlFor="rule-backup"
                            className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                        >
                            Backup officer
                        </label>
                        <select
                            id="rule-backup"
                            value={draft.backupOfficerId}
                            onChange={(event) =>
                                pushDraft({ ...draft, backupOfficerId: event.target.value })
                            }
                            className="input"
                        >
                            <option value="">None</option>
                            {officers.map((officer) => (
                                <option key={officer.id} value={officer.id}>
                                    {officer.name ?? officer.id}
                                </option>
                            ))}
                        </select>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                            Only used when the officer above is no longer a usable account. Without one,
                            the case goes to the unrouted pile instead.
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-40 flex-1">
                        <label
                            htmlFor="rule-note"
                            className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                        >
                            Note
                        </label>
                        <input
                            id="rule-note"
                            value={draft.note}
                            onChange={(event) => pushDraft({ ...draft, note: event.target.value })}
                            placeholder="Why this person, if it is not obvious"
                            className="input"
                        />
                    </div>

                    <button
                        type="button"
                        onClick={save}
                        disabled={officerMissing || pending}
                        className="btn-secondary text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-50"
                    >
                        {pending ? "Saving…" : editingId ? "Save changes" : "Add rule"}
                    </button>
                </div>

                {refused ? (
                    <p role="alert" className="text-xs text-[var(--error)]">
                        {refused} Nothing has changed.
                    </p>
                ) : null}
                {saved ? (
                    <p role="status" className="text-xs text-[var(--cta-light)]">
                        {saved}
                    </p>
                ) : null}
            </form>
        </GlassCard>
    );
}

/**
 * The form's current value as a rule the preview can resolve, or null when it is
 * not yet anything a resolver could use.
 *
 * `officers` is a parameter rather than a closure or a module variable on purpose:
 * the draft has to be evaluated against the same eligibility facts a saved row
 * carries, so the chosen account's real role is looked up here and written onto the
 * rule. An account that is not an officer therefore fails the preview exactly the
 * way `route_report()` would fail it, instead of being trusted because a `<select>`
 * happened to offer it.
 */
function toRule(
    draft: Draft,
    id: string | null,
    officers: readonly OfficerOption[]
): RoutingRule | null {
    if (!draft.officerId) return null;
    const officer = officers.find((candidate) => candidate.id === draft.officerId);
    const backup = draft.backupOfficerId
        ? officers.find((candidate) => candidate.id === draft.backupOfficerId)
        : undefined;
    return {
        id: id ?? "draft-rule",
        category: draft.category,
        venue: draft.venue === ANY_VENUE ? null : draft.venue,
        officerId: draft.officerId,
        officerName: officer?.name ?? null,
        officerRole: officer?.role ?? null,
        backupOfficerId: draft.backupOfficerId || null,
        backupName: backup?.name ?? null,
        backupRole: backup?.role ?? null,
        active: draft.active,
        note: draft.note || null,
        updatedAt: null,
    };
}

export default RuleTable;
