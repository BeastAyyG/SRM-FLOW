import { Backpack, CalendarDays, ShoppingBag, Ticket, type LucideIcon } from "lucide-react";

/**
 * Where a reader can go from SRM FLOW, in one place.
 *
 * The header, the home screen and any future launcher all need the same answer, and they were on
 * the verge of inventing it separately — which is how two of the four campus modules ended up
 * reachable only from a hamburger menu. The `external` flag is the part worth naming: a separate
 * product is a different promise, and the reader has to be able to tell before they tap.
 */
export type Destination = {
    href: string;
    label: string;
    /** One line saying what is on the other side, in the destination's own terms. */
    hint: string;
    icon: LucideIcon;
    tone: "info" | "success" | "warning" | "neutral";
    /** True when this leaves SRM FLOW for a separately deployed app. */
    external: boolean;
};

/** Built as part of this product, so they are routes. */
export const CAMPUS_MODULES: readonly Destination[] = [
    {
        href: "/lost-found",
        label: "Lost & Found",
        hint: "Report or claim an item, with the caution held in escrow",
        icon: Backpack,
        tone: "info",
        external: false,
    },
    {
        href: "/timetable",
        label: "Timetable",
        hint: "Your week, clash-checked, synced to Google Calendar",
        icon: CalendarDays,
        tone: "success",
        external: false,
    },
];

/** Separate apps, linked rather than ported. Campus Swap handles buying, selling and renting;
 *  QueueLess is the LineFlow token-queue system — take a number at a campus service point. */
export const EXTERNAL_APPS: readonly Destination[] = [
    {
        href: "https://queueless-beta.vercel.app",
        label: "Queue Token",
        hint: "Take a number at a campus counter, watch your place live",
        icon: Ticket,
        tone: "warning",
        external: true,
    },
    {
        href: "https://swap-society.vercel.app",
        label: "Campus Swap",
        hint: "Rent or buy from other students on campus",
        icon: ShoppingBag,
        tone: "neutral",
        external: true,
    },
];

/** Everything on the campus that is not a complaint. */
export const CAMPUS_SERVICES: readonly Destination[] = [...CAMPUS_MODULES, ...EXTERNAL_APPS];

/** Icon-square tints. Every pair is one the contrast test already sanctions, which is why no tone
 *  here puts a hue's own text colour on its own tint — that pairing measures 3.35:1. */
export const TONE_TOKENS: Record<Destination["tone"], { bg: string; fg: string }> = {
    info: { bg: "var(--info-bg)", fg: "var(--info)" },
    success: { bg: "var(--success-bg)", fg: "var(--success)" },
    warning: { bg: "var(--warning-bg)", fg: "var(--warning)" },
    neutral: { bg: "var(--bg-elevated)", fg: "var(--text-primary)" },
};
