import Link from "next/link";
import { cn } from "@/lib/utils";
import { ITEM_KINDS, type ItemKind } from "@/lib/lost-found/types";

/**
 * Lost / Found / All switch.
 *
 * Rendered as links rather than buttons with a state setter, so it works
 * without client JS and so the filter is shareable — the URL is the state.
 * That matters more than it sounds: someone looking for a lost wallet sends
 * their filtered view to a friend, and a client-only toggle cannot be sent.
 *
 * Every other active filter is carried across, because a toggle that silently
 * dropped an active search would look like the search stopped working.
 */

export type KindFilter = "all" | ItemKind;

const OPTIONS: readonly KindFilter[] = ["all", ...ITEM_KINDS];

const LABEL: Record<KindFilter, string> = {
    all: "All",
    lost: "Lost",
    found: "Found",
};

export type BrowseFilters = {
    q?: string;
    type?: string;
    location?: string;
};

function hrefFor(kind: KindFilter, filters: BrowseFilters): string {
    const params = new URLSearchParams();
    // "all" is the absence of a filter, not a filter value, so the URL stays
    // clean at its default.
    if (kind !== "all") params.set("kind", kind);
    if (filters.q) params.set("q", filters.q);
    if (filters.type) params.set("type", filters.type);
    if (filters.location) params.set("location", filters.location);

    const query = params.toString();
    return query ? `/lost-found?${query}` : "/lost-found";
}

export function KindToggle({
    current,
    filters = {},
}: {
    current: KindFilter;
    filters?: BrowseFilters;
}) {
    return (
        <div
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-1"
            role="group"
            aria-label="Filter by lost or found"
        >
            {OPTIONS.map((option) => (
                <Link
                    key={option}
                    href={hrefFor(option, filters)}
                    aria-current={option === current ? "true" : undefined}
                    className={cn(
                        "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                        option === current
                            ? "bg-[var(--brand)] text-white"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                    )}
                >
                    {LABEL[option]}
                </Link>
            ))}
        </div>
    );
}
