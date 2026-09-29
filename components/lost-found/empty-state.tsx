import type { ReactNode } from "react";

/**
 * The shared "nothing here" block.
 *
 * Every empty state in this module says what would fill it and, where the
 * reason is a filter, that the filter is the reason. A blank grid reads as a
 * broken page and a reader concludes the board is dead rather than that they
 * narrowed it too far.
 */
export function EmptyState({
    title,
    hint,
    action,
}: {
    title: string;
    hint?: string;
    action?: ReactNode;
}) {
    return (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--glass-border)] bg-[var(--bg-surface)] px-6 py-12 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
            {hint ? (
                <p className="mt-1.5 max-w-sm text-xs text-[var(--text-muted)]">{hint}</p>
            ) : null}
            {action ? <div className="mt-5">{action}</div> : null}
        </div>
    );
}
