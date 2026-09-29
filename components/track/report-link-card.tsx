"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, KeyRound, TriangleAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { trackPath } from "@/lib/tracking";

/**
 * The card a reporter sees once, immediately after filing: their link, and an
 * honest sentence about what the link is.
 *
 * THE COPY IS THE SECURITY MODEL, SO IT IS SPOKEN PLAINLY. The link is a
 * capability, not a login. Nobody has to approve anything and there is no
 * account behind it — whoever presents it sees this report's status. That means
 * two true sentences the reporter has to be told before they close the tab:
 * it is their proof that the complaint was filed, and anyone they hand it to can
 * read it too. A widget that says "share your tracking link!" without that
 * second half would be hiding the cost of the design in the interface.
 *
 * The address is composed in exactly one place — `trackPath` in lib/tracking.ts
 * — so this card cannot ever show a URL different from the one the lookup
 * accepts.
 */
export function ReportLinkCard({
    token,
    origin,
    className = "",
}: {
    /** The tracking token. Never a report id, and the page should not offer one. */
    token: string;
    /** Absolute prefix for the shareable URL. Server passes the request origin. */
    origin?: string;
    className?: string;
}) {
    const [copied, setCopied] = useState(false);
    const path = trackPath(token);
    const url = origin ? `${origin.replace(/\/$/, "")}${path}` : path;

    async function copy() {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
        } catch {
            // A rejected clipboard write is not a dead end: the address is in a
            // selectable field, so say what to do instead of failing silently.
            setCopied(false);
        }
    }

    return (
        <GlassCard hover={false} className={`space-y-4 ${className}`}>
            <div className="flex items-start gap-3">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-md)] bg-[var(--error-bg)] text-[var(--brand-light)]">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                    <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                        Keep this link. It is your proof.
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                        It is the receipt for the complaint you just filed. Anyone holding it can
                        see this report&rsquo;s status — no account, no approval, nothing else you
                        have to give. Keep it somewhere private, and tell us if it gets out.
                    </p>
                </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label className="sr-only" htmlFor="report-link-value">
                    Your tracking link
                </label>
                <input
                    id="report-link-value"
                    readOnly
                    value={url}
                    onFocus={(event) => event.currentTarget.select()}
                    className="input flex-1 font-mono text-xs"
                />
                <button
                    type="button"
                    onClick={copy}
                    aria-label={copied ? "Tracking link copied" : "Copy tracking link"}
                    className="btn-secondary shrink-0 text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98]"
                >
                    {copied ? (
                        <Check className="h-3.5 w-3.5 text-[var(--cta)]" aria-hidden="true" />
                    ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copied ? "Copied" : "Copy"}
                </button>
            </div>

            <div className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--warning)]/30 bg-[var(--warning-bg)] p-3">
                <TriangleAlert
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                    aria-hidden="true"
                />
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    The link shows status, category, severity and the officer&rsquo;s official
                    updates. It never shows your photo, your description, your coordinates or your
                    name — and internal notes are not published here at all.
                </p>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
                <Link
                    href={path}
                    className="text-xs text-[var(--brand-light)] underline-offset-4 hover:underline"
                >
                    Open my status page
                </Link>
                <button
                    type="button"
                    onClick={copy}
                    className="text-xs text-[var(--text-subtle)] underline-offset-4 hover:text-[var(--text-secondary)] hover:underline"
                >
                    Save the link for later
                </button>
            </div>
        </GlassCard>
    );
}
