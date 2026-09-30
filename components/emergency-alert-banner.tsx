"use client";

import { useState } from "react";
import { Flame, Zap, X, Siren, TriangleAlert, ArrowRight } from "lucide-react";
import type { Report } from "@/lib/types";
import Link from "next/link";

interface EmergencyAlertBannerProps {
    emergencies: Report[];
}

export function EmergencyAlertBanner({ emergencies }: EmergencyAlertBannerProps) {
    const [now] = useState(() => Date.now());
    const [dismissed, setDismissed] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);

    const criticalEmergencies = emergencies.filter((e: Report) => e.severity >= 9);

    if (!criticalEmergencies || criticalEmergencies.length === 0 || dismissed) return null;

    const activeAlert = criticalEmergencies[activeIndex];

    const formatTime = (dateStr: string) => {
        const diff = now - new Date(dateStr).getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 60) return `${mins}m ago`;
        if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
        return `${Math.floor(mins / 1440)}d ago`;
    };

    const renderIcon = (category: string) => {
        const cat = category.toLowerCase();
        const iconProps = { className: "w-5 h-5 sm:w-6 sm:h-6" };

        if (cat.includes('fire') || cat.includes('explosion')) return <Flame {...iconProps} />;
        if (cat.includes('electric') || cat.includes('power')) return <Zap {...iconProps} />;
        if (cat.includes('earthquake') || cat.includes('collapse')) return <TriangleAlert {...iconProps} />;
        return <Siren {...iconProps} />;
    };

    return (
        <div className="relative overflow-hidden rounded-xl border border-[var(--error)]/40 surface-translucent shadow-lg transition-[box-shadow,border-color] hover:border-[var(--error)]/70 group">
            <div className="absolute inset-0 bg-gradient-to-r from-[var(--error)]/10 via-transparent to-[var(--error)]/5 pointer-events-none" />
            <div className="absolute inset-0 rounded-xl ring-1 ring-[var(--error)]/25 animate-pulse pointer-events-none" />

            <div className="relative p-0.5">
                <div className="flex items-stretch">
                    <div className="w-1.5 rounded-l-lg bg-gradient-to-b from-[var(--error)] to-[var(--brand-dark)]" />
                    <div className="flex-1 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4">
                        <div className="flex items-center gap-4 flex-1">
                            <div className="shrink-0 relative">
                                <span className="absolute inset-0 bg-[var(--error-bg)] blur-lg rounded-full animate-pulse" />
                                <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-[var(--error)] to-[var(--brand-dark)] flex items-center justify-center text-[var(--bg-pure)]">
                                    {renderIcon(activeAlert.category)}
                                </div>
                            </div>

                            <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--error-bg)] text-[var(--critical-text)] border border-[var(--error)]/40 tracking-wider uppercase">
                                        Crisis Alert
                                    </span>
                                    <span className="text-[10px] text-[var(--critical-text)] font-mono font-medium">
                                        {formatTime(activeAlert.created_at)}
                                    </span>
                                </div>
                                <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)] mb-1 truncate">
                                    {activeAlert.category}
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] line-clamp-1 sm:line-clamp-2">
                                    {activeAlert.description || "Urgent attention required in this area."}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 sm:pl-4 sm:border-l sm:border-[var(--error)]/25">
                            <Link
                                href={`/report/${activeAlert.id}`}
                                className="btn-primary px-4 py-2 text-xs"
                            >
                                Take Action
                                <ArrowRight className="w-3.5 h-3.5" />
                            </Link>
                            <button
                                onClick={() => setDismissed(true)}
                                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--error-bg)] text-[var(--critical-text)] transition-colors"
                                aria-label="Dismiss alert"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>

                {criticalEmergencies.length > 1 && (
                    <div className="absolute bottom-1 right-4 flex gap-1">
                        {criticalEmergencies.map((_, idx) => (
                            <button
                                key={idx}
                                onClick={() => setActiveIndex(idx)}
                                className={`w-1.5 h-1.5 rounded-full transition-[color,background-color,border-color,opacity] ${activeIndex === idx ? 'bg-[var(--error)] w-3' : 'bg-[var(--glass-border)]'}`}
                                aria-label={`View alert ${idx + 1}`}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
