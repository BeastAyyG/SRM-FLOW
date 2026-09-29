import Link from "next/link";
import { getItemImagePaths, publicImageUrls } from "@/lib/lost-found/db";
import { searchItems } from "@/app/actions/lost-found/search";
import { EmptyState } from "@/components/lost-found/empty-state";
import { ItemCard } from "@/components/lost-found/item-card";
import { KindToggle, type KindFilter } from "@/components/lost-found/kind-toggle";
import { CAMPUS_LOCATIONS } from "@/lib/campus";
import {
    ITEM_TYPE_LABELS,
    ITEM_TYPE_SLUGS,
    type ItemKind,
    type ItemTypeSlug,
    type PublicItem,
} from "@/lib/lost-found/types";

/**
 * Browse Lost & Found.
 *
 * The filters are GET query parameters and the controls are a plain form, not
 * client state, so a filtered view is a URL somebody can send to a friend.
 * That is worth more than a slicker control: the thing a person actually does
 * with a lost-property board is send it to the people who were there.
 */

function one(value: string | string[] | undefined): string | undefined {
    if (Array.isArray(value)) return value[0];
    return value;
}

function asKind(value: string | undefined): KindFilter {
    return value === "lost" || value === "found" ? (value as ItemKind) : "all";
}

function asItemType(value: string | undefined): ItemTypeSlug | undefined {
    return ITEM_TYPE_SLUGS.find((slug) => slug === value);
}

export default async function LostFoundPage({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const params = await searchParams;

    const kind = asKind(one(params.kind));
    const itemType = asItemType(one(params.type));
    const query = one(params.q)?.trim() || undefined;
    const location = one(params.location)?.trim() || undefined;

    const result = await searchItems({
        ...(kind !== "all" ? { kind: kind as ItemKind } : {}),
        ...(itemType ? { itemType } : {}),
        ...(query ? { query } : {}),
        ...(location ? { location } : {}),
    });

    const items: PublicItem[] = result.ok ? result.data : [];

    // Paths first, then URLs in one batch: lf_item_images stores paths, and the
    // storage API is what turns a path into something an <img> can load.
    const pathsByItem = await getItemImagePaths(items.map((item) => item.id));
    const firstUrlByItem = new Map<string, string>();
    for (const [itemId, paths] of pathsByItem) {
        const [first] = publicImageUrls(paths.slice(0, 1));
        if (first) firstUrlByItem.set(itemId, first);
    }

    const filtered = kind !== "all" || Boolean(query) || Boolean(itemType) || Boolean(location);

    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-6xl mx-auto px-4 py-8">
                <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-2xl md:text-3xl font-semibold text-[var(--text-primary)]">
                            Lost <span className="gradient-text">&amp; Found</span>
                        </h1>
                        <p className="text-sm text-[var(--text-muted)] mt-1">
                            Campus lost property. Post what you lost, or what you found.
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {/* Wayfinding to the money. A claimant who has just filed a
                            claim needs to find their holds without guessing the URL,
                            and a page nobody can reach is a page nobody reads before
                            the consequence lands. */}
                        <Link
                            href="/lost-found/caution"
                            className="btn-secondary text-sm transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98]"
                        >
                            Your campus credit
                        </Link>
                        <Link href="/lost-found/new" className="btn-primary text-sm">
                            Post a listing
                        </Link>
                    </div>
                </header>

                <div className="flex flex-col gap-3 mb-5">
                    <KindToggle current={kind} filters={{ q: query, type: itemType, location }} />

                    {/* method=get: the browser does the state management. */}
                    <form
                        method="get"
                        action="/lost-found"
                        className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]"
                    >
                        {kind !== "all" ? <input type="hidden" name="kind" value={kind} /> : null}
                        <input
                            type="search"
                            name="q"
                            defaultValue={query ?? ""}
                            placeholder="Search descriptions, colours, brands…"
                            className="input w-full"
                            aria-label="Search listings"
                        />
                        <select
                            name="type"
                            defaultValue={itemType ?? ""}
                            className="input"
                            aria-label="Filter by item type"
                        >
                            <option value="">Any type</option>
                            {ITEM_TYPE_SLUGS.map((slug) => (
                                <option key={slug} value={slug}>
                                    {ITEM_TYPE_LABELS[slug]}
                                </option>
                            ))}
                        </select>
                        <select
                            name="location"
                            defaultValue={location ?? ""}
                            className="input"
                            aria-label="Filter by campus location"
                        >
                            <option value="">Anywhere on campus</option>
                            {CAMPUS_LOCATIONS.map((place) => (
                                <option key={place} value={place}>
                                    {place}
                                </option>
                            ))}
                        </select>
                        <button type="submit" className="btn-secondary text-sm">
                            Apply
                        </button>
                    </form>
                </div>

                {items.length === 0 ? (
                    <EmptyState
                        title={filtered ? "Nothing matches those filters" : "No listings yet"}
                        hint={
                            filtered
                                ? "Try clearing the search or choosing a different type."
                                : "Be the first to post something you lost or found."
                        }
                        action={
                            <Link href="/lost-found/new" className="btn-primary text-sm">
                                Post a listing
                            </Link>
                        }
                    />
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {items.map((item) => (
                            <ItemCard
                                key={item.id}
                                item={item}
                                imageUrl={firstUrlByItem.get(item.id) ?? null}
                                href={`/lost-found/${item.public_token}`}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
