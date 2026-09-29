"use client";

import { useState } from "react";
import { flagItem } from "@/app/actions/lost-found/flag";
import { AUTO_FLAG_THRESHOLD } from "@/lib/lost-found/types";

/**
 * Report a listing.
 *
 * Three distinct reports hide a listing — see lf_auto_flag() in 0102. That
 * threshold is surfaced to the reader rather than hidden, because a moderation
 * system nobody can see the rules of reads as arbitrary.
 *
 * There is no un-flag button and that is deliberate: restoring a listing is an
 * officer action. A button anyone can press to undo three other people's
 * reports is not moderation.
 */
export function FlagButton({ itemToken }: { itemToken: string }) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [done, setDone] = useState(false);

    async function report() {
        setBusy(true);
        setMessage(null);

        const result = await flagItem(itemToken);

        if (!result.ok) {
            setMessage(result.error);
            setBusy(false);
            return;
        }

        setDone(true);
        setMessage(
            result.data.justFlagged
                ? `Reported. This was the ${AUTO_FLAG_THRESHOLD}rd report, so the listing is now hidden.`
                : "Reported. Thanks.",
        );
        setBusy(false);
    }

    return (
        <div className="space-y-1">
            <button
                type="button"
                onClick={report}
                disabled={busy || done}
                className="btn-ghost text-xs disabled:opacity-60"
            >
                {done ? "Reported" : busy ? "Reporting…" : "Report this listing"}
            </button>
            {message ? (
                <p className="text-[11px] text-[var(--text-muted)]">{message}</p>
            ) : null}
        </div>
    );
}
