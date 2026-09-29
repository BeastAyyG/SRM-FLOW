"use client";

import { useState } from "react";

/**
 * A link the reader has to keep.
 *
 * Used for the claim path, which is a bearer credential: anyone holding it can
 * confirm receipt on the claimant's behalf. That is why this component shows
 * the path rather than hiding it behind a "we emailed it to you" message — the
 * app does not email it, and claiming otherwise would leave somebody waiting
 * for a message that will never come.
 */
export function CopyLink({ path, label }: { path: string; label: string }) {
    const [copied, setCopied] = useState(false);
    const [failed, setFailed] = useState(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(path);
            setCopied(true);
            setFailed(false);
        } catch {
            // Clipboard access is blocked in insecure contexts and by some
            // permission policies. The path is on screen either way, so this is
            // a convenience failure, not a lost credential.
            setFailed(true);
            setCopied(false);
        }
    }

    return (
        <div className="space-y-2">
            <code className="block break-all rounded border border-[var(--glass-border)] bg-[var(--bg-deep)] p-3 text-xs text-[var(--text-primary)]">
                {path}
            </code>
            <div className="flex items-center gap-3">
                <button type="button" onClick={copy} className="btn-secondary text-xs">
                    {copied ? "Copied" : label}
                </button>
                {failed ? (
                    <span className="text-[11px] text-[var(--warning)]">
                        Copying is blocked here — select the text above instead.
                    </span>
                ) : null}
            </div>
        </div>
    );
}
