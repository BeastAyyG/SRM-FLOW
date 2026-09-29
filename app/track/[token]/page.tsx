import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ArrowLeft, Calendar, EyeOff, MapPin, ShieldCheck } from "lucide-react";
import { DEMO_BANNER, DEMO_MODE } from "@/lib/demo/flags";
import { demoReportByToken, demoUpdates } from "@/lib/demo/store";
import { getReportStatusByToken } from "@/app/actions/track-report";
import { SeverityBadge, StatusBadge } from "@/components/ui/badges";
import { GlassCard } from "@/components/ui/glass-card";
import { ReportLinkCard } from "@/components/track/report-link-card";
import { StatusTimeline } from "./status-timeline";
import { RotateControl } from "@/components/track/rotate-control";
import { formatAge } from "@/lib/display";
import {
    INVALID_MESSAGES,
    parseTrackingToken,
    type PublicReport,
    type PublicUpdate,
} from "@/lib/tracking";

export const dynamic = "force-dynamic";

/**
 * The citizen's status page — one screen, two data sources, one flag.
 *
 * WHAT THIS PAGE IS FOR. Someone filed a complaint without creating an account
 * and was given a capability link. This is what that link shows: status,
 * category, severity, when it was filed, and the officer's official updates.
 * Nothing else, because the link is not a login — anyone holding it can read it,
 * so the page has to be safe to be screenshotted into a group chat. No photo of
 * the reporter's complaint, no free-text description (those routinely name a
 * hostel room), no coordinates, no identity, and no internal notes.
 *
 * DEMO VERSUS LIVE. With DEMO_MODE on, the row comes from the seeded in-memory
 * store and the banner says so; otherwise it comes from `getReportStatusByToken`,
 * which goes through the `report_status_by_token` definer function in 0100. Same
 * render path and same projection below the branch, so a demo can never show a
 * citizen something the live page would withhold — and the credential rules stay
 * each mode's own: live tokens are 40 hex and are shape-gated before any lookup,
 * demo codes are the seeded `TRK-…` form. Unknown, revoked and malformed all
 * arrive at the same 404 (./not-found.tsx); no answer is partial.
 *
 * `params` is awaited — Next 16 hands dynamic segments as a Promise, and reading
 * it synchronously is the bug this route is required not to have.
 */

type ViewModel = {
    report: PublicReport;
    updates: PublicUpdate[];
    /** The code as the viewer presented it, for the reference line. */
    reference: string;
};

/** Narrow a seeded Report through the same projection the live path uses. */
function demoView(raw: string): ViewModel | null {
    const report = demoReportByToken(raw);
    if (!report) return null;

    return {
        report: {
            id: report.id,
            status: report.status,
            category: report.category,
            severity: report.severity,
            created_at: report.created_at,
        },
        // publicOnly = true: the demo store's notes must not reach a citizen page
        // either, or the demo would be demonstrating the very leak 0100 closes.
        updates: demoUpdates(report.id, true).map((update) => ({
            description: update.description ?? "",
            image_url: update.image_url ?? null,
            created_at: update.created_at,
        })),
        reference: raw.trim().toUpperCase(),
    };
}

async function liveView(token: string): Promise<{ view: ViewModel | null; unavailable: boolean }> {
    const result = await getReportStatusByToken(token);

    if (result.ok) {
        return {
            view: {
                report: result.report,
                updates: result.updates,
                reference: token.slice(0, 12) + "…",
            },
            unavailable: false,
        };
    }

    // A service failure is told apart from a bad credential, and said out loud
    // as a service failure. Everything else is one indistinguishable 404.
    if (result.reason !== "unavailable") notFound();

    return { view: null, unavailable: true };
}

export default async function TrackStatusPage({
    params,
}: {
    params: Promise<{ token: string }>;
}) {
    const { token } = await params;
    const raw = decodeURIComponent(token);

    /* ------------------------------------------------------------ demo path */

    if (DEMO_MODE) {
        const view = demoView(raw);
        if (!view) notFound();

        return (
            <TrackShell view={view} demo>
                <DemoCodeNote />
            </TrackShell>
        );
    }

    /* ------------------------------------------------------------ live path */

    // Refused on shape, before a lookup: a report id typed or pasted here never
    // reaches the table, so this endpoint cannot be walked complaint by
    // complaint. See lib/tracking.ts for why the token is 40 hex and not 32.
    const parsed = parseTrackingToken(raw);

    if (!parsed.ok) {
        if (parsed.reason === "empty") notFound();

        const message = INVALID_MESSAGES[parsed.reason];
        return (
            <TrackShell view={null} demo={false}>
                <GlassCard hover={false} className="space-y-2 py-6">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                        That is not a tracking code
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">{message}</p>
                </GlassCard>
            </TrackShell>
        );
    }

    const { view, unavailable } = await liveView(parsed.token);

    if (unavailable) {
        return (
            <TrackShell view={null} demo={false}>
                <GlassCard hover={false} className="space-y-2 py-8 text-center">
                    <p className="text-sm text-[var(--text-primary)]">
                        The status service is not reachable
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        Nothing about your report changed and your code has not been cancelled —
                        try again in a moment.
                    </p>
                </GlassCard>
            </TrackShell>
        );
    }

    if (!view) notFound();

    return (
        <TrackShell view={view} demo={false}>
            {/* The link, the warning and the escape hatch, on the one screen where
                the reader is provably holding it. This is also the surface the
                post-submit card is meant for — see HANDOFF-PATCHES.md §9 for why
                nothing can hand a reporter their code at filing time yet. */}
            <ReportLinkCard token={parsed.token} origin={await requestOrigin()} />
            <section className="glass-card-static space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    If this link got out
                </h2>
                <RotateControl token={parsed.token} />
            </section>
        </TrackShell>
    );
}

