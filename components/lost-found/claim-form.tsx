"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { openClaim } from "@/app/actions/lost-found/claim";

/**
 * The claimant's opening move.
 *
 * This submits ONE half of the handover and closes nothing. The item moves to
 * claim_pending and the finder still has to confirm they handed it over. The form
 * says so, because the single worst outcome for this module is someone believing
 * that filing this form got their property back.
 *
 * The proof answer is free text and is not a password. It is the start of a
 * conversation between two people, not a check the app can score — the app has no
 * way to know what is in somebody's lost wallet.
 *
 * THE DEPOSIT WARNING IS HERE, BEFORE THE BUTTON, NOT AFTER IT. A false claim
 * costs a caution deposit: money held against the claim, returned when the finder
 * confirms the handover, forfeited when a claim is found to be invented. That rule
 * is being built and this copy lands ahead of it on purpose — a consequence that
 * is only mentioned after someone has pressed submit is not a warning, it is a
 * billing dispute. The wording stays plain and says what is coming rather than
 * quoting an amount that does not exist yet.
 */
export function ClaimForm({ itemToken }: { itemToken: string }) {
    const router = useRouter();
    const [proof, setProof] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const trimmed = proof.trim();
    // Inline, while typing: the minimum that lets a finder recognise the answer
    // as theirs. One word is not a description of a thing you lost.
    const tooShort = trimmed.length > 0 && trimmed.length < 12;

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError(null);

        const result = await openClaim({ itemToken, proofAnswer: proof });

        // Never fall through on failure: on error, stay put and show why.
        if (!result.ok) {
            setError(result.error);
            setBusy(false);
            return;
        }

        // One hop to the page that shows the claim path. The path is not held in
        // component state and is not put in a query string anywhere else, so the
        // URL the claimant lands on is the only copy the app ever renders.
        router.push(`${result.data.claimPath}/submitted`);
    }

    return (
        <form
            onSubmit={submit}
            className="space-y-3 rounded-lg border border-[var(--glass-border)] bg-[var(--bg-surface)] p-4"
        >
            <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    This is yours? Start a claim
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    Filing this does not return the item to you. The person who found it has to
                    confirm they handed it over, and then you confirm you received it.
                </p>
            </div>

            <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">
                    Describe it as you remember it
                </span>
                <textarea
                    value={proof}
                    onChange={(event) => setProof(event.target.value)}
                    rows={3}
                    maxLength={600}
                    disabled={busy}
                    aria-describedby="claim-proof-help"
                    aria-invalid={tooShort ? true : undefined}
                    placeholder="A scratched black keychain with a red tag and two hostel keys."
                    className="input w-full"
                />
                <span id="claim-proof-help" className="block text-[11px] leading-relaxed text-[var(--text-subtle)]">
                    {tooShort
                        ? "A little more detail, please — something only the owner would think to mention."
                        : "Marks, contents, a sticker, a scratch. The finder reads this and decides whether it matches."}
                </span>
            </label>

            {error ? (
                <p role="alert" className="text-xs leading-relaxed text-[var(--error)]">
                    {error}
                </p>
            ) : null}

            {/* The warning, before the button. */}
            <div className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--warning)]/40 bg-[var(--warning-bg)] p-3">
                <ShieldAlert
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]"
                    aria-hidden="true"
                />
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    <strong className="font-semibold">Only claim it if it is yours.</strong> A claim
                    will come with a deposit held against it. When the finder confirms the handover
                    the deposit is returned to you; if a claim turns out to have been made up, the
                    deposit is kept and the item goes back on the list. The amount is not set yet —
                    it will be shown here before you can submit.
                </p>
            </div>

            <button
                type="submit"
                disabled={busy || trimmed.length === 0 || tooShort}
                className="btn-primary w-full transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-60"
            >
                {busy ? "Submitting…" : "Start claim"}
            </button>
        </form>
    );
}
