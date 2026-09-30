"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "@/lib/theme-context";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n";
import { Sun, Moon, LogIn, Shield, BarChart3, Menu, Globe, Zap, User, X, ShoppingBag, Ticket, Backpack, CalendarDays, Radar } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { NotificationsDropdown } from "@/components/ui/notifications-dropdown";

// Separate apps, linked rather than ported. Campus Swap handles buying, selling and renting;
// QueueLess is the LineFlow token-queue system (take a number at a campus service point).
const EXTERNAL_APPS = [
    { href: "https://swap-society.vercel.app", label: "Campus Swap", icon: ShoppingBag },
    { href: "https://queueless-beta.vercel.app", label: "Queue Token", icon: Ticket },
];

/**
 * The in-app destinations. Lost & Found, Timetable and Track were built as part of this campus
 * product and were reachable only by typing the URL — a reader with no link cannot know the app
 * has them, and "where can I go?" is half of wayfinding.
 *
 * Labels name the contents, not the section: "Track a report" says what the page is for, where a
 * generic "Tools" or "More" would not.
 */
const NAV_LINKS = [
    { href: "/", label: "Feed", icon: Zap },
    { href: "/lost-found", label: "Lost & Found", icon: Backpack },
    { href: "/timetable", label: "Timetable", icon: CalendarDays },
    { href: "/track", label: "Track a report", icon: Radar },
    { href: "/analytics", label: "Analytics", icon: BarChart3 },
    { href: "/officer", label: "Officer", icon: Shield },
    { href: "/profile", label: "Profile", icon: User },
];

/** The root is only active on itself; every other section is active for its subtree. */
function isCurrentSection(pathname: string, href: string): boolean {
    return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function Header() {
    const { theme, toggleTheme } = useTheme();
    const { user } = useAuth();
    const { language, setLanguage } = useI18n();
    const pathname = usePathname();
    const [menuOpen, setMenuOpen] = useState(false);

    const navLinks = NAV_LINKS;

    return (
        <header className="sticky top-0 z-50 px-4 py-4 bg-[var(--bg-deep)]">
            <nav className="glass-card-static mx-auto max-w-7xl shadow-lg" role="navigation" aria-label="Main navigation">
                <div className="flex items-center justify-between h-14 px-2">
                    {/* Logo */}
                    <Link
                        href="/"
                        className="flex items-center gap-3 group"
                        aria-label="SRM FLOW - Home"
                    >
                        <div className="relative w-9 h-9">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src="/logo.png" alt="SRM FLOW Logo" className="w-full h-full object-contain" />
                        </div>
                        <div className="hidden sm:block">
                            <span className="font-semibold text-lg text-[var(--text-primary)]">SRM FLOW</span>
                            <span className="block text-[10px] text-[var(--text-muted)] -mt-0.5 font-mono tracking-[0.14em]">SRM AP CAMPUS</span>
                        </div>
                    </Link>

                    {/* Desktop Nav */}
                    <div className="hidden md:flex items-center gap-1">
                        {navLinks.map(link => {
                            const current = isCurrentSection(pathname, link.href);
                            return (
                                <Link
                                    key={link.href}
                                    href={link.href}
                                    aria-current={current ? "page" : undefined}
                                    className={cn(
                                        "btn-ghost text-sm",
                                        current && "text-[var(--text-primary)] bg-[var(--bg-hover)]"
                                    )}
                                >
                                    <link.icon className="w-4 h-4" aria-hidden="true" />
                                    {link.label}
                                </Link>
                            );
                        })}
                        {EXTERNAL_APPS.map(app => (
                            <a
                                key={app.href}
                                href={app.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-ghost text-sm"
                            >
                                <app.icon className="w-4 h-4" aria-hidden="true" />
                                {app.label}
                            </a>
                        ))}
                    </div>

                    {/* Right Side Controls */}
                    <div className="flex items-center gap-1">
                        {/* XP Badge */}
                        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[var(--info-bg)] border border-[rgba(59,130,246,0.35)]">
                            <Zap className="w-3.5 h-3.5 text-[var(--info)]" aria-hidden="true" />
                            <span className="text-xs font-semibold font-mono text-[var(--text-primary)]">1,250</span>
                        </div>

                        {/* Notifications */}
                        <NotificationsDropdown />

                        {/* Language Toggle */}
                        <button
                            onClick={() => setLanguage(language === "en" ? "hi" : "en")}
                            className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-bold border border-[var(--glass-border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] transition-colors min-w-[3rem] justify-center"
                            aria-label={`Current language: ${language.toUpperCase()}`}
                        >
                            {language === "en" ? "EN" : "HI"}
                            <Globe className="w-3 h-3 text-[var(--text-subtle)]" />
                        </button>

                        {/* Theme Toggle */}
                        <button
                            onClick={toggleTheme}
                            className="btn-icon"
                            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                        >
                            {theme === "dark" ? (
                                <Sun className="w-4.5 h-4.5" aria-hidden="true" />
                            ) : (
                                <Moon className="w-4.5 h-4.5" aria-hidden="true" />
                            )}
                        </button>

                        {/* Auth / Profile */}
                        {user ? (
                            <Link
                                href="/profile"
                                className="flex items-center justify-center w-9 h-9 rounded-full bg-gradient-to-br from-[var(--brand)] to-[var(--brand-light)] text-white shadow-lg shadow-[var(--brand)]/20 hover:opacity-90 transition-opacity"
                                aria-label="My Profile"
                            >
                                <span className="text-sm font-bold">
                                    {user.email?.charAt(0).toUpperCase() || "U"}
                                </span>
                            </Link>
                        ) : (
                            <Link href="/login" className="btn-primary text-sm py-2 px-4">
                                <LogIn className="w-4 h-4" aria-hidden="true" />
                                <span className="hidden sm:inline">Staff Login</span>
                            </Link>
                        )}

                        {/* Mobile Menu Toggle */}
                        <button
                            onClick={() => setMenuOpen(!menuOpen)}
                            className="md:hidden btn-icon"
                            aria-label={menuOpen ? "Close menu" : "Open menu"}
                            aria-expanded={menuOpen}
                        >
                            {menuOpen ? (
                                <X className="w-5 h-5" aria-hidden="true" />
                            ) : (
                                <Menu className="w-5 h-5" aria-hidden="true" />
                            )}
                        </button>
                    </div>
                </div>

                {/* Mobile Menu */}
                {menuOpen && (
                    <div
                        className="md:hidden border-t border-[var(--glass-border)] py-2 animate-fade-in"
                        role="menu"
                    >
                        {navLinks.map(link => {
                            const current = isCurrentSection(pathname, link.href);
                            return (
                                <Link
                                    key={link.href}
                                    href={link.href}
                                    className={cn(
                                        "flex items-center gap-2 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors",
                                        current
                                            ? "text-[var(--text-primary)] bg-[var(--bg-hover)]"
                                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                    )}
                                    onClick={() => setMenuOpen(false)}
                                    role="menuitem"
                                    aria-current={current ? "page" : undefined}
                                >
                                    <link.icon className="w-4 h-4" aria-hidden="true" />
                                    {link.label}
                                </Link>
                            );
                        })}
                        {EXTERNAL_APPS.map(app => (
                            <a
                                key={app.href}
                                href={app.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 py-2.5 px-3 rounded-lg text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
                                onClick={() => setMenuOpen(false)}
                                role="menuitem"
                            >
                                <app.icon className="w-4 h-4" aria-hidden="true" />
                                {app.label}
                            </a>
                        ))}
                    </div>
                )}
            </nav>
        </header>
    );
}
