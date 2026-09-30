import { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { OfficerNav } from "@/components/officer/officer-nav";

/**
 * The console chrome now reads from the same tokens as the citizen app. It was a second palette
 * — `slate-950`, `slate-800`, `red-500` — hardcoded over the top of the design system, which
 * meant the officer's screens ignored light mode, `prefers-reduced-transparency` and
 * `prefers-contrast: more` entirely, and the two halves of one product looked like two products.
 *
 * The "tactical" character is kept: uppercase mono labels, a hard brand rule, tight tracking.
 * That is a style choice; not adapting to a reader's system settings is not one.
 */
export default function OfficerLayout({ children }: { children: ReactNode }) {
    return (
        <div className="min-h-screen bg-[var(--bg-pure)] text-[var(--text-primary)] font-sans selection:bg-[var(--brand-dark)] selection:text-[var(--text-primary)]">
            <header className="chrome-translucent sticky top-0 z-50">
                <div className="container mx-auto px-4 h-16 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="bg-[var(--brand)] p-1.5 rounded-sm">
                            <ShieldAlert className="h-5 w-5 text-white" aria-hidden="true" />
                        </div>
                        <div>
                            {/* A wordmark, not a heading: the page underneath owns the <h1>, and
                                two of them on one screen makes a screen reader's outline lie. */}
                            <p className="font-bold text-lg tracking-tight text-[var(--text-primary)] uppercase leading-none">
                                SRM FLOW <span className="text-[var(--brand-light)]">Official</span>
                            </p>
                            <p className="text-[10px] text-[var(--text-subtle)] font-mono tracking-[0.18em] uppercase">
                                Response Console
                            </p>
                        </div>
                    </div>

                    <OfficerNav mode="desktop" />

                    <div className="flex items-center gap-2 shrink-0">
                        <span className="h-2 w-2 rounded-full bg-[var(--success)] animate-pulse" aria-hidden="true" />
                        <span className="text-xs font-mono text-[var(--success)] hidden sm:inline-block">
                            CONSOLE ONLINE
                        </span>
                    </div>
                </div>
            </header>

            <main className="container mx-auto px-4 py-6 pb-24 md:pb-6">
                {children}
            </main>

            <OfficerNav mode="mobile" />
        </div>
    );
}
