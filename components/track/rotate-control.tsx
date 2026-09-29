"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { revokeTrackingToken } from "@/app/actions/revoke-tracking-token";
import { trackPath } from "@/lib/tracking";

/**
 * "This link got out. Replace it."
 *
 * Offered on the status page because that is the moment a reporter notices the
 * cost of a bearer link — they are looking at it. Presenting the current token is
 * the only authorisation there is (see app/actions/revoke-tracking-token.ts for
 * why the holder is the right party), the old code stops answering in the same
 * call, and the page moves to the new address so nobody is left on a dead link.
 *
 * Feedback is on pointer-down, not on arrival: the button commits visually
 * immediately, then shows its own busy state. Nothing here claims success until
 * the action returns one.
 */
export function RotateControl({ token }: { token: string }) {
    const router = useRouter();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function rotate() {
        setBusy(true);
        setError(null);

        const result = await revokeTrackingToken(token);
        setBusy(false);

        if (!result.ok) {
            setError(result.detail);
            return;
        }

        router.push(trackPath(result.token));
    }

    return (
        <div className="space-y-2">
            <button
                type="button"
                onClick={rotate}
                disabled={busy}
                className="btn-secondary w-full text-xs transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-60"
            >
                {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {busy ? "Replacing…" : "This link leaked — give me a new code"}
            </button>

            {error ? (
                <p role="alert" className="text-xs leading-relaxed text-[var(--error)]">
                    {error}
                </p>
            ) : (
                <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                    Your old code stops working the moment you press this. Nothing you filed
                    changes — only the link.
                </p>
            )}
        </div>
    );
}
