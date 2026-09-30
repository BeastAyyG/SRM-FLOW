'use client';

import type { ReactNode } from 'react';

import { KIND_CSS_VAR, KIND_TEXT_CSS_VAR } from '@/lib/timetable/constants';
import type { CourseKind, SyncStatusValue } from '@/lib/timetable/types';

/**
 * Small shared surfaces for the timetable screens.
 *
 * Everything here is tokens-only (`--bg-*`, `--text-*`, `--warning`, `--info`)
 * so this module cannot drift into a palette the rest of the app does not use.
 * Pointer feedback is transform/opacity only, 200 ms, and it is swapped for a
 * fade under `prefers-reduced-motion` rather than being left in place.
 */

/** Press feedback that never locks input: transform/opacity, short, interruptible. */
export const PRESS_CLASS =
    'transition-[transform,opacity] duration-200 ease-out motion-safe:active:scale-[0.98] motion-reduce:active:opacity-75 motion-safe:active:transition-transform';

/** The app-wide focus ring is in globals.css; this reinforces it where a control sits on a card. */
export const FOCUS_CLASS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-light)]';

/** Solid, bordered surface that swaps blur out under reduced transparency or higher contrast. */
export const SURFACE_CLASS = 'glass-card surface-adaptive';

export function SectionTitle({
    children,
    hint,
    id,
}: {
    children: ReactNode;
    hint?: ReactNode;
    id?: string;
}) {
    return (
        <div className="mb-3">
            <h2
                id={id}
                className="text-[1.0625rem] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)]"
            >
                {children}
            </h2>
            {hint ? (
                <p className="mt-1 text-[0.8125rem] leading-[1.45] text-[var(--text-muted)]">{hint}</p>
            ) : null}
        </div>
    );
}

export function Eyebrow({ children }: { children: ReactNode }) {
    return (
        <span className="text-[0.6875rem] font-semibold uppercase leading-none tracking-[0.09em] text-[var(--text-subtle)]">
            {children}
        </span>
    );
}

/** Demo data is always labelled, in the same words every surface uses. */
export function DemoNotice({ text }: { text: string }) {
    return (
        <p
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-2 text-[0.8125rem] leading-[1.45] text-[var(--warning)]"
        >
            <span aria-hidden="true" className="mt-0.5 font-mono">DEMO</span>
            <span className="text-[var(--text-secondary)]">{text}</span>
        </p>
    );
}

/** One line of outcome: what happened, and the secondary guidance if there was any. */
export function ResultLine({
    tone,
    message,
    hint,
}: {
    tone: 'ok' | 'error' | 'info';
    message: string;
    hint?: string | null;
}) {
    const accent = tone === 'ok' ? 'var(--cta)' : tone === 'error' ? 'var(--error)' : 'var(--info)';
    const background =
        tone === 'ok' ? 'var(--success-bg)' : tone === 'error' ? 'var(--error-bg)' : 'var(--info-bg)';
    // Border and text are separate on purpose: the message body is 13px on a 15% tint of its own
    // hue, which measures 4.05:1 for the accent and only clears AA at the -text step.
    const token =
        tone === 'ok' ? 'var(--success-text)' : tone === 'error' ? 'var(--critical-text)' : 'var(--info-text)';
    return (
        <div
            role="status"
            aria-live="polite"
            className="rounded-[var(--radius-md)] border px-3 py-2 text-[0.8125rem] leading-[1.45]"
            style={{ borderColor: accent, background }}
        >
            <p className="font-medium" style={{ color: token }}>
                {message}
            </p>
            {hint ? <p className="mt-1 text-[var(--text-muted)]">{hint}</p> : null}
        </div>
    );
}

export function KindChip({ kind }: { kind: CourseKind }) {
    const accent = KIND_CSS_VAR[kind] ?? 'var(--info)';
    // Border keeps the accent, the word uses the readable step of the same hue: this is small
    // uppercase text on a raised card, where the bare accent measures 2.84:1.
    const color = KIND_TEXT_CSS_VAR[kind] ?? 'var(--info-text)';
    return (
        <span
            className="rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium uppercase tracking-[0.08em]"
            style={{ color, borderColor: accent }}
        >
            {kind}
        </span>
    );
}

const STATUS_COPY: Record<SyncStatusValue, { label: string; color: string }> = {
    pending: { label: 'Not on the calendar yet', color: 'var(--text-subtle)' },
    synced: { label: 'On your calendar', color: 'var(--cta)' },
    error: { label: 'Last sync failed', color: 'var(--error)' },
    removed: { label: 'Removed from the calendar', color: 'var(--text-muted)' },
};

export function StatusDot({ status, label }: { status: SyncStatusValue; label?: string }) {
    const copy = STATUS_COPY[status];
    return (
        <span
            className="inline-flex items-center gap-1.5 text-[0.75rem]"
            style={{ color: copy.color }}
            title={copy.label}
        >
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: copy.color }} />
            <span>{label ?? copy.label}</span>
        </span>
    );
}

/**
 * Empty states explain themselves: what is missing, why the screen is showing
 * this, and the way out. A blank card reads as "broken" to a student.
 */
export function EmptyState({
    title,
    why,
    actions,
}: {
    title: string;
    why: string;
    actions?: ReactNode;
}) {
    return (
        <div className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <h3 className="text-[0.9375rem] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--text-primary)]">
                {title}
            </h3>
            <p className="text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">{why}</p>
            {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
    );
}

/** Real label + `htmlFor`, hint under the field, error inline where the student is looking. */
export function Field({
    id,
    label,
    hint,
    error,
    children,
    className,
}: {
    id: string;
    label: string;
    hint?: string;
    error?: string | null;
    children: ReactNode;
    className?: string;
}) {
    return (
        <div className={className ? `flex flex-col gap-1 ${className}` : 'flex flex-col gap-1'}>
            <label
                htmlFor={id}
                className="text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]"
            >
                {label}
            </label>
            {children}
            {error ? (
                <p id={`${id}-error`} className="text-[0.75rem] leading-[1.4] text-[var(--error)]">
                    {error}
                </p>
            ) : hint ? (
                <p id={`${id}-hint`} className="text-[0.75rem] leading-[1.4] text-[var(--text-subtle)]">
                    {hint}
                </p>
            ) : null}
        </div>
    );
}

export function ActionButton({
    children,
    onClick,
    disabled,
    variant = 'secondary',
    ariaLabel,
    busy,
    className,
}: {
    children: ReactNode;
    onClick: () => void;
    disabled?: boolean;
    variant?: 'secondary' | 'primary' | 'ghost';
    ariaLabel?: string;
    busy?: boolean;
    className?: string;
}) {
    const base = variant === 'primary' ? 'btn-primary' : variant === 'ghost' ? 'btn-ghost' : 'btn-secondary';
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled || busy}
            aria-label={ariaLabel}
            aria-busy={busy || undefined}
            className={`${base} ${PRESS_CLASS} ${FOCUS_CLASS} rounded-[var(--radius-md)] disabled:opacity-50 ${className ?? ''}`}
        >
            {busy ? <span aria-hidden="true" className="animate-pulse">•••</span> : null}
            {children}
        </button>
    );
}
