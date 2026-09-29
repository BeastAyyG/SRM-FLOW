import { cn } from "@/lib/utils";
import { formatRupees } from "@/lib/lost-found/caution-policy";
import { holdStateDetail, holdStateLabel, holdStateTone } from "@/lib/lost-found/display";
import type { HoldState } from "@/lib/lost-found/types";

/**
 * A caution hold, as a pill: the amount and what happened to it.
 *
 * Tokens only, in the same shape as components/lost-found/status-badge.tsx — the
 * tone classes are that file's, reused rather than re-invented, because a second
 * palette in the same module is how one of them ends up wrong under the light-mode
 * override.
 *
 * The amount is inside the badge, not next to it. On a money surface the state and
 * the figure are one piece of information: "Forfeited" without "₹100" is a word,
 * and "₹100" without "Forfeited" is a number, and a queue row scanned at speed needs
 * both at once.
 */
const TONE_CLASS = {
    neutral: "bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--glass-border)]",
    info: "bg-[var(--info-bg)] text-[var(--info)] border-[var(--glass-border)]",
    success: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--glass-border)]",
    warning: "bg-[var(--warning-bg)] text-[var(--warning)] border-[var(--glass-border)]",
} as const;

export function HoldBadge({
    amountInr,
    state,
    className,
}: {
    amountInr: number;
    state: HoldState;
    className?: string;
}) {
    return (
        <span
            className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums",
                TONE_CLASS[holdStateTone(state)],
                className,
            )}
        >
            {formatRupees(amountInr)}
            <span aria-hidden="true">·</span>
            {holdStateLabel(state)}
            {/* The badge alone is a two-word summary; the rule that made it is not
                guessable from colour, so it is in the accessible name too. */}
            <span className="sr-only">{`. ${holdStateDetail(state)}`}</span>
        </span>
    );
}
