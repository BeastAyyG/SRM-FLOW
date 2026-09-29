import { Loader2 } from "lucide-react";

/**
 * The route-segment loading state, once instead of per-page.
 *
 * `loading.tsx` files are the only part of an officer route that renders before
 * data arrives, so they set the tone: `animate-spin` is a fixed-duration keyframe,
 * which is fine here because nothing on screen is touchable while it runs — it is
 * replaced the moment the segment resolves. Under `prefers-reduced-motion` the
 * global rule in app/globals.css stops it, leaving the words, which are the part
 * that actually orient the reader.
 */
export function LoadingPlate({ label }: { label: string }) {
    return (
        <div
            className="flex h-[50vh] flex-col items-center justify-center gap-3"
            role="status"
            aria-live="polite"
        >
            <Loader2 className="h-7 w-7 animate-spin text-[var(--brand-light)]" aria-hidden="true" />
            <p className="font-mono text-xs uppercase tracking-[0.12em] text-[var(--text-subtle)]">
                {label}
            </p>
        </div>
    );
}
