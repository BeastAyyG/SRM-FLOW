/**
 * Shared display helpers — time, severity and status wording and colour.
 *
 * This module used to be `lib/demo/format.ts`. It is not demo-specific: severity
 * bands, age strings and status labels are the same whether the row came from
 * Supabase or from the seed store, and having the live officer console import its
 * colours from a folder called `demo` is how two halves of one product end up
 * looking like two products. So the helpers moved here, and every literal they
 * return is a token from app/globals.css rather than a `slate-*`/`amber-950`
 * shade picked by hand.
 *
 * Pure: imports nothing, reaches nothing. Safe for any test to import.
 */

import { SEVERITY_BANDS } from "@/lib/campus";
import type { ReportStatus } from "@/lib/types";

/** A minute, in milliseconds. */
const MINUTE_MS = 60_000;
/** An hour, in milliseconds. */
const HOUR_MS = 60 * MINUTE_MS;

/**
 * "How long ago", at the granularity a person actually reads.
 *
 * A queue is scanned for age, so the string stays short and never says
 * "3 hours ago" when it means "4 hours 47 minutes ago".
 */
export function formatAge(iso: string, now = Date.now()): string {
    const at = Date.parse(iso);
    if (Number.isNaN(at)) return "—";

    const diff = Math.max(0, now - at);
    const minutes = Math.round(diff / MINUTE_MS);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.round(diff / HOUR_MS);
    if (hours < 24) return `${hours}h ago`;

    return `${Math.round(diff / (24 * HOUR_MS))}d ago`;
}

/** A timestamp precise enough for a timeline entry, in local campus time. */
export function formatWhen(iso: string): string {
    const at = Date.parse(iso);
    if (Number.isNaN(at)) return "—";

    return new Date(at).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });
}

/**
 * The severity word. `SEVERITY_BANDS` comes from lib/campus.ts, which is also
 * where the SLA windows are derived from — so the word on the chip and the clock
 * on the case cannot disagree.
 */
export function severityLabel(severity: number): string {
    if (severity >= SEVERITY_BANDS.EMERGENCY) return "Critical";
    if (severity >= SEVERITY_BANDS.HIGH) return "High";
    if (severity >= 5) return "Medium";
    return "Low";
}

/** Severity chip classes. Token colours only, so demo and live match. */
export function severityClasses(severity: number): string {
    if (severity >= SEVERITY_BANDS.EMERGENCY) {
        return "border-[var(--error)]/50 bg-[var(--error-bg)] text-[var(--brand-lighter)]";
    }
    if (severity >= SEVERITY_BANDS.HIGH) {
        return "border-[var(--warning)]/50 bg-[var(--warning-bg)] text-[var(--warning)]";
    }
    return "border-[var(--glass-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]";
}

export function statusLabel(status: ReportStatus | string): string {
    if (status === "RESOLVED") return "Resolved";
    if (status === "IN_PROGRESS") return "In progress";
    return "Open";
}

/** Status chip classes. Same three tokens the `.status-*` classes use. */
/**
 * Status chip. The label always uses the `-text` role token, never the bare hue: a hue printed on
 * a 15% tint of itself is nearly the same luminance, and `--info` on `--info-bg` measures 4.05:1
 * at the 10px these chips render in. tests/contrast.test.ts holds the pairings; the assertion in
 * tests/status-chips.test.ts stops a new caller from reaching for the raw token again.
 */
export function statusClasses(status: ReportStatus | string): string {
    if (status === "RESOLVED") {
        return "border-[var(--success)]/40 bg-[var(--success-bg)] text-[var(--success-text)]";
    }
    if (status === "IN_PROGRESS") {
        return "border-[var(--info)]/40 bg-[var(--info-bg)] text-[var(--info-text)]";
    }
    return "border-[var(--warning)]/40 bg-[var(--warning-bg)] text-[var(--warning-text)]";
}