/**
 * The absolute prefix for a shareable URL, from the request rather than from
 * config. A hard-coded host would print a link that is wrong on every preview
 * deployment, and a reporter's proof has to be a link that works.
 */
async function requestOrigin(): Promise<string | undefined> {
    try {
        const head = await headers();
        const host = head.get("x-forwarded-host") ?? head.get("host");
        if (!host) return undefined;
        const proto = head.get("x-forwarded-proto") ?? "https";
        return `${proto}://${host}`;
    } catch {
        // `headers()` is unavailable outside a request scope (a static render, or
        // a test). The relative path still copies and still works.
        return undefined;
    }
}

/* ------------------------------------------------------------------ render */

/**
 * The one render. Everything below the data source is shared, which is what
 * makes "both paths, one flag" mean the same product rather than two demos.
 */
function TrackShell({
    view,
    demo,
    children,
}: {
    view: ViewModel | null;
    demo: boolean;
    children?: React.ReactNode;
}) {
    return (
        <div className="mx-auto max-w-2xl space-y-4 px-4 py-10">
            <div className="flex items-center justify-between gap-3">
                <Link
                    href="/track"
                    className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
                >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Check another code
                </Link>
                {demo ? (
                    <span
                        role="status"
                        className="rounded-full border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
                    >
                        {DEMO_BANNER}
                    </span>
                ) : null}
            </div>

            {view ? (
                <>
                    <GlassCard hover={false} className="space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-subtle)]">
                                    Complaint status
                                </p>
                                <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                                    {view.report.category}
                                </h1>
                                <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                                    Filed {formatAge(view.report.created_at)}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <SeverityBadge severity={view.report.severity} size="sm" />
                                <StatusBadge
                                    status={
                                        view.report.status as
                                            | "OPEN"
                                            | "IN_PROGRESS"
                                            | "RESOLVED"
                                    }
                                    size="sm"
                                />
                            </div>
                        </div>

                        <dl className="grid grid-cols-2 gap-3 text-xs">
                            <div className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] p-3">
                                <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--text-subtle)]">
                                    Location
                                </dt>
                                <dd className="mt-1 flex items-center gap-1.5 text-[var(--text-secondary)]">
                                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    {/* Named area only. The coordinates behind a report
                                        are never projected onto a bearer-token page. */}
                                    On campus
                                </dd>
                            </div>
                            <div className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] p-3">
                                <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--text-subtle)]">
                                    Your code
                                </dt>
                                <dd className="mt-1 break-all font-mono text-[11px] text-[var(--text-secondary)]">
                                    {view.reference}
                                </dd>
                            </div>
                        </dl>

                        <div className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-elevated)] p-3">
                            <ShieldCheck
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cta)]"
                                aria-hidden="true"
                            />
                            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                                Your photo, your description, your exact location and your name are
                                not on this page, and are not what this link opens. It shows status
                                and official updates — that is all a code grants, and all anyone you
                                forward it to will get.
                            </p>
                        </div>
                    </GlassCard>

                    <StatusTimeline updates={view.updates} />
                </>
            ) : null}

            {children}

            <p className="px-1 text-center text-[11px] leading-relaxed text-[var(--text-subtle)]">
                Lost the link? There is no recovery for a capability code — it is not tied to an
                account, which is exactly what keeps it from being one.{" "}
                <Link
                    href="/"
                    className="underline underline-offset-4 hover:text-[var(--text-muted)]"
                >
                    Back to the campus feed
                </Link>
            </p>
        </div>
    );
}

/** Honest about what a demo cannot do, rather than faking the button. */
function DemoCodeNote() {
    return (
        <section className="glass-card-static space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                This link
            </h2>
            <p className="flex items-start gap-2 text-xs leading-relaxed text-[var(--text-muted)]">
                <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Replacing a code needs the live database, and demo codes are fixed — so there is
                nothing to revoke here. On the real app this retires the code you are holding and
                issues a new one in one step.
            </p>
        </section>
    );
}
