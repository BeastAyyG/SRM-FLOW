'use client';

import { useState } from 'react';

import { FOCUS_CLASS, PRESS_CLASS } from './shared';

/**
 * Conflicts are stated in full, not as a count.
 *
 * A student who has two classes in the same room at the same time is looking at a
 * misread, and the sentence from `describeConflict` says which pair, which day and
 * for how long — including the "same room, so one of them is a misread" reading
 * that tells them what to fix. Collapsed by default so it cannot shout over the
 * grid, but never hidden: the summary line always states the number.
 */
export function ConflictsBanner({ conflicts }: { conflicts: readonly string[] }) {
    const [open, setOpen] = useState(true);
    if (conflicts.length === 0) return null;

    return (
        <section
            aria-labelledby="conflicts-heading"
            className="rounded-[var(--radius-lg)] border border-[var(--error)] bg-[var(--error-bg)]"
        >
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <h2
                    id="conflicts-heading"
                    className="flex items-center gap-2 text-[0.875rem] font-semibold leading-[1.3] tracking-[-0.01em] text-[var(--error)]"
                >
                    <span aria-hidden="true">▲</span>
                    {conflicts.length} time conflict{conflicts.length === 1 ? '' : 's'} in your timetable
                </h2>
                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls="conflicts-list"
                    onClick={() => setOpen((value) => !value)}
                    className={`${FOCUS_CLASS} ${PRESS_CLASS} btn-ghost text-[0.75rem]`}
                >
                    {open ? 'Hide' : 'Show'}
                </button>
            </div>
            {open ? (
                <ol id="conflicts-list" className="flex flex-col gap-1.5 border-t border-[rgba(239,68,68,0.25)] px-3 py-2.5">
                    {conflicts.map((line, index) => (
                        <li key={`${index}-${line}`} className="text-[0.8125rem] leading-[1.45] text-[var(--text-secondary)]">
                            {line}
                        </li>
                    ))}
                </ol>
            ) : null}
            <p className="border-t border-[rgba(239,68,68,0.25)] px-3 py-2 text-[0.75rem] leading-[1.45] text-[var(--text-muted)]">
                A conflict does not stop you syncing — Google will show both classes. It usually means one row was
                captured on the wrong day or in the wrong slot, so fix it in the editor before you trust the calendar.
            </p>
        </section>
    );
}

/** The same warnings, in the review step, where they are actionable row by row. */
export function WarningList({ warnings, label }: { warnings: readonly string[]; label: string }) {
    if (warnings.length === 0) return null;
    return (
        <section aria-label={label} className="rounded-[var(--radius-md)] border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-2.5">
            <h3 className="text-[0.8125rem] font-semibold leading-[1.3] text-[var(--warning)]">{label}</h3>
            <ul className="mt-1.5 flex flex-col gap-1">
                {warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`} className="text-[0.75rem] leading-[1.45] text-[var(--text-secondary)]">
                        {warning}
                    </li>
                ))}
            </ul>
        </section>
    );
}
