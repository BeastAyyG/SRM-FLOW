import Link from "next/link";
import { notFound } from "next/navigation";
import {
    ArrowLeft,
    Camera,
    Clock,
    EyeOff,
    MapPin,
    TriangleAlert,
} from "lucide-react";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { demoReport, demoUpdates } from "@/lib/demo/store";
import { getOfficerCase } from "@/app/actions/officer-case";
import { GlassCard } from "@/components/ui/glass-card";
import { SeverityBadge, StatusBadge } from "@/components/ui/badges";
import CaseConsole from "@/components/officer/case-console";
import { formatAge, formatWhen, statusLabel } from "@/lib/display";
import type { ReportUpdateType } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * One case, as the officer sees it.
 *
 * THE COMMENT IN THE PREVIOUS VERSION OF THIS FILE SAID IT "now reads the real
 * case". It did not: every line read `demoReport()` / `demoUpdates()` out of
 * `lib/demo/store`, with no fetch of any kind. That is the defect this rewrite
 * exists to fix. `params` is a Promise and is awaited, the live branch reads the
 * report and its timeline through the session client, and the demo branch is
 * behind `DEMO_MODE` and says so on screen.
 *
 * WHAT AN OFFICER SEES THAT A CITIZEN NEVER DOES:
 *   - the reporter's photograph, untrimmed and unredacted — it is the evidence;
 *   - the coordinates, because a person has to walk there. Withholding them would
 *     make the console useless, and it is the *tracking token* page that must not
 *     show them (see supabase/migrations/0100_report_tracking_tokens.sql);
 *   - internal notes, each visibly labelled as not for the citizen. Notes are the
 *     one update type the public projection drops, which is precisely why they
 *     need to be marked here rather than merely present.
 *
 * The console refuses to close a case without a photograph of the finished work.
 * Whoever does the closing does not get to assert that it is closed.
 */

type CaseUpdate = {
    id: string;
    type: ReportUpdateType;
    description: string;
    image_url?: string;
    created_at: string;
    author?: string;
};

type CaseView = {
    id: string;
    category: string;
    description: string;
    image_url: string;
    location?: string;
    lat?: number;
    lng?: number;
    severity: number;
    status: string;
    created_at: string;
    upvotes: number;
    updates: CaseUpdate[];
};

