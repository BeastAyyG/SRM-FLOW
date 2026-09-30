"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { CAMPUS_SERVICES, TONE_TOKENS, type Destination } from "@/lib/destinations";

/**
 * The campus modules that are not complaints, reachable from the screen people actually land on.
 *
 * Lost & Found and the Timetable were in the header nav; the two separately deployed apps were in
 * the header too, which on a phone means behind a hamburger — so three quarters of the product
 * asked the reader to already know it existed. This answers "where else can I go?" without
 * pretending the complaint feed is anything other than the reason to be here: it sits under the
 * stats, one row tall, and the feed keeps the fold.
 */
export function CampusServices() {
    return (
        <section aria-labelledby="campus-services-title" className="mb-6">
            <h2
                id="campus-services-title"
                className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--text-subtle)] mb-2"
            >
                Campus services
            </h2>
            <ul className="flex gap-2 overflow-x-auto hide-scrollbar pb-1 md:grid md:grid-cols-4 md:gap-3 md:overflow-visible md:pb-0">
                {CAMPUS_SERVICES.map((destination) => (
                    <li key={destination.href} className="shrink-0 basis-[72vw] max-w-[280px] md:basis-auto md:max-w-none">
                        <ServiceTile destination={destination} />
                    </li>
                ))}
            </ul>
        </section>
    );
}

/**
 * Feedback is border and shadow only. The scale-on-press the rest of the app uses is suppressed
 * for links under `prefers-reduced-motion` by the global transition filter, so a transform here
 * would travel for exactly the readers the filter exists to protect.
 */
const TILE = "glass-card-static flex h-full items-start gap-3 p-3.5 text-left transition-[border-color,box-shadow,background-color] hover:border-[var(--brand)]/40 active:shadow-inner";

function ServiceTile({ destination }: { destination: Destination }) {
    const tone = TONE_TOKENS[destination.tone];
    const Icon = destination.icon;

    const body = (
        <>
            <span
                className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center"
                style={{ backgroundColor: tone.bg, color: tone.fg }}
                aria-hidden="true"
            >
                <Icon className="w-4 h-4" />
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate">{destination.label}</span>
                    {destination.external ? (
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-subtle)]" aria-hidden="true" />
                    ) : null}
                </span>
                <span className="block text-[11px] leading-snug text-[var(--text-muted)] mt-0.5 line-clamp-2">
                    {destination.hint}
                </span>
                {destination.external ? (
                    <span className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-subtle)] mt-1">
                        Opens a new tab
                    </span>
                ) : null}
            </span>
        </>
    );

    if (destination.external) {
        return (
            <a href={destination.href} target="_blank" rel="noopener noreferrer" className={TILE}>
                {body}
            </a>
        );
    }

    return (
        <Link href={destination.href} className={TILE}>
            {body}
        </Link>
    );
}
