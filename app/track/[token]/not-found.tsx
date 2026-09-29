import Link from "next/link";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";

/**
 * What "no such code" looks like — rendered instead of Next's bare 404.
 *
 * One page for unknown, revoked and never-minted alike, and it says nothing that
 * would tell a prober which of the three they hit: confirming that a revoked code
 * once worked would confirm a report exists, which is the one fact the token was
 * supposed to be the only way of reaching.
 *
 * It still owes the reader two things: what the emptiness means, and a way out.
 */
export default function TrackNotFound() {
    return (
        <div className="mx-auto max-w-xl space-y-4 px-4 py-12">
            {DEMO_MODE ? (
                <span
                    role="status"
                    className="inline-block rounded-full border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
                >
                    {DEMO_BANNER}
                </span>
            ) : null}

            <GlassCard hover={false} className="space-y-3 py-8">
                <div className="flex items-start gap-3">
                    <TriangleAlert
                        className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning)]"
                        aria-hidden="true"
                    />
                    <div className="space-y-2">
                        <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
                            No report answers that code
                        </h1>
                        <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                            Either it was mistyped, or it has been replaced by a new one. Codes are
                            long on purpose — there is no pattern to follow and no complaint number
                            to guess — so a partial copy will not resolve.
                        </p>
                        <ul className="ml-4 list-disc space-y-1 text-xs leading-relaxed text-[var(--text-muted)]">
                            <li>Open the link you were given again, rather than retyping it.</li>
                            <li>
                                A code you revoked yourself stops working immediately, and cannot be
                                brought back.
                            </li>
                            <li>This page cannot look a code up for you; nothing here is searchable.</li>
                        </ul>
                    </div>
                </div>
            </GlassCard>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Link
                    href="/track"
                    className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Try a different code
                </Link>
                <Link
                    href="/"
                    className="text-xs text-[var(--text-subtle)] underline-offset-4 hover:text-[var(--text-muted)] hover:underline"
                >
                    Back to the campus feed
                </Link>
            </div>
        </div>
    );
}
