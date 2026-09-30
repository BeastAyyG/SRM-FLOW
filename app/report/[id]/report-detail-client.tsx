"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, MapPin, Clock, MessageCircle, Send, AlertTriangle } from "lucide-react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { Report } from "@/lib/types";
import { useAuth } from "@/lib/auth-context";
import { addCommentAction, type Comment } from "@/app/actions/comments";

interface ReportDetailClientProps {
    report: Report;
    initialComments: Comment[];
    /** Demo mode has no database to post to, so the thread becomes read-only. */
    mode?: "live" | "demo";
    /** Pre-read official updates — supplied in demo mode instead of fetching. */
    initialUpdates?: ReportUpdate[];
}

import { getPublicReportUpdates } from "@/app/actions/get-updates";
import type { ReportUpdate } from "@/lib/types";
import { useEffect } from "react";
import { ShieldCheck } from "lucide-react";

function OfficialUpdatesTimeline({
    reportId,
    initialUpdates,
}: {
    reportId: string;
    initialUpdates?: ReportUpdate[];
}) {
    // A pre-read timeline (demo mode) needs no fetch, and fetching would ask a database that
    // is not there. Both cases therefore start from the value they already have.
    const preloaded = initialUpdates !== undefined;
    const [updates, setPreloadedUpdates] = useState<ReportUpdate[]>(initialUpdates ?? []);
    const [loading, setLoading] = useState(!preloaded);

    useEffect(() => {
        if (preloaded) return;

        const fetchUpdates = async () => {
            const res = await getPublicReportUpdates(reportId);
            if (res.ok) {
                setPreloadedUpdates(res.data);
            }
            setLoading(false);
        };
        fetchUpdates();
    }, [reportId, preloaded]);

    if (loading) return <div className="animate-pulse h-20 bg-[var(--bg-surface)] rounded-2xl mb-6"></div>;
    if (updates.length === 0) return null; // Hide if no updates

    return (
        <div className="bg-[var(--info-bg)] rounded-2xl p-5 shadow-sm border border-[var(--glass-border)] mb-6">
            <h3 className="font-bold text-lg mb-4 flex items-center gap-2 text-[var(--text-primary)]">
                <ShieldCheck className="w-5 h-5 text-blue-600" />
                Official Response
            </h3>

            <div className="relative border-l-2 border-blue-200 dark:border-blue-800 ml-3 space-y-6 pl-6 py-2">
                {updates.map((update) => (
                    <div key={update.id} className="relative">
                        <span className={`absolute -left-[31px] top-0 h-4 w-4 rounded-full border-2 border-white dark:border-[var(--glass-border)] ${update.type === 'resolution' ? 'bg-[var(--success)]' : 'bg-[var(--info)]'
                            }`} />

                        <div className="flex items-center justify-between mb-1">
                            <span className="text-sm font-bold text-[var(--text-secondary)]">
                                {update.officer_name || "Official"}
                            </span>
                            <span className="text-xs text-[var(--text-subtle)] font-mono">
                                {new Date(update.created_at).toLocaleDateString()}
                            </span>
                        </div>

                        <div className="bg-white dark:bg-[var(--bg-surface)] p-3 rounded-lg border border-blue-100 dark:border-[var(--glass-border)] text-sm text-[var(--text-subtle)] dark:text-[var(--text-secondary)]">
                            <div className="flex items-center gap-2 mb-1">
                                {update.type === 'resolution' ? (
                                    <span className="text-[10px] font-bold bg-[var(--success-bg)] text-[var(--success)] px-1.5 py-0.5 rounded uppercase">
                                        Resolved
                                    </span>
                                ) : (
                                    <span className="text-[10px] font-bold bg-[var(--info-bg)] text-[var(--info)] px-1.5 py-0.5 rounded uppercase">
                                        Update
                                    </span>
                                )}
                            </div>
                            {update.description}

                            {update.image_url && (
                                <div className="mt-2 rounded-lg overflow-hidden border border-[var(--glass-border)] bg-[var(--bg-surface)]">
                                    {/* The proof photo is what closes a ticket, so it has to be
                                        visible: this rendered a grey "[ Evidence Photo ]" box and
                                        discarded image_url even after F4 started storing it. */}
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={update.image_url}
                                        alt={`Proof for ${update.type} update`}
                                        className="w-full max-h-64 object-cover"
                                        loading="lazy"
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

export default function ReportDetailClient({
    report,
    initialComments,
    mode = "live",
    initialUpdates,
}: ReportDetailClientProps) {
    const router = useRouter(); // ... rest of the component
    const { user, loading: authLoading } = useAuth();
    const [comments, setComments] = useState<Comment[]>(initialComments);
    const [newComment, setNewComment] = useState("");
    const [commentError, setCommentError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleSubmitComment = async () => {
        const content = newComment.trim();
        if (!content) return;

        setIsSubmitting(true);
        setCommentError(null);

        const formData = new FormData();
        formData.append("reportId", report.id);
        formData.append("content", content);

        const result = await addCommentAction(formData);
        setIsSubmitting(false);

        if (!result.ok) {
            setCommentError(result.error);
            return;
        }

        // The stored row, not a locally invented one: the previous version appended a
        // fabricated id and user_id "anonymous" and so displayed an attribution the database
        // never held.
        setComments((prev) => [...prev, result.data]);
        setNewComment("");
    };

    const severityColor = report.severity > 7 ? "text-[var(--brand)]" : report.severity > 4 ? "text-[var(--warning)]" : "text-[var(--success)]";
    const statusColor = {
        OPEN: "bg-[var(--warning-bg)] text-[var(--warning)]",
        IN_PROGRESS: "bg-[var(--info-bg)] text-[var(--info)]",
        RESOLVED: "bg-[var(--success-bg)] text-[var(--success)]"
    }[report.status] || "bg-[var(--bg-elevated)] text-[var(--text-secondary)]";

    return (
        <div className="min-h-screen bg-[var(--bg-pure)]">
            {/* Header */}
            <header className="sticky top-0 z-50 bg-white/80 dark:bg-[var(--bg-deep)]/80 backdrop-blur-xl border-b border-[var(--glass-border)] dark:border-[var(--glass-border)]">
                <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
                    <button
                        onClick={() => router.back()}
                        className="p-2 hover:bg-[var(--bg-hover)] rounded-full transition-colors"
                    >
                        <ArrowLeft className="w-5 h-5" />
                    </button>
                    <h1 className="font-semibold text-lg">Report Details</h1>
                </div>
            </header>

            <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
                {/* Image */}
                {report.image_url && (
                    <div className="relative aspect-video rounded-2xl overflow-hidden bg-[var(--bg-elevated)] dark:bg-[var(--bg-surface)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={report.image_url}
                            alt={report.category}
                            className="w-full h-full object-cover"
                        />
                        <div className={cn(
                            "absolute top-3 right-3 px-3 py-1 rounded-full text-sm font-medium",
                            statusColor
                        )}>
                            {report.status.replace("_", " ")}
                        </div>
                    </div>
                )}

                {/* Details Card */}
                <div className="bg-[var(--bg-surface)] rounded-2xl p-5 shadow-sm border border-[var(--glass-border)]">
                    <div className="flex items-start justify-between mb-4">
                        <div>
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-[var(--bg-surface)] dark:bg-[var(--bg-surface)] rounded-full text-sm font-medium mb-2">
                                <AlertTriangle className="w-4 h-4" />
                                {report.category}
                            </span>
                            <h2 className="text-xl font-bold mt-2">{report.description || "No description"}</h2>
                        </div>
                        <div className={cn("text-2xl font-bold", severityColor)}>
                            {report.severity}/10
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-4 text-sm text-[var(--text-muted)]">
                        <span className="flex items-center gap-1.5">
                            <MapPin className="w-4 h-4" />
                            {report.lat.toFixed(4)}, {report.lng.toFixed(4)}
                        </span>
                        <span className="flex items-center gap-1.5">
                            <Clock className="w-4 h-4" />
                            {new Date(report.created_at).toLocaleDateString()}
                        </span>
                        <span className="flex items-center gap-1.5">
                            <MessageCircle className="w-4 h-4" />
                            {comments.length} comments
                        </span>
                    </div>
                </div>

                {/* Official Response Timeline - NEW SECTION */}
                <OfficialUpdatesTimeline reportId={report.id} initialUpdates={initialUpdates} />

                {/* Comments Section */}
                <div className="bg-[var(--bg-surface)] rounded-2xl p-5 shadow-sm border border-[var(--glass-border)]">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-semibold text-lg flex items-center gap-2">
                            <MessageCircle className="w-5 h-5" />
                            Comments ({comments.length})
                        </h3>
                    </div>

                    {/* Comment List */}
                    <div className="space-y-4 mb-6">
                        {comments.length === 0 ? (
                            <p className="text-[var(--text-muted)] text-center py-8">No comments yet. Be the first!</p>
                        ) : (
                            comments.map((comment) => (
                                <div key={comment.id} className="p-4 bg-[var(--bg-surface)] dark:bg-[var(--bg-surface)] rounded-xl">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="font-medium text-sm">{comment.user_name}</span>
                                        <span className="text-xs text-[var(--text-subtle)]">
                                            {new Date(comment.created_at).toLocaleString()}
                                        </span>
                                    </div>
                                    <p className="text-[var(--text-secondary)]">{comment.content}</p>
                                </div>
                            ))
                        )}
                    </div>

                    {/* Add Comment Form */}
                    <div className="border-t border-[var(--glass-border)] pt-4">
                        {commentError && (
                            <p
                                role="alert"
                                className="mb-3 text-sm text-red-600 dark:text-red-400"
                            >
                                {commentError}
                            </p>
                        )}

                        {mode === "demo" ? (
                            <p className="text-center text-sm text-[var(--text-muted)] py-2">
                                Comments need the live database, so this thread is read-only in
                                the demo.
                            </p>
                        ) : !authLoading && !user ? (
                            <div className="text-center py-2">
                                <p className="text-[var(--text-muted)] text-sm mb-3">
                                    Sign in to comment — your name comes from your profile, so a
                                    comment cannot be posted as someone else.
                                </p>
                                <Link
                                    href="/login"
                                    className="inline-flex px-4 py-2 rounded-lg bg-[var(--brand)] text-white text-sm font-medium"
                                >
                                    Sign in
                                </Link>
                            </div>
                        ) : (
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    placeholder="Write a comment..."
                                    value={newComment}
                                    onChange={(e) => setNewComment(e.target.value)}
                                    onKeyDown={(e) => e.key === "Enter" && handleSubmitComment()}
                                    className="flex-1 px-4 py-3 rounded-xl border border-[var(--glass-border)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface)] focus:ring-2 focus:ring-[var(--brand)] outline-none"
                                />
                                <button
                                    onClick={handleSubmitComment}
                                    disabled={isSubmitting || !newComment.trim()}
                                    className="px-4 py-3 bg-[var(--brand)] hover:opacity-90 disabled:opacity-50 text-white rounded-xl transition-colors"
                                >
                                    <Send className="w-5 h-5" />
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </main>
        </div>
    );
}
