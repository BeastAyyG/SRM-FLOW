'use client';

import { useCallback, useEffect, useState } from "react";
import {
    claimReport,
    getCampusReportsForOfficer,
    getNearbyReportsForOfficer,
} from "@/app/actions/officer";
import { Report } from "@/lib/types";
import { Loader2, MapPin, Navigation, Locate } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/** What the current list means: a radius around the officer, or the whole campus. */
type Scope = "nearby" | "campus";

export default function NearbyReportsPage() {
    const [reports, setReports] = useState<Report[]>([]);
    const [loading, setLoading] = useState(true);
    const [location, setLocation] = useState<{ lat: number, lng: number } | null>(null);
    const [scope, setScope] = useState<Scope>("campus");
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    const apply = (res: Awaited<ReturnType<typeof getNearbyReportsForOfficer>>, nextScope: Scope) => {
        setScope(nextScope);
        if (res.ok) {
            setReports(res.data);
            setError(null);
        } else {
            // A refused query used to render as "No active reports found in your sector", which
            // told the officer the campus was quiet when the read had simply failed.
            setReports([]);
            setError(res.error);
        }
    };

    // The mount path never sets state synchronously: `loading` starts true, so the loaders
    // only ever write state after their await settles. Interactive reloads raise the spinner
    // themselves, which is where a synchronous state change actually belongs.
    const loadNearby = useCallback(async (lat: number, lng: number) => {
        apply(await getNearbyReportsForOfficer(lat, lng, 5), "nearby"); // 5km default
        setLoading(false);
    }, []);

    const loadCampusWide = useCallback(async () => {
        apply(await getCampusReportsForOfficer(), "campus");
        setLoading(false);
    }, []);

    const requestLocation = useCallback(() => {
        if (!("geolocation" in navigator)) {
            // No GPS API at all: the campus-wide list is the only honest answer.
            void loadCampusWide();
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
                void loadNearby(pos.coords.latitude, pos.coords.longitude);
            },
            // Denial used to be a dead end — a full-screen permission panel with one retry
            // button and no complaints listed, for an officer who is already standing on the
            // campus. Every open report is listed instead, ordered by severity.
            (err) => {
                console.error("GPS Error", err);
                void loadCampusWide();
            }
        );
    }, [loadCampusWide, loadNearby]);

    useEffect(() => {
        // Every state write below the mount boundary lands either in a geolocation callback or
        // after an `await` settles — `loading` is already true at mount, so the effect body
        // itself writes nothing. The rule cannot see the async boundary through the callback,
        // hence the narrow exception rather than a reshaped component.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        requestLocation();
    }, [requestLocation]);

    // Per-row claim outcome, rendered on the row it belongs to. An alert() here paused the whole
    // list and spoke about the action from outside the page; the cause and its feedback now share
    // a place and a frame.
    const [claiming, setClaiming] = useState<{ id: string; failed: string | null } | null>(null);

    const handleClaim = async (id: string, e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();

        setClaiming({ id, failed: null });
        const res = await claimReport(id);
        if (res.ok) {
            setClaiming(null);
            router.push(`/officer`);
        } else {
            setClaiming({ id, failed: res.error || "Could not claim this report. It is still unassigned." });
        }
    };

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center h-[50vh] gap-4">
                <Loader2 className="h-8 w-8 text-[var(--brand)] animate-spin" />
                <p className="text-[var(--text-muted)] font-mono text-sm animate-pulse">Scanning Sector...</p>
            </div>
        );
    }

    const campusWide = scope === "campus";
    const reload = () => {
        setLoading(true);
        if (campusWide) void loadCampusWide();
        else if (location) void loadNearby(location.lat, location.lng);
    };
    const retryAccess = () => {
        setLoading(true);
        requestLocation();
    };

    return (
        <div className="space-y-6">
            {campusWide && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[var(--warning-bg)] border border-[var(--warning)]/50 rounded-lg px-4 py-3">
                    <div className="flex items-start gap-3">
                        <MapPin className="h-5 w-5 text-[var(--warning-text)] shrink-0 mt-0.5" />
                        <div>
                            <p className="text-sm font-bold text-[var(--warning-text)]">
                                Location unavailable — showing every open complaint on campus
                            </p>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                Nearest-first ordering needs GPS permission. This list is ordered
                                by severity instead, so nothing is hidden.
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={retryAccess}
                        className="shrink-0 px-3 py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] rounded text-xs font-medium transition-colors"
                    >
                        Retry Access
                    </button>
                </div>
            )}

            {error && (
                <div
                    role="alert"
                    className="bg-[var(--error-bg)] border border-[var(--error)]/50 rounded-lg px-4 py-3 flex items-center justify-between gap-3"
                >
                    <p className="text-sm text-[var(--critical-text)]">{error}</p>
                    <button
                        onClick={reload}
                        className="shrink-0 px-3 py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] rounded text-xs font-medium transition-colors"
                    >
                        Try again
                    </button>
                </div>
            )}

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-xl font-bold uppercase tracking-wide text-white flex items-center gap-2">
                        <Locate className="h-5 w-5 text-[var(--brand)]" />
                        {campusWide ? "All Open Reports" : "Nearby Reports"}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] font-mono mt-1">
                        {campusWide
                            ? "SCOPE: CAMPUS // ORDER: SEVERITY, THEN AGE"
                            : `SCAN_RADIUS: 5KM // LAT: ${location?.lat.toFixed(4)} LNG: ${location?.lng.toFixed(4)}`}
                    </p>
                </div>

                <button
                    onClick={reload}
                    className="self-start px-3 py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs font-mono text-[var(--text-secondary)] rounded border border-[var(--glass-border)] flex items-center gap-2"
                >
                    <Loader2 className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                    {campusWide ? 'REFRESH LIST' : 'REFRESH SCAN'}
                </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {reports.length === 0 ? (
                    <div className="col-span-full text-center py-12 text-[var(--text-muted)]">
                        {campusWide
                            ? "No open reports anywhere on campus."
                            : "No active reports found in your sector (5km radius)."}
                    </div>
                ) : (
                    reports.map((report) => (
                        <div
                            key={report.id}
                            className="bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-lg p-4 flex flex-col"
                        >
                            <div className="flex justify-between items-start mb-3">
                                <h3 className="font-bold text-[var(--text-primary)]">{report.category}</h3>
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono uppercase border ${report.severity > 7 ? 'bg-[var(--error-bg)] text-[var(--critical-text)] border-[var(--error)]/50' :
                                    report.severity > 4 ? 'bg-[var(--warning-bg)] text-[var(--warning-text)] border-[var(--warning)]/50' :
                                        'bg-[var(--info-bg)] text-[var(--info-text)] border-[var(--info)]/50'
                                    }`}>
                                    Sev: {report.severity}
                                </span>
                            </div>

                            <p className="text-sm text-[var(--text-subtle)] line-clamp-3 mb-4 flex-grow">
                                {report.description}
                            </p>

                            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] mb-4 font-mono">
                                <Navigation className="h-3 w-3" />
                                {`${report.lat.toFixed(4)}, ${report.lng.toFixed(4)}`}
                            </div>

                            <div className="grid grid-cols-2 gap-2 mt-auto">
                                <Link
                                    href={`/officer/reports/${report.id}`}
                                    className="px-3 py-2 bg-[var(--bg-pure)] hover:bg-[var(--bg-deep)] text-[var(--text-secondary)] text-xs font-medium rounded text-center border border-[var(--glass-border)] transition-colors"
                                >
                                    View Details
                                </Link>
                                <button
                                    onClick={(e) => handleClaim(report.id, e)}
                                    disabled={claiming !== null}
                                    className="btn-primary px-3 py-2 text-xs uppercase tracking-wider disabled:opacity-50"
                                >
                                    {claiming?.id === report.id && !claiming.failed ? "Claiming..." : "Claim Task"}
                                </button>
                            </div>
                            {claiming?.id === report.id && claiming.failed ? (
                                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-[var(--critical-text)]">
                                    {claiming.failed}
                                </p>
                            ) : null}
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
