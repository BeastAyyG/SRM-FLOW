import { CheckCircle2, Clock, EyeOff } from "lucide-react";
import type { PublicUpdate } from "@/lib/tracking";

/**
 * The citizen's view of what has happened to their complaint.
 *
 * Rendered from `PublicUpdate`, which is a type with nowhere to put a reporter's
 * identity or an internal note — the shape is the guarantee, not a filter at the
 * call site. The rows reaching this component have already been through
 * `toPublicTimeline`, which drops `type = 'note'` (see lib/tracking.ts and
 * supabase/migrations/0100_report_tracking_tokens.sql §3).
 *
 * Shared by the demo and the live render of /track/[token] on purpose: one
 * timeline, two data sources. Two components would mean two chances to get the
 * leak wrong.
 */

function titleFor(iso: string): string {
    return new Date(iso).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function StatusTimeline({ updates }: { updates: readonly PublicUpdate[] }) {
    const hasProof = updates.some((update) => update.image_url);

    return (
        <section className="glass-card-static space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    Official updates
                </h2>
                <span className="font-mono text-[11px] text-[var(--text-subtle)]">
                    {updates.length} {updates.length === 1 ? "entry" : "entries"}
                </span>
            </div>

            {updates.length === 0 ? (
                /**
                 * An empty state has to explain what the emptiness means, or it
                 * reads as a broken page. Here the honest meaning is "nobody has
                 * posted anything official yet", which a citizen will otherwise
                 * take as "nobody has looked at this".
                 */
                <div className="space-y-1 py-2">
                    <p className="text-sm text-[var(--text-primary)]">Nothing posted yet</p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        An officer updates this page when they start work on the report, and again
                        with a photo when it is finished. Until then the status above is the whole
                        answer — it does not mean nothing is happening.
                    </p>
                </div>
            ) : (
                <ol className="space-y-4">
                    {updates.map((update) => (
                        <li
                            key={`${update.created_at}-${update.description.slice(0, 24)}`}
                            className="border-l-2 border-[var(--glass-border)] pl-4"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                {update.image_url ? (
                                    <CheckCircle2
                                        className="h-4 w-4 text-[var(--cta)]"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <Clock className="h-4 w-4 text-[var(--info)]" aria-hidden="true" />
                                )}
                                <span className="text-xs font-semibold text-[var(--text-primary)]">
                                    {update.image_url ? "Work finished, photo posted" : "Progress"}
                                </span>
                                <time
                                    className="font-mono text-[11px] text-[var(--text-subtle)]"
                                    dateTime={update.created_at}
                                >
                                    {titleFor(update.created_at)}
                                </time>
                            </div>

                            {update.description ? (
                                <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
                                    {update.description}
                                </p>
                            ) : null}

                            {update.image_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                    src={update.image_url}
                                    alt="Photo posted as proof of the work"
                                    loading="lazy"
                                    className="mt-2 h-32 rounded-[var(--radius-md)] border border-[var(--glass-border)] object-cover"
                                />
                            ) : null}
                        </li>
                    ))}
                </ol>
            )}

            <p className="flex items-start gap-2 border-t border-[var(--glass-border)] pt-3 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {hasProof
                    ? "Only official entries appear here. An officer’s internal notes are never published on this page."
                    : "Only official entries appear here. An officer’s internal notes are never published on this page, and a case is not closed until a photo of the finished work appears above."}
            </p>
        </section>
    );
}
