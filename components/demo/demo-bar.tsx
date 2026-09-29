"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    ChevronDown,
    Home,
    KeyRound,
    ListChecks,
    RotateCcw,
    TriangleAlert,
} from "lucide-react";
import { DEMO_MODE } from "@/lib/demo/flags";
import { resetDemoAction } from "@/app/actions/demo";

/**
 * Demo controls, on every surface, in one material.
 *
 * WHY IT IS ALWAYS THERE AND NEVER SUBTLE. The demo state must never be mistaken
 * for reality, so the banner is persistent, high-contrast and present on every
 * demo-rendered screen — and the one thing that makes a demo dangerous is a
 * reviewer closing the panel and continuing to browse. This one stays open on the
 * edge of the viewport for the whole run, and each page carries its own banner too.
 *
 * It is a `.glass-card` in the literal sense: translucent chrome over content,
 * never stacked on another translucent surface, and the same material as every
 * other toolbar in the app. Its palette comes from the tokens in app/globals.css,
 * so a demo of the officer console is a preview of the real one rather than a
 * different product wearing the same name.
 *
 * Collapsed by default on wide screens: expanded, it overlaps the case page's
 * timeline card during a walkthrough.
 */
export default function DemoBar() {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();

    if (!DEMO_MODE) return null;

    const links = [
        { href: "/", label: "Citizen feed", icon: Home },
        { href: "/officer/queue", label: "Complaint queue", icon: ListChecks },
        { href: "/track", label: "Track a complaint", icon: KeyRound },
    ];

    return (
        <div className="fixed bottom-20 right-4 z-50 md:bottom-5">
            <div className="glass-card w-60 !p-0 shadow-[0_18px_44px_rgba(0,0,0,0.55)]">
                <button
                    type="button"
                    onClick={() => setOpen((value) => !value)}
                    aria-expanded={open}
                    aria-controls="demo-panel-body"
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-[var(--text-primary)] transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:bg-[var(--bg-hover)] active:scale-[0.98]"
                >
                    <span className="flex items-center gap-2">
                        <TriangleAlert
                            className="h-3.5 w-3.5 text-[var(--warning)]"
                            aria-hidden="true"
                        />
                        <span className="text-[11px] font-bold uppercase tracking-[0.1em]">
                            Demo controls
                        </span>
                    </span>
                    <ChevronDown
                        className={`h-3.5 w-3.5 text-[var(--text-subtle)] transition-transform duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] ${
                            open ? "" : "-rotate-90"
                        }`}
                        aria-hidden="true"
                    />
                </button>

                {open ? (
                    <div
                        id="demo-panel-body"
                        className="space-y-1 border-t border-[var(--glass-border)] p-2"
                    >
                        <p className="px-2.5 pb-2 pt-1.5 font-mono text-[10px] font-bold uppercase leading-snug tracking-[0.08em] text-[var(--warning)]">
                            Seeded in-memory data · no database · no credentials
                        </p>

                        {links.map(({ href, label, icon: Icon }) => (
                            <Link
                                key={href}
                                href={href}
                                className="flex items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:bg-[var(--bg-hover)] active:scale-[0.98]"
                            >
                                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                                {label}
                            </Link>
                        ))}

                        <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                                startTransition(async () => {
                                    await resetDemoAction();
                                    router.refresh();
                                })
                            }
                            className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-[var(--warning)] transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:bg-[var(--warning-bg)] active:scale-[0.98] disabled:opacity-50"
                        >
                            <RotateCcw
                                className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`}
                                aria-hidden="true"
                            />
                            {pending ? "Resetting…" : "Reset demo data"}
                        </button>

                        <p className="px-2.5 pb-1.5 pt-1 text-[10px] leading-snug text-[var(--text-subtle)]">
                            State lives in one process. Two browsers see the same data; a restart
                            rebuilds the seed. It is a demo store, not a database.
                        </p>
                    </div>
                ) : null}
            </div>
        </div>
    );
}
