'use client';

import { useState } from "react";
import { postUpdate } from "@/app/actions/officer";
import { uploadEvidenceFile } from "@/app/actions/upload-evidence";
import { ReportUpdateType } from "@/lib/types";
import { Camera, Send, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";

export default function WorkConsole({ reportId }: { reportId: string }) {
    const [description, setDescription] = useState("");
    const [loading, setLoading] = useState(false);
    const [type, setType] = useState<ReportUpdateType>('progress');
    const [file, setFile] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const router = useRouter();

    // Why the action cannot run yet, said out loud next to the button. `postUpdate` enforces the
    // same rules server-side; this copy exists for the officer, not for security. The submit is
    // disabled by exactly this value, so a guard inside the handler would be unreachable — the
    // reason has to be on screen before the press, not announced after a press that never lands.
    const missing = loading
        ? null
        : !description.trim()
            ? "Describe the action you took — the reporter reads this line."
            : type === 'resolution' && !file
                ? "Closing needs the photo that proves the fix. Add it above."
                : null;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (missing || loading) return;

        setError(null);
        setDone(null);
        setLoading(true);

        let imageUrl: string | undefined = undefined;
        if (file) {
            const upload = await uploadEvidenceFile(reportId, file);
            if (!upload.ok) {
                setError(upload.error || "Photo upload failed. The ticket was not closed.");
                setLoading(false);
                return;
            }
            imageUrl = upload.data;
        }

        const res = await postUpdate(reportId, type, description, imageUrl);

        if (res.ok) {
            setDone(type === 'resolution'
                ? "Ticket closed. The reporter is shown the photo and the time."
                : "Update posted to the report.");
            setDescription("");
            setFile(null);
            router.refresh();
        } else {
            setError(res.error || "Failed to post update");
        }
        setLoading(false);
    };

    return (
        <div className="bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-lg p-4 mt-6">
            <h3 className="text-sm font-bold text-[var(--text-primary)] uppercase tracking-wider mb-4 border-b border-[var(--glass-border)] pb-2">
                Post Status Update
            </h3>

            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={() => setType('progress')}
                        aria-pressed={type === 'progress'}
                        className={`flex-1 py-2 text-xs font-medium rounded border transition-[color,background-color,border-color,transform,opacity] ${type === 'progress'
                                ? 'bg-[var(--info-bg)] border-[var(--info)]/40 text-[var(--info-text)]'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                            }`}
                    >
                        PROGRESS UPDATE
                    </button>
                    <button
                        type="button"
                        onClick={() => setType('resolution')}
                        aria-pressed={type === 'resolution'}
                        className={`flex-1 py-2 text-xs font-medium rounded border transition-[color,background-color,border-color,transform,opacity] ${type === 'resolution'
                                ? 'bg-[var(--success-bg)] border-[var(--success)]/40 text-[var(--success-text)]'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                            }`}
                    >
                        RESOLUTION (FIXED)
                    </button>
                    <button
                        type="button"
                        onClick={() => setType('note')}
                        aria-pressed={type === 'note'}
                        className={`flex-1 py-2 text-xs font-medium rounded border transition-[color,background-color,border-color,transform,opacity] ${type === 'note'
                                ? 'bg-[var(--bg-elevated)] border-[var(--glass-border-hover)] text-[var(--text-secondary)]'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                            }`}
                    >
                        INTERNAL NOTE
                    </button>
                </div>

                <div className="relative">
                    <textarea
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe the action taken..."
                        aria-invalid={error !== null}
                        className="w-full h-24 bg-[var(--bg-pure)] border border-[var(--glass-border)] rounded p-3 text-sm text-[var(--text-secondary)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--brand)] focus:ring-1 focus:ring-[var(--brand)] font-mono resize-none"
                    />
                </div>

                <div className="flex items-center justify-between">
                    <label className="cursor-pointer flex items-center gap-2 text-[var(--text-subtle)] hover:text-[var(--text-primary)] transition-colors group">
                        <div className="p-2 bg-[var(--bg-surface)] rounded group-hover:bg-[var(--bg-hover)]">
                            <Camera className="h-4 w-4" />
                        </div>
                        <span className="text-xs font-medium">
                            {file ? file.name : "Add Photo Evidence"}
                        </span>
                        <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                                setFile(e.target.files?.[0] || null);
                                setError(null);
                            }}
                        />
                    </label>
                    {file && (
                        <button
                            type="button"
                            onClick={() => setFile(null)}
                            aria-label="Remove the attached photo"
                            className="text-[var(--text-muted)] hover:text-[var(--critical-text)] transition-colors"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    )}
                </div>

                {/* Four kinds of feedback, kept apart so a person can tell "not yet" from
                    "that failed" from "it worked". None of them is a modal: an alert() pauses
                    the whole page and takes the keyboard away from the field that needs fixing. */}
                {missing ? (
                    <p className="text-[11px] leading-relaxed text-[var(--warning-text)]">{missing}</p>
                ) : null}

                {error ? (
                    <p role="alert" className="rounded-[var(--radius-md)] border border-[var(--error)]/40 bg-[var(--error-bg)] p-3 text-xs leading-relaxed text-[var(--critical-text)]">
                        {error}
                    </p>
                ) : null}

                {done ? (
                    <p
                        role="status"
                        className="rounded-[var(--radius-md)] border border-[var(--success)]/40 bg-[var(--success-bg)] p-3 text-xs leading-relaxed text-[var(--success-text)]"
                    >
                        {done}
                    </p>
                ) : null}

                <button
                    type="submit"
                    disabled={loading || missing !== null}
                    className="btn-primary w-full py-3 px-4 uppercase tracking-wide text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {type === 'resolution' ? 'Close Ticket' : 'Post Update'}
                </button>
            </form>
        </div>
    );
}