export default async function OfficerCasePage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;

    let view: CaseView | null = null;
    let canWork = true;
    let blockedBecause: string | undefined;
    let degraded = false;

    if (DEMO_MODE) {
        const report = demoReport(decodeURIComponent(id));
        if (!report) notFound();

        view = {
            id: report.id,
            category: report.category,
            description: report.description,
            image_url: report.image_url,
            location: report.location,
            lat: report.lat,
            lng: report.lng,
            severity: report.severity,
            status: report.status,
            created_at: report.created_at,
            upvotes: report.upvotes,
            updates: demoUpdates(report.id).map((update) => ({
                id: update.id,
                type: update.type,
                description: update.description ?? "",
                image_url: update.image_url,
                created_at: update.created_at,
                author: update.officer_name,
            })),
        };
    } else {
        const result = await getOfficerCase(decodeURIComponent(id));

        if (!result.report) {
            // No case, or the read failed. Either way the officer gets the same
            // explanation rather than a blank box, and a 404 rather than a page
            // of dashes pretending to be a case.
            return (
                <UnreadableCase
                    id={id}
                    reason={result.reason ?? "No case with that id."}
                    notFound={!result.degraded}
                />
            );
        }

        degraded = result.degraded;
        canWork = result.canWork;
        blockedBecause = result.workBlockedBecause;

        view = {
            id: result.report.id,
            category: result.report.category,
            description: result.report.description ?? "",
            image_url: result.report.image_url ?? "",
            location: result.report.location,
            lat: result.report.lat,
            lng: result.report.lng,
            severity: result.report.severity,
            status: result.report.status,
            created_at: result.report.created_at,
            upvotes: result.report.upvotes ?? 0,
            updates: result.updates.map((update) => ({
                id: update.id,
                type: update.type,
                description: update.description ?? "",
                image_url: update.image_url,
                created_at: update.created_at,
                author: update.officer_name,
            })),
        };
    }

    const closed = view.status === "RESOLVED";
    const hasProof = view.updates.some(
        (update) => update.type === "resolution" && update.image_url,
    );

    return (
        <div className="space-y-6">
            <Link
                href="/officer/queue"
                className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
            >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to the queue
            </Link>

            {DEMO_MODE ? (
                <div
                    role="status"
                    className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[var(--warning)] bg-[var(--warning-bg)] px-4 py-2"
                >
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]">
                        {DEMO_BANNER}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                        Nothing on this page came from a database. Buttons write to a seeded store
                        that resets on restart.
                    </span>
                </div>
            ) : null}

            {degraded ? (
                <GlassCard hover={false} className="flex items-start gap-3 !p-4">
                    <TriangleAlert
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                        aria-hidden="true"
                    />
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        The case loaded, but its timeline could not be read in full. Treat the
                        entries below as incomplete rather than as the whole history.
                    </p>
                </GlassCard>
            ) : null}

            <div className="grid gap-6 lg:grid-cols-3">
                <div className="space-y-4 lg:col-span-2">
                    {/* ------------------------------------------------ evidence */}
                    <GlassCard hover={false} className="overflow-hidden !p-0">
                        <div className="relative h-56 bg-[var(--bg-pure)]">
                            {view.image_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                    src={view.image_url}
                                    alt={`Photo submitted with this ${view.category} report`}
                                    className="h-full w-full object-cover"
                                />
                            ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                                    <Camera
                                        className="h-6 w-6 text-[var(--text-subtle)]"
                                        aria-hidden="true"
                                    />
                                    <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-subtle)]">
                                        No photo was submitted
                                    </span>
                                </div>
                            )}
                        </div>

                        <div className="space-y-4 p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <h1 className="text-xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                                    {view.category}
                                </h1>
                                <div className="flex items-center gap-2">
                                    <SeverityBadge severity={view.severity} size="sm" />
                                    <StatusBadge
                                        status={view.status as "OPEN" | "IN_PROGRESS" | "RESOLVED"}
                                        size="sm"
                                    />
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)]">
                                <span className="inline-flex items-center gap-1.5">
                                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                    Filed {formatAge(view.created_at)}
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                                    {view.location
                                        ? view.location
                                        : locationFromCoordinates(view.lat, view.lng)}
                                </span>
                                <span className="font-mono">{view.upvotes} upvotes</span>
                            </div>

                            <p className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] p-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                                {view.description || "No description was given."}
                            </p>
                        </div>
                    </GlassCard>

                    {/* ------------------------------------------------ timeline */}
                    <GlassCard hover={false} className="space-y-4 !p-5">
                        <div className="flex items-baseline justify-between gap-3">
                            <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                Case timeline
                            </h2>
                            <span className="font-mono text-[11px] text-[var(--text-subtle)]">
                                {view.updates.length}{" "}
                                {view.updates.length === 1 ? "entry" : "entries"}
                            </span>
                        </div>

                        {view.updates.length === 0 ? (
                            <div className="space-y-1 py-2">
                                <p className="text-sm text-[var(--text-primary)]">
                                    Nobody has said anything about this case yet
                                </p>
                                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                                    That is the starting state, not a missing load. The first entry
                                    you post here is the first thing the reporter sees on their
                                    status page — internal notes are excluded there.
                                </p>
                            </div>
                        ) : (
                            <ol className="space-y-4">
                                {view.updates.map((update) => (
                                    <li
                                        key={update.id}
                                        className="border-l-2 border-[var(--glass-border)] pl-4"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                                                {update.type === "resolution"
                                                    ? "Resolution"
                                                    : update.type === "note"
                                                      ? "Internal note"
                                                      : "Progress"}
                                            </span>

                                            {update.type === "note" ? (
                                                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--warning)]/40 bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]">
                                                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                                                    not for the citizen
                                                </span>
                                            ) : null}

                                            <time
                                                className="font-mono text-[11px] text-[var(--text-subtle)]"
                                                dateTime={update.created_at}
                                            >
                                                {formatWhen(update.created_at)}
                                            </time>

                                            {update.author ? (
                                                <span className="text-[11px] text-[var(--text-subtle)]">
                                                    · {update.author}
                                                </span>
                                            ) : null}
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
                                                alt={
                                                    update.type === "resolution"
                                                        ? "Proof of the finished work"
                                                        : "Photo attached to this update"
                                                }
                                                loading="lazy"
                                                className="mt-2 h-28 rounded-[var(--radius-md)] border border-[var(--glass-border)] object-cover"
                                            />
                                        ) : null}
                                    </li>
                                ))}
                            </ol>
                        )}

                        {!closed && !hasProof ? (
                            <p className="border-t border-[var(--glass-border)] pt-3 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                                Nothing has been closed on this case, and nothing can be until a
                                photograph of the finished work is posted.
                            </p>
                        ) : null}
                    </GlassCard>
                </div>

                <div className="lg:col-span-1">
                    <CaseConsole
                        reportId={view.id}
                        closed={closed}
                        mode={DEMO_MODE ? "demo" : "live"}
                        canWork={canWork}
                        blockedBecause={blockedBecause}
                    />

                    <p className="mt-4 px-1 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                        Status shown here is {statusLabel(view.status)}. The reporter sees the same
                        status on their tracking page, with the official entries from this timeline
                        and none of the internal notes.
                    </p>
                </div>
            </div>
        </div>
    );
}

/**
 * `reports` has no venue column — only lat/lng — and the citizen&apos;s typed
 * location string is discarded rather than persisted. So a live case either has a
 * location or has coordinates, and the coordinates are the more useful of the two
 * to the person who has to walk there.
 */
function locationFromCoordinates(lat?: number, lng?: number): string {
    if (typeof lat !== "number" || typeof lng !== "number") return "Location not recorded";
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * The case could not be read. Two different reasons, one layout, and a way out of
 * both — an officer who lands here needs to know whether to go back or to reload.
 */
function UnreadableCase({
    id,
    reason,
    notFound: isMissing,
}: {
    id: string;
    reason: string;
    notFound: boolean;
}) {
    if (isMissing) notFound();

    return (
        <div className="space-y-5">
            <Link
                href="/officer/queue"
                className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
            >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to the queue
            </Link>

            <GlassCard hover={false} className="space-y-2 py-8">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                    This case could not be loaded
                </p>
                <p className="mx-auto max-w-md px-4 text-xs leading-relaxed text-[var(--text-muted)]">
                    {reason} The complaint is still filed and still in the queue — this is the page
                    failing to read it, not the case disappearing.
                </p>
                <p className="text-center font-mono text-[11px] text-[var(--text-subtle)]">
                    {decodeURIComponent(id).slice(0, 18)}
                </p>
            </GlassCard>
        </div>
    );
}
