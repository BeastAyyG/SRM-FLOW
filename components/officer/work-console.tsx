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
    const router = useRouter();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!description.trim()) return;

        // The whole product is "work done, final photo posted, then closed". This guard is
        // UX only — postUpdate enforces the same rule server-side, because a client check
        // can be bypassed by calling the action directly.
        if (type === 'resolution' && !file) {
            alert("A resolution photo is required to close this report.");
            return;
        }

        setLoading(true);

        let imageUrl: string | undefined = undefined;
        if (file) {
            const upload = await uploadEvidenceFile(reportId, file);
            if (!upload.ok) {
                alert(upload.error || "Photo upload failed. The ticket was not closed.");
                setLoading(false);
                return;
            }
            imageUrl = upload.data;
        }

        const res = await postUpdate(reportId, type, description, imageUrl);

        if (res.ok) {
            alert("Update posted successfully");
            setDescription("");
            setFile(null);
            router.refresh();
        } else {
            alert(res.error || "Failed to post update");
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
                        className={`flex-1 py-2 text-xs font-medium rounded border ${type === 'progress'
                                ? 'bg-blue-900/40 border-blue-800 text-blue-400'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border)]'
                            }`}
                    >
                        PROGRESS UPDATE
                    </button>
                    <button
                        type="button"
                        onClick={() => setType('resolution')}
                        className={`flex-1 py-2 text-xs font-medium rounded border ${type === 'resolution'
                                ? 'bg-emerald-900/40 border-emerald-800 text-emerald-400'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border)]'
                            }`}
                    >
                        RESOLUTION (FIXED)
                    </button>
                    <button
                        type="button"
                        onClick={() => setType('note')}
                        className={`flex-1 py-2 text-xs font-medium rounded border ${type === 'note'
                                ? 'bg-[var(--bg-surface)] border-[var(--glass-border)] text-[var(--text-secondary)]'
                                : 'bg-[var(--bg-pure)] border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border)]'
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
                        className="w-full h-24 bg-[var(--bg-pure)] border border-[var(--glass-border)] rounded p-3 text-sm text-[var(--text-secondary)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-red-900 focus:ring-1 focus:ring-red-900 font-mono resize-none"
                    />
                </div>

                <div className="flex items-center justify-between">
                    <label className="cursor-pointer flex items-center gap-2 text-[var(--text-subtle)] hover:text-white transition-colors group">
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
                            onChange={(e) => setFile(e.target.files?.[0] || null)}
                        />
                    </label>
                    {file && (
                        <button
                            type="button"
                            onClick={() => setFile(null)}
                            className="text-[var(--text-muted)] hover:text-red-400"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    )}
                </div>

                <button
                    type="submit"
                    disabled={loading || !description.trim() || (type === 'resolution' && !file)}
                    className="w-full py-3 bg-red-700 hover:bg-red-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold rounded flex items-center justify-center gap-2 uppercase tracking-wide transition-colors"
                >
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {type === 'resolution' ? 'Close Ticket' : 'Post Update'}
                </button>
            </form>
        </div>
    );
}
