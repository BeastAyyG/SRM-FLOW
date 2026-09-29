import { cn } from "@/lib/utils";
import { itemStatusLabel, itemStatusTone } from "@/lib/lost-found/display";
import type { ItemStatus } from "@/lib/lost-found/types";

/**
 * Status pill for a listing.
 *
 * The words come from display.ts and nowhere else. That file is deliberately
 * the single home for Lost & Found wording — it lives outside lib/i18n/*.json
 * on purpose, because those dictionaries are the fixes branch's files and a
 * module-local set of labels is not worth a merge conflict.
 *
 * "claim_pending" and "disputed" are visually distinct on purpose. One is a
 * normal step in a working handover; the other means the handover failed and
 * the officer has to adjudicate. They should never read alike in a list.
 */
const TONE_CLASS = {
    neutral: "bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--glass-border)]",
    info: "bg-[var(--info-bg)] text-[var(--info)] border-[var(--glass-border)]",
    success: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--glass-border)]",
    warning: "bg-[var(--warning-bg)] text-[var(--warning)] border-[var(--glass-border)]",
} as const;

export function StatusBadge({
    status,
    className,
}: {
    status: ItemStatus;
    className?: string;
}) {
    return (
        <span
            className={cn(
                "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                TONE_CLASS[itemStatusTone(status)],
                className,
            )}
        >
            {itemStatusLabel(status)}
        </span>
    );
}
