"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Inbox, ListTodo, Map, Route, Gavel, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The officer's sections, in one list, because the desktop and mobile bars used to be written
 * out twice and had already drifted: on the phone both "Nearby Reports" and "Routing map" were
 * labelled "Map" with the same icon, so the two destinations were indistinguishable, and the
 * dispute queue was in neither bar — reachable only from a link in the queue's footer.
 *
 * Labels are distinct and name the contents, and `mobileShort` is the same word truncated, not a
 * different concept. The order is the order of use: the routed queue first.
 */
const OFFICER_SECTIONS = [
    { href: "/officer/queue", label: "Queue", icon: Inbox, short: "Queue" },
    { href: "/officer", label: "My Assignments", icon: ListTodo, short: "Tasks" },
    { href: "/officer/disputes", label: "Disputes", icon: Gavel, short: "Disputes" },
    { href: "/officer/routing", label: "Routing map", icon: Route, short: "Routing" },
    { href: "/officer/nearby", label: "Nearby reports", icon: Map, short: "Nearby" },
] as const;

/** `/officer` must not match every route beneath it, or Tasks is always lit. */
function isCurrent(pathname: string, href: string): boolean {
    return href === "/officer" ? pathname === "/officer" : pathname.startsWith(href);
}

export function OfficerNav({ mode }: { mode: "desktop" | "mobile" }) {
    const pathname = usePathname();

    if (mode === "desktop") {
        return (
            <nav className="hidden md:flex items-center gap-5 text-sm font-medium" aria-label="Officer sections">
                {OFFICER_SECTIONS.map((section) => {
                    const current = isCurrent(pathname, section.href);
                    return (
                        <Link
                            key={section.href}
                            href={section.href}
                            aria-current={current ? "page" : undefined}
                            className={cn(
                                "flex items-center gap-2 py-1 transition-colors",
                                current
                                    ? "text-[var(--text-primary)] border-b-2 border-[var(--brand)]"
                                    : "text-[var(--text-muted)] hover:text-[var(--brand-lighter)]"
                            )}
                        >
                            <section.icon className="h-4 w-4" aria-hidden="true" />
                            {section.label}
                        </Link>
                    );
                })}
            </nav>
        );
    }

    return (
        <nav
            className="md:hidden fixed bottom-0 left-0 right-0 h-16 bg-[var(--bg-deep)] border-t border-[var(--glass-border)] flex items-center justify-around z-50 pb-safe"
            aria-label="Officer sections"
        >
            {OFFICER_SECTIONS.map((section) => {
                const current = isCurrent(pathname, section.href);
                return (
                    <Link
                        key={section.href}
                        href={section.href}
                        aria-current={current ? "page" : undefined}
                        className={cn(
                            "flex flex-col items-center gap-1 px-2 py-2 rounded-lg transition-colors",
                            current ? "text-[var(--brand-lighter)]" : "text-[var(--text-subtle)] hover:text-[var(--text-secondary)]"
                        )}
                    >
                        <section.icon className="h-5 w-5" aria-hidden="true" />
                        <span className="text-[10px] uppercase tracking-wide">{section.short}</span>
                    </Link>
                );
            })}
            <Link
                href="/profile"
                className="flex flex-col items-center gap-1 px-2 py-2 rounded-lg text-[var(--text-subtle)] hover:text-[var(--text-secondary)] transition-colors"
            >
                <LogOut className="h-5 w-5" aria-hidden="true" />
                <span className="text-[10px] uppercase tracking-wide">Profile</span>
            </Link>
        </nav>
    );
}
