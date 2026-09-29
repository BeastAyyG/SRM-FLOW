import { cn } from "@/lib/utils";
import { slaLabel, slaTone, type SlaState } from "@/lib/sla";

/**
 * The state of one commitment.
 *
 * "breached" reads as "Missed", not as "Breached". The word is for the officer
 * reading their own queue, and a term of art that means "you failed" makes
 * people avoid the screen rather than work the list.
 */
const TONE_CLASS = {
    neutral: "bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--glass-border)]",
    info: "bg-[var(--info-bg)] text-[var(--info)] border-[var(--glass-border)]",
    success: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--glass-border)]",
    warning: "bg-[var(--warning-bg)] text-[var(--warning)] border-[var(--glass-border)]",
    error: "bg-[var(--error-bg)] text-[var(--error)] border-[var(--glass-border)]",
} as const;

export function SlaBadge({ state, className }: { state: SlaState; className?: string }) {
    return (
        <span
            className={cn(
                "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                TONE_CLASS[slaTone(state)],
                className,
            )}
        >
            {slaLabel(state)}
        </span>
    );
}
