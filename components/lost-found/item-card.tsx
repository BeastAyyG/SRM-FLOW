import Link from "next/link";
import { composeItemTitle, itemKindLabel, relativeTime } from "@/lib/lost-found/display";
import type { PublicItem } from "@/lib/lost-found/types";
import { StatusBadge } from "./status-badge";

/**
 * One listing in the browse grid.
 *
 * The title comes from composeItemTitle() rather than being authored here: a
 * listing may have no title, and the fallback composes one from colour, brand
 * and type. Inventing a second fallback in this file is how a card ends up
 * blank for some rows and not others.
 *
 * `contact` is not reachable from here by construction — PublicItem is the
 * projection of lf_items_public, which does not include it.
 */
export function ItemCard({
    item,
    imageUrl,
    href,
}: {
    item: PublicItem;
    /** Already resolved from a storage path. Null when the listing has no photo. */
    imageUrl?: string | null;
    href: string;
}) {
    return (
        <Link
            href={href}
            className="group flex flex-col overflow-hidden rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] transition-colors hover:border-[var(--glass-border-hover)]"
        >
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--bg-deep)]">
                {imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        src={imageUrl}
                        alt={composeItemTitle(item)}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-[var(--text-subtle)]">
                        No photo
                    </div>
                )}
                <span className="absolute left-2 top-2 rounded bg-[var(--bg-deep)]/90 px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {itemKindLabel(item.kind)}
                </span>
            </div>

            <div className="flex flex-1 flex-col gap-2 p-3">
                <div className="flex items-start justify-between gap-2">
                    <h3 className="line-clamp-1 text-sm font-medium text-[var(--text-primary)]">
                        {composeItemTitle(item)}
                    </h3>
                    <StatusBadge status={item.status} />
                </div>

                <p className="line-clamp-2 text-xs text-[var(--text-muted)]">
                    {item.description}
                </p>

                <div className="mt-auto flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    {item.location ? (
                        <span className="line-clamp-1">{item.location}</span>
                    ) : (
                        <span>Location not given</span>
                    )}
                    <span className="font-mono">{relativeTime(item.created_at)}</span>
                </div>
            </div>
        </Link>
    );
}
