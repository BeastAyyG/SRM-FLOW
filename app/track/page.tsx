import Link from "next/link";
import { KeyRound, ArrowLeft } from "lucide-react";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { SAMPLE_TOKENS } from "@/lib/demo/seed";
import { TrackForm } from "./track-form";

export const metadata = { title: "Track a complaint" };

/**
 * Where a citizen comes back to. One entry point, one flag.
 *
 * In demo mode the three seeded codes are offered as buttons, because a walkthrough
 * has to be typed fast and SHOW_PLAN.md names one of them. In live mode nothing is
 * offered: there are no samples, nothing is listable, and the honest instruction is
 * "open the link you were given". A sample code that resolves in a demo and does
 * not resolve in production is exactly the kind of surface that teaches a reader to
 * distrust the page.
 */
export default function TrackLookupPage() {
    return (
        <div className="mx-auto max-w-xl space-y-5 px-4 py-12">
            <div className="flex items-center justify-between gap-3">
                <Link
                    href="/"
                    className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Campus feed
                </Link>
                {DEMO_MODE ? (
                    <span
                        role="status"
                        className="rounded-full border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
                    >
                        {DEMO_BANNER}
                    </span>
                ) : null}
            </div>

            <section className="glass-card space-y-5">
                <div className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-md)] bg-[var(--error-bg)] text-[var(--brand-light)]">
                        <KeyRound className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <div>
                        <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                            Track a complaint
                        </h1>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                            Enter the code you were given when you filed it. It works without an
                            account, and it shows status only — not your photo, your description or
                            where you are on campus.
                        </p>
                    </div>
                </div>

                <TrackForm
                    mode={DEMO_MODE ? "demo" : "live"}
                    sampleCodes={DEMO_MODE ? SAMPLE_TOKENS : []}
                />
            </section>

            <p className="px-1 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                Lost the code? It cannot be recovered — the link is not tied to an account, which is
                what keeps it from becoming one. File again if the complaint is still live.
            </p>
        </div>
    );
}
