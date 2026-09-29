"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createItem } from "@/app/actions/lost-found/create";
import { CAMPUS_LOCATIONS } from "@/lib/campus";
import {
    MAX_DECLARED_VALUE_RUPEES,
    UNKNOWN_VALUE_HOLD_RUPEES,
    cautionHoldFor,
    formatRupees,
} from "@/lib/lost-found/caution-policy";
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
 * location, what it is worth — is optional, and that is a deliberate trade: each
 * extra required field is a form someone abandons, and an abandoned form is a
 * wallet that never gets listed. The matching cascade already discounts a sparse
 * listing for being sparse (see metadataCoverage), so it is self-correcting: vague
 * listings rank lower on their own, rather than being blocked at the door.
 *
 * `contact` is optional and never published. It is stored on lf_items, which has
 * no SELECT grant, and reaches the surface only through the message thread.
 *
 * THE VALUE FIELD IS OPTIONAL FOR THE SAME REASON, AND ITS COPY CARRIES THE
 * CONSEQUENCE. What it is worth is only used to size the caution hold a claimant
 * will have taken from their campus credit when they claim this item, so the field
 * has to say that out loud rather than present itself as a valuation. Two failure
 * modes it is written against: a poster who thinks the number is what they will be
 * paid (it is not — nothing here pays anybody), and a poster who reads it as
 * required and invents a figure. The live preview under the field is what makes the
 * first of those hard to hold onto: as they type, the sentence says how much of
 * SOMEBODY ELSE'S credit that estimate would hold.
 *
 * The preview uses the pure policy in caution-policy.ts and is the only place in
 * the app that does. It can, because it is describing a listing that does not exist
 * yet and nobody is being charged: the figure a claimant is warned with comes from
 * the database, via getHoldPreview(). It is worded "about" for exactly that reason,
 * and tests/caution/hold-policy.test.ts pins the two copies of the constant table
 * together so "about" stays close to the truth.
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
    const [declaredValue, setDeclaredValue] = useState("");
    const [images, setImages] = useState<File[]>([]);

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Inline validation while typing, not on submit: the field is optional, so the
    // only reason to complain is that what was typed is not a number the schema will
    // accept. Blank is never an error.
    const trimmedValue = declaredValue.trim();
    const parsedValue = trimmedValue === "" ? null : Number(trimmedValue);
    const valueIsGarbage =
        trimmedValue !== "" &&
        (!Number.isFinite(parsedValue) || !Number.isInteger(parsedValue) || (parsedValue as number) <= 0);
    const valueIsTooBig =
        parsedValue !== null && Number.isInteger(parsedValue) && (parsedValue as number) > MAX_DECLARED_VALUE_RUPEES;
    const valueInvalid = valueIsGarbage || valueIsTooBig;

    const previewHold = valueInvalid ? null : cautionHoldFor(parsedValue);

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
            declaredValue: valueInvalid || parsedValue === null ? null : (parsedValue as number),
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
                    What is it worth? (optional, whole rupees)
                </span>
                <div className="relative">
                    <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--text-subtle)]"
                    >
                        ₹
                    </span>
                    <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_DECLARED_VALUE_RUPEES}
                        step={1}
                        value={declaredValue}
                        onChange={(event) => setDeclaredValue(event.target.value)}
                        disabled={busy}
                        placeholder="18000"
                        aria-describedby="declared-value-help"
                        aria-invalid={valueInvalid ? true : undefined}
                        className="input w-full pl-7 tabular-nums"
                    />
                </div>
                <span
                    id="declared-value-help"
                    className={`block text-[11px] leading-relaxed ${
                        valueInvalid ? "text-[var(--error)]" : "text-[var(--text-subtle)]"
                    }`}
                >
                    {valueIsGarbage ? (
                        "A whole number of rupees, at least 1 — or leave it blank."
                    ) : valueIsTooBig ? (
                        <>
                            That is larger than {formatRupees(MAX_DECLARED_VALUE_RUPEES)}. Leave it
                            blank if you genuinely do not know.
                        </>
                    ) : (
                        <>
                            Not required, and blank is a normal answer. It is used for one thing
                            only: sizing the caution hold on anyone who claims this item.{" "}
                            {previewHold
                                ? `This would hold about ${formatRupees(previewHold.amountInr)} of their campus credit — returned to them when both sides confirm the handover, kept only if an officer decides the claim was invented.`
                                : `If you leave it blank, the default for an unknown value applies — about ${formatRupees(UNKNOWN_VALUE_HOLD_RUPEES)}.`}{" "}
                            It is not what you would be paid, and nothing here pays anyone.
                        </>
                    )}
                </span>
            </label>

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

            <button
                type="submit"
                disabled={busy || valueInvalid}
                className="btn-primary w-full transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] active:scale-[0.98] disabled:opacity-60"
            >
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
