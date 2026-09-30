'use client';

import { useEffect, useState } from "react";
import { getMyAssignments } from "@/app/actions/officer";
import { Report } from "@/lib/types";
import { Loader2, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";

export default function OfficerDashboard() {
    const [assignments, setAssignments] = useState<(Report & { assignment_id: string, assigned_at: string })[]>([]);
    const [loading, setLoading] = useState(true);

    const loadAssignments = async () => {
        const res = await getMyAssignments();
        if (res.ok) {
            setAssignments(res.data);
        }
        setLoading(false);
    };

    useEffect(() => {
        // `loading` is already true at mount and every write inside loadAssignments happens
        // after its await settles, so nothing is set synchronously here. The rule cannot see the
        // await through the call, hence the narrow exception rather than a reshaped component.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        loadAssignments();
    }, []);

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center h-[50vh] gap-4">
                <Loader2 className="h-8 w-8 text-red-500 animate-spin" />
                <p className="text-[var(--text-muted)] font-mono text-sm animate-pulse">SYNCING ASSIGNMENTS...</p>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold uppercase tracking-wide text-white flex items-center gap-2">
                    <span className="w-1.5 h-6 bg-red-600 rounded-sm inline-block"></span>
                    Current Assignments
                </h2>
                <Badge variant="outline" className="border-[var(--glass-border-hover)] text-[var(--text-secondary)] font-mono">
                    {assignments.length} ACTIVE
                </Badge>
            </div>

            {assignments.length === 0 ? (
                <div className="border border-dashed border-[var(--glass-border)] rounded-lg p-12 text-center bg-[var(--bg-deep)]/50">
                    <CheckCircle2 className="h-12 w-12 text-emerald-900/50 mx-auto mb-4" />
                    <h3 className="text-[var(--text-secondary)] font-medium">No Active Assignments</h3>
                    <p className="text-[var(--text-muted)] text-sm mt-2 max-w-xs mx-auto">
                        You have no pending reports. Check nearby reports to claim new work.
                    </p>
                    <Link
                        href="/officer/nearby"
                        className="inline-flex mt-6 items-center justify-center px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded transition-colors"
                    >
                        Find Reports Nearby
                    </Link>
                </div>
            ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {assignments.map((report) => (
                        <Link
                            key={report.assignment_id}
                            href={`/officer/reports/${report.id}`}
                            className="group relative bg-[var(--bg-deep)] border border-[var(--glass-border)] hover:border-red-900/50 rounded-lg p-4 transition-[color,background-color,border-color,transform] hover:bg-[var(--bg-deep)]/80"
                        >
                            <div className="absolute top-4 right-4">
                                <span className={`h-2 w-2 rounded-full absolute top-0 right-0 ${report.priority === 'URGENT' ? 'bg-red-500 animate-ping' :
                                    report.priority === 'HIGH' ? 'bg-orange-500' : 'bg-blue-500'
                                    }`} />
                                <span className={`h-2 w-2 rounded-full ${report.priority === 'URGENT' ? 'bg-red-500' :
                                    report.priority === 'HIGH' ? 'bg-orange-500' : 'bg-blue-500'
                                    }`} />
                            </div>

                            <div className="flex items-start gap-3 mb-3">
                                <div className="p-2 bg-[var(--bg-pure)] rounded border border-[var(--glass-border)]">
                                    <AlertTriangle className="h-5 w-5 text-[var(--text-secondary)]" />
                                </div>
                                <div>
                                    <h3 className="font-semibold text-[var(--text-primary)] line-clamp-1 group-hover:text-red-400 transition-colors">
                                        {report.category}
                                    </h3>
                                    <p className="text-xs text-[var(--text-muted)] font-mono">
                                        ID: {report.id.slice(0, 8)}
                                    </p>
                                </div>
                            </div>

                            <p className="text-sm text-[var(--text-secondary)] line-clamp-2 mb-4 h-10">
                                {report.description}
                            </p>

                            <div className="flex items-center justify-between text-xs border-t border-[var(--glass-border)] pt-3 mt-2">
                                <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                                    <Clock className="h-3.5 w-3.5" />
                                    <span>
                                        {new Date(report.assigned_at).toLocaleDateString()}
                                    </span>
                                </div>
                                <span className="font-mono text-emerald-500">
                                    IN PROGRESS
                                </span>
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}
