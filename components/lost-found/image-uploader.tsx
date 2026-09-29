"use client";

import { useRef, useState } from "react";
import { compressImage } from "@/lib/image-utils";
import { MAX_IMAGES } from "@/lib/lost-found/types";

/**
 * Photo picker for a listing, capped at MAX_IMAGES.
 *
 * Reuses compressImage() from lib/image-utils.ts rather than resizing here —
 * that helper is already the one place the app decides how large an upload may
 * be (new-report-modal.tsx uses it too). A second implementation would drift
 * from it and one of the two would silently upload 8MB originals.
 *
 * A photo is the thing other people match against, so this is not decoration:
 * a wallet listed with no image is much harder to pair with its owner.
 */
export function ImageUploader({
    onChange,
    disabled,
}: {
    onChange: (files: File[]) => void;
    disabled?: boolean;
}) {
    const [files, setFiles] = useState<File[]>([]);
    const [previews, setPreviews] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    async function handleSelect(event: React.ChangeEvent<HTMLInputElement>) {
        const picked = Array.from(event.target.files ?? []);
        if (picked.length === 0) return;

        setError(null);
        const room = MAX_IMAGES - files.length;
        if (room <= 0) {
            setError(`Up to ${MAX_IMAGES} photos per item.`);
            return;
        }

        setBusy(true);
        try {
            const accepted: File[] = [];
            const urls: string[] = [];

            for (const file of picked.slice(0, room)) {
                if (!file.type.startsWith("image/")) {
                    setError("Only image files can be attached.");
                    continue;
                }
                // 500KB, the same budget the report modal uses.
                const compressed = await compressImage(file, 500);
                accepted.push(compressed);
                urls.push(URL.createObjectURL(compressed));
            }

            if (picked.length > room) {
                setError(`Up to ${MAX_IMAGES} photos — only the first ${room} were added.`);
            }

            const next = [...files, ...accepted];
            setFiles(next);
            setPreviews((prev) => [...prev, ...urls]);
            onChange(next);
        } catch {
            setError("Could not process that photo.");
        } finally {
            setBusy(false);
            // Reset so picking the same file twice still fires onChange.
            if (inputRef.current) inputRef.current.value = "";
        }
    }

    function removeAt(index: number) {
        URL.revokeObjectURL(previews[index]);
        const next = files.filter((_, i) => i !== index);
        setFiles(next);
        setPreviews((prev) => prev.filter((_, i) => i !== index));
        onChange(next);
    }

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
                {previews.map((url, index) => (
                    <div
                        key={url}
                        className="relative h-20 w-20 overflow-hidden rounded border border-[var(--glass-border)]"
                    >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                        <button
                            type="button"
                            onClick={() => removeAt(index)}
                            disabled={disabled}
                            aria-label={`Remove photo ${index + 1}`}
                            className="absolute right-0 top-0 bg-[var(--bg-deep)]/90 px-1 text-xs text-[var(--text-primary)]"
                        >
                            ×
                        </button>
                    </div>
                ))}

                {files.length < MAX_IMAGES ? (
                    <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded border border-dashed border-[var(--glass-border)] text-xs text-[var(--text-subtle)] hover:text-[var(--text-primary)]">
                        {busy ? "…" : "+ Photo"}
                        <input
                            ref={inputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            disabled={disabled || busy}
                            onChange={handleSelect}
                            className="hidden"
                        />
                    </label>
                ) : null}
            </div>

            <p className="text-[11px] text-[var(--text-subtle)]">
                Up to {MAX_IMAGES} photos. {files.length} added.
            </p>
            {error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}
        </div>
    );
}
