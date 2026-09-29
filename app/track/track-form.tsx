"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { GLYPH_HINT, validateCode } from "./validation";

/**
 * Citizen entry point: paste the code you were given when you filed. No login, no
 * phone number, no complaint number to guess — the code itself is the credential,
 * which is why the form cannot offer to "find" it for you.
 *
 * `mode` decides what counts as a well-formed code, and it decides it with the
 * same rules the lookup will apply: demo runs on the seeded `TRK-…` codes, live
 * runs on 40 hexadecimal characters. Validation is inline, while the person is
 * still typing, rather than after a submit that could not have worked.
 */
export function TrackForm({
    mode,
    sampleCodes,
}: {
    mode: "demo" | "live";
    sampleCodes: readonly string[];
}) {
    const router = useRouter();
    const [code, setCode] = useState("");
    const [touched, setTouched] = useState(false);

    const trimmed = code.trim();
    const outcome = validateCode(trimmed, mode);
    const showHint = touched && trimmed.length > 0 && outcome === null;

    function go(value: string) {
        const candidate = value.trim();
        if (!candidate) return;
        // Demo codes are case-styled; live tokens are lowercase hex. Let the
        // receiving page apply its own normalisation rather than guessing here.
        router.push(`/track/${encodeURIComponent(candidate)}`);
    }

    return (
        <div className="space-y-4">
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    setTouched(true);
                    if (outcome) go(outcome);
                }}
                className="space-y-2"
            >
                <label htmlFor="tracking-code" className="text-xs font-medium text-[var(--text-secondary)]">
                    Your tracking code
                </label>

                <div className="flex gap-2">
                    <input
                        id="tracking-code"
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        onBlur={() => setTouched(true)}
                        placeholder={mode === "demo" ? "TRK-XXXX-XXXX" : "Paste the code you were given"}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="none"
                        aria-invalid={showHint ? true : undefined}
                        aria-describedby={showHint ? "tracking-code-hint" : undefined}
                        className={`input flex-1 font-mono text-sm ${
                            showHint ? "!border-[var(--error)]" : ""
                        }`}
                    />
                    <button
                        type="submit"
                        disabled={!outcome}
                        aria-label="Open the status page for this code"
                        className="btn-primary shrink-0 !px-4 text-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-50"
                    >
                        <Search className="h-4 w-4" aria-hidden="true" />
                        Track
                    </button>
                </div>

                {showHint ? (
                    <p
                        id="tracking-code-hint"
                        className="text-xs leading-relaxed text-[var(--error)]"
                    >
                        {mode === "demo"
                            ? "Demo codes look like TRK-8F2K-3QZ1 — three letters and four digits in two groups."
                            : "That is not a tracking code. It is 40 characters of letters and digits, copied from the link you were given. If it looks like 8-4-4-4-12, that is the report’s internal id and it will not work here."}
                    </p>
                ) : null}
            </form>

            {sampleCodes.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--glass-border)] pt-4">
                    <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                        Codes in this demo
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {sampleCodes.map((sample) => (
                            <button
                                key={sample}
                                type="button"
                                onClick={() => go(sample)}
                                className="rounded-[var(--radius-md)] border border-[var(--glass-border)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-secondary)] transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] hover:border-[var(--glass-border-hover)] active:scale-[0.98]"
                            >
                                {sample}
                            </button>
                        ))}
                    </div>
                    <p className="text-[11px] leading-relaxed text-[var(--text-subtle)]">
                        Seeded for the walkthrough. The real app gives you one code when you file
                        something, and it is not this shape.
                    </p>
                </div>
            ) : (
                <p className="border-t border-[var(--glass-border)] pt-4 text-[11px] leading-relaxed text-[var(--text-subtle)]">
                    {GLYPH_HINT}
                </p>
            )}
        </div>
    );
}
