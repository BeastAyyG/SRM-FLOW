"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowBigUp, Share2, Loader2, Link as LinkIcon, Download, CheckCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import {
    SHARE_CARD_HEIGHT,
    SHARE_CARD_WIDTH,
    drawShareCard,
} from "@/lib/share-card";
import { upvoteReportAction } from "@/app/actions/upvote";
import type { ActionErrorCode } from "@/lib/action-result";

interface UpvoteButtonProps {
    count: number;
    reportId: string;
}

export function UpvoteButton({ count: initialCount, reportId }: UpvoteButtonProps) {
    const [count, setCount] = useState(initialCount);
    const [hasUpvoted, setHasUpvoted] = useState(false);
    const [isAnimating, setIsAnimating] = useState(false);
    const [isBusy, setIsBusy] = useState(false);
    const [failure, setFailure] = useState<{ code: ActionErrorCode; message: string } | null>(null);

    const handleUpvote = async () => {
        // A second tap used to decrement the local counter, which taught citizens that
        // "Me Too!" was withdrawable. It is not: 0011 records one vote per person, so the
        // only honest second tap is no tap.
        if (isBusy || hasUpvoted) return;

        setIsBusy(true);
        setFailure(null);

        const result = await upvoteReportAction(reportId);
        setIsBusy(false);

        if (!result.ok) {
            setFailure({ code: result.code, message: result.error });
            return;
        }

        // The number the database holds, not a local guess at it.
        setCount(result.data.upvotes);
        setHasUpvoted(true);
        setIsAnimating(true);
        setTimeout(() => setIsAnimating(false), 500);
    };

    return (
        <div className="flex flex-col items-start gap-1">
            <button
                onClick={handleUpvote}
                disabled={isBusy}
                aria-pressed={hasUpvoted}
                className={cn(
                    "flex items-center gap-1 px-3 py-1.5 rounded-full transition-[color,background-color,border-color,transform,opacity,box-shadow] active:scale-95 group relative overflow-hidden disabled:opacity-60",
                    hasUpvoted
                        ? "bg-orange-500/10 text-orange-600 border border-orange-500/20"
                        : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                )}
            >
                <ArrowBigUp
                    className={cn(
                        "w-5 h-5 transition-transform",
                        hasUpvoted && "fill-current",
                        isAnimating && "animate-bounce"
                    )}
                />
                <span className="font-bold text-sm">{count}</span>
                {hasUpvoted && (
                    <span className="text-xs ml-1 font-medium hidden sm:inline">Me Too!</span>
                )}

                {/* Particle effect simulation for click */}
                {isAnimating && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <div className="w-10 h-10 bg-orange-500/20 rounded-full animate-ping"></div>
                    </div>
                )}
            </button>

            {failure && (
                <span className="text-[10px] text-orange-600">
                    {failure.code === "unauthenticated" ? (
                        <Link href="/login" className="underline">
                            Sign in to second this
                        </Link>
                    ) : (
                        failure.message
                    )}
                </span>
            )}
        </div>
    );
}

interface ShareButtonProps {
    reportId: string;
    category: string;
    description: string;
    location?: string;
    status: string;
    severity: number;
    reportedAt: string;
}

type CardState = "idle" | "working" | "done" | "failed";

export function ShareButton({
    reportId,
    category,
    description,
    location,
    status,
    severity,
    reportedAt,
}: ShareButtonProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [cardState, setCardState] = useState<CardState>("idle");
    const [linkState, setLinkState] = useState<"idle" | "copied" | "failed">("idle");

    const shareUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/report/${reportId}`;

    async function handleCopyLink() {
        try {
            await navigator.clipboard.writeText(shareUrl);
            setLinkState("copied");
        } catch {
            // Clipboard is permission-gated and fails silently in a plain click on some
            // browsers, which used to leave the user believing a link had been copied.
            setLinkState("failed");
        }
        setTimeout(() => setLinkState("idle"), 2500);
    }

    async function generateStoryCard() {
        setCardState("working");
        try {
            const canvas = document.createElement("canvas");
            canvas.width = SHARE_CARD_WIDTH;
            canvas.height = SHARE_CARD_HEIGHT;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("canvas unavailable");

            drawShareCard(ctx, {
                category,
                description,
                location: location ?? "",
                status,
                severity,
                url: shareUrl.replace(/^https?:\/\//, ""),
                reportedAt,
            });

            const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, "image/png")
            );
            if (!blob) throw new Error("encode failed");

            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `srm-flow-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
            link.click();
            // Releasing the object URL on the next tick keeps the download from being
            // revoked before the browser has started it.
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            setCardState("done");
        } catch {
            setCardState("failed");
        }
        setTimeout(() => setCardState("idle"), 3000);
    }

    return (
        <div className="relative">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
                aria-label="Share report"
            >
                <Share2 className="w-4 h-4" />
                <span className="text-xs font-medium">Share</span>
            </button>

            {isOpen && (
                <>
                    <div
                        className="fixed inset-0 z-40"
                        onClick={() => setIsOpen(false)}
                    />
                    <div className="absolute right-0 bottom-full mb-2 z-50 w-64 bg-[var(--bg-surface)] border border-[var(--glass-border)] rounded-xl shadow-xl p-3 animate-in fade-in slide-in-from-bottom-2">
                        <h4 className="text-sm font-semibold mb-3 px-1">Share this Report</h4>

                        <div className="space-y-2">
                            <button
                                onClick={handleCopyLink}
                                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors text-left text-sm"
                            >
                                {linkState === "copied" ? <CheckCircle className="w-4 h-4 text-[var(--success)]" /> : <LinkIcon className="w-4 h-4" />}
                                {linkState === "copied"
                                    ? "Link copied"
                                    : linkState === "failed"
                                        ? "Copy blocked — select and copy the address manually"
                                        : "Copy link"}
                            </button>

                            <button
                                onClick={generateStoryCard}
                                disabled={cardState === "working"}
                                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors text-left text-sm disabled:opacity-60"
                            >
                                {cardState === "working" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                                {cardState === "working"
                                    ? "Drawing the card…"
                                    : cardState === "done"
                                        ? "Saved — check your downloads"
                                        : cardState === "failed"
                                            ? "Could not draw the card — try again"
                                            : "Generate story card"}
                            </button>

                            <button
                                onClick={() => {
                                    window.open(`https://wa.me/?text=Check out this issue on SRM FLOW: ${shareUrl}`, "_blank");
                                }}
                                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-green-500/10 hover:text-green-500 transition-colors text-left text-sm"
                            >
                                <Share2 className="w-4 h-4" />
                                Share to WhatsApp
                            </button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
