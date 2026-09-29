"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createItem } from "@/app/actions/lost-found/create";
import { CAMPUS_LOCATIONS } from "@/lib/campus";
import {
    ITEM_KINDS,
    ITEM_TYPE_LABELS,
    ITEM_TYPE_SLUGS,
    type ItemKind,
    type ItemTypeSlug,
} from "@/lib/lost-found/types";
import { ImageUploader } from "./image-uploader";

/**
 * Post a lost or found listing.
 *
 * Only `description` is required. Everything identifying — colour, brand,
 * location — is optional, and that is a deliberate trade: each extra required
 * field is a form someone abandons, and an abandoned form is a wallet that
 * never gets listed. The matching cascade already discounts a sparse listing for
 * being sparse (see metadataCoverage), so it is self-correcting: vague listings
 * rank lower on their own, rather than being blocked at the door.
 *
 * `contact` is optional and never published. It is stored on lf_items, which has
 * no SELECT grant, and reaches the surface only through the message thread.
 */
export function NewItemForm() {
    const router = useRouter();

    const [kind, setKind] = useState<ItemKind>("lost");
    const [itemType, setItemType] = useState<ItemTypeSlug>("other");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [color, setColor] = useState("");
    const [brand, setBrand] = useState("");
    const [location, setLocation] = useState("");
    const [contact, setContact] = useState("");
    const [images, setImages] = useState<File[]>([]);

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError(null);

        const result = await createItem({
            kind,
            itemType,
            title,
            description,
            color,
            brand,
            location,
            contact,
            images,
        });

        if (!result.ok) {
            setError(result.error);
            setBusy(false);
            return;
        }

        router.push(`/lost-found/${result.data.public_token}`);
    }

    return (
        <form onSubmit={submit} className="space-y-4">
            <fieldset className="space-y-1">
                <legend className="text-xs text-[var(--text-secondary)]">
                    Did you lose this, or find it?
                </legend>
                <div className="flex gap-2">
                    {ITEM_KINDS.map((option) => (
                        <button
                            key={option}
                            type="button"
                            onClick={() => setKind(option)}
                            aria-pressed={kind === option}
                            className={
                                kind === option
                                    ? "btn-primary text-xs"
                                    : "btn-secondary text-xs"
                            }
                        >
                            {option === "lost" ? "I lost it" : "I found it"}
                        </button>
                    ))}
                </div>
            </fieldset>

            <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">What kind of thing is it?</span>
                <select
                    value={itemType}
                    onChange={(event) => setItemType(event.target.value as ItemTypeSlug)}
                    className="input w-full"
                >
                    {ITEM_TYPE_SLUGS.map((slug) => (
                        <option key={slug} value={slug}>
                            {ITEM_TYPE_LABELS[slug]}
                        </option>
                    ))}
                </select>
            </label>

            <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">Describe it</span>
                <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={4}
                    placeholder="Black keychain with a red tag, two hostel keys and a small torch."
                    className="input w-full"
                />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Colour" value={color} onChange={setColor} optional />
                <Field label="Brand" value={brand} onChange={setBrand} optional />
                <Field label="Title (optional)" value={title} onChange={setTitle} optional />
                <label className="space-y-1">
                    <span className="text-xs text-[var(--text-secondary)]">Where</span>
                    <input
                        value={location}
                        onChange={(event) => setLocation(event.target.value)}
                        list="campus-locations"
                        placeholder="Near the boys' hostel mess"
                        className="input w-full"
                    />
                    <datalist id="campus-locations">
                        {CAMPUS_LOCATIONS.map((place) => (
                            <option key={place} value={place} />
                        ))}
                    </datalist>
                </label>
            </div>

            <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">
                    Contact (optional, never shown publicly)
                </span>
                <input
                    value={contact}
                    onChange={(event) => setContact(event.target.value)}
                    placeholder="Phone or room number"
                    className="input w-full"
                />
            </label>

            <div className="space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">Photos</span>
                <ImageUploader onChange={setImages} disabled={busy} />
            </div>

            {error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}

            <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
                {busy ? "Posting…" : "Post listing"}
            </button>
        </form>
    );
}

function Field({
    label,
    value,
    onChange,
    optional,
}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    optional?: boolean;
}) {
    return (
        <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
                {label}
                {optional ? " (optional)" : ""}
            </span>
            <input
                value={value}
                onChange={(event) => onChange(event.target.value)}
                className="input w-full"
            />
        </label>
    );
}
