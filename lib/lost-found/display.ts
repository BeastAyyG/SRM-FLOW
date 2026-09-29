/**
 * Presentation helpers for Lost & Found.
 *
 * Pure functions only, deliberately: this is the file a test can import
 * without dragging in a Supabase client. It also keeps Lost & Found's strings
 * out of lib/i18n/*.json, which belongs to the fixes branch - the dictionaries
 * there are the contested file, and a module of local labels is not worth a
 * merge conflict.
 */

import {
    ITEM_TYPE_LABELS,
    type CautionHold,
    type HandoverView,
    type HoldState,
    type ItemKind,
    type ItemStatus,
    type ItemTypeSlug,
    type PublicItem,
} from "./types";

/** The parts of an item a title can be composed from, in display order. */
type TitleParts = Pick<PublicItem, "item_type" | "color" | "brand" | "title">;

function isItemTypeSlug(value: string): value is ItemTypeSlug {
    return value in ITEM_TYPE_LABELS;
}

function labelForType(value: string): string {
    return isItemTypeSlug(value) ? ITEM_TYPE_LABELS[value] : value;
}

/**
 * The label to show on a card.
 *
 * A title is optional, so the fallback composes one from the discrete fields:
 * "Black keys", "Blue bottle". Order is deliberate - colour reads as an
 * adjective, so it leads; brand follows; location is dropped because it turns
 * a label into a sentence and the card already shows location separately.
 *
 * Falls back to the item type alone, then to the raw description, because a
 * card must never render blank just because the poster left fields empty.
 */
export function composeItemTitle(item: TitleParts): string {
    const explicit = item.title?.trim();
    if (explicit) return explicit;

    const type = item.item_type?.trim();
    const typeLabel = type ? labelForType(type) : "";

    const colour = item.color?.trim();
    const brand = item.brand?.trim();

    // Brand first if present: "Nike black keys" is worse than "black Nike
    // keys", so brand is inserted between colour and type.
    const parts = [colour, brand, typeLabel].filter(Boolean);
    if (parts.length > 0) return parts.join(" ");

    return "Item";
}

export function itemKindLabel(kind: ItemKind): string {
    return kind === "lost" ? "Lost" : "Found";
}

/** A one-line explanation of what a status means, for the card subtitle. */
export function itemStatusLabel(status: ItemStatus): string {
    switch (status) {
        case "open":
            return "Open";
        case "claim_pending":
            return "Claim awaiting handover";
        case "handed_over":
            return "Handover confirmed, awaiting receipt";
        case "claimed":
            return "Returned";
        case "disputed":
            return "Disputed — under review";
        case "closed":
            return "Closed";
    }
}

/**
 * How a status is coloured. "Disputed" is deliberately distinct from
 * "claim_pending": one is a normal state and the other is the officer's
 * problem, and they should not read alike on a list.
 */
export function itemStatusTone(
    status: ItemStatus,
): "neutral" | "info" | "success" | "warning" {
    switch (status) {
        case "open":
            return "neutral";
        case "claim_pending":
            return "info";
        case "handed_over":
            return "warning";
        case "claimed":
            return "success";
        case "disputed":
            return "warning";
        case "closed":
            return "neutral";
    }
}

export function isStillOpen(status: ItemStatus): boolean {
    return status === "open" || status === "claim_pending";
}

/**
 * One line saying where a handover has got to.
 *
 * Kept here rather than in the claim panel so that Lost & Found's wording stays
 * in one file. The panel renders this and owns no strings of its own.
 *
 * Every branch states whose move it is. A handover screen that just says
 * "pending" leaves the reader to guess whether they are waiting or being waited
 * on, and those are different calls to action.
 */
export function handoverHeadline(view: HandoverView): string {
    if (view.claimStatus === "disputed") return "This claim is disputed";
    if (view.claimStatus === "rejected") return "This claim was not accepted";
    if (view.finderConfirmed && view.ownerConfirmed) return "Returned";
    if (view.ownerConfirmed) return "Waiting on the person who found it";
    if (view.finderConfirmed) return "Waiting on you";
    return "Waiting on the person who found it";
}

/** The sentence under the headline: what happens next, and who has to act. */
export function handoverDetail(view: HandoverView): string {
    if (view.claimStatus === "disputed")
        return "Two people disagree about this item, so it is with the officer now. Nothing on this page can move it further.";
    if (view.claimStatus === "rejected")
        return "The person who posted this item did not accept the claim. The listing is open again, so you can start a new claim if you think this was a mistake.";
    if (view.finderConfirmed && view.ownerConfirmed)
        return "Both sides confirmed the handover. This is the only way an item reaches \"returned\".";
    if (view.ownerConfirmed)
        return "You have said you received it. It is returned once the person who found it confirms they handed it over.";
    if (view.finderConfirmed)
        return "They have said they handed it over. Confirm you received it to finish — nothing closes an item on one side's word alone.";
    return "They have to confirm they handed the item over before you can confirm you received it.";
}

/** Labels for the two halves, in the order they can happen. */
export const HANDOVER_STEPS = [
    { key: "claim", label: "You started the claim" },
    { key: "finder", label: "They confirmed they handed it over" },
    { key: "owner", label: "You confirmed you received it" },
] as const;

/* -------------------------------------------------------------------------- */
/* Caution money wording. Kept in this file for the same reason every other     */
/* Lost & Found string is: one home for the words, so a test can read them and  */
/* no component can invent its own. The SENTENCES ABOUT AMOUNTS live in         */
/* caution-policy.ts, next to the numbers they quote; these are the LABELS.     */
/* -------------------------------------------------------------------------- */

/**
 * The item a hold was taken against, named.
 *
 * Same composition rules as composeItemTitle(), so a wallet row and a browse card
 * describe the same object in the same words, and the fallback is a phrase rather
 * than a blank: a hold whose item has been deleted is still somebody's money and
 * must still say what it was for.
 */
export function holdItemTitle(hold: Pick<CautionHold, "itemType" | "itemColor" | "itemBrand">, itemStillExists: boolean): string {
    if (!itemStillExists) return "a listing that has since been removed";

    const parts = [hold.itemColor?.trim(), hold.itemBrand?.trim(), hold.itemType?.trim()].filter(
        (part): part is string => Boolean(part),
    );
    if (parts.length > 0) return parts.join(" ");

    return "an item on the board";
}

/**
 * What a hold's state is called.
 *
 * "Refunded" is deliberately avoided in favour of "Returned": refund is the word
 * for money coming back from a sale, and nothing here was a sale. A claimant
 * reading "refunded" against a system that took no payment would be invited to
 * expect a bank transaction that will never arrive.
 */
export function holdStateLabel(state: HoldState): string {
    switch (state) {
        case "held":
            return "Held";
        case "released":
            return "Returned";
        case "refunded":
            return "Returned";
        case "forfeited":
            return "Forfeited";
    }
}

/**
 * How a hold's state is coloured.
 *
 * 'released' and 'refunded' share a tone because they are the same fact about the
 * money — it came back — arrived at by two different routes, and the route is
 * already stated in the sentence beneath. 'held' is the warning colour because it
 * is genuinely still at risk, not because anything has gone wrong.
 */
export function holdStateTone(state: HoldState): "neutral" | "info" | "success" | "warning" {
    switch (state) {
        case "held":
            return "warning";
        case "released":
        case "refunded":
            return "success";
        case "forfeited":
            return "neutral";
    }
}

/**
 * One line under the badge: what happened to the credit, in the reader's terms.
 *
 * Every branch names the cause, because the question a money screen has to answer
 * is "why is this number what it is", and a state label alone is a word without a
 * reason.
 */
export function holdStateDetail(state: HoldState): string {
    switch (state) {
        case "held":
            return "Still held against your claim. It comes back when the handover is confirmed by both sides, or if you withdraw before it happens.";
        case "released":
            return "Returned to you because the finder confirmed they handed it over and you confirmed you received it.";
        case "refunded":
            return "Returned to you because you withdrew the claim before the handover was confirmed.";
        case "forfeited":
            return "Kept, because an officer decided this claim was not yours. The reason is written below.";
    }
}


/**
 * "2 days ago". Deliberately coarse: exact timestamps on a lost-and-found
 * listing are noise, and relative time is the only thing a reader acts on.
 */
export function relativeTime(iso: string, now: number = Date.now()): string {
    const then = Date.parse(iso);
    if (Number.isNaN(then)) return "";

    const seconds = Math.max(0, Math.round((now - then) / 1000));
    if (seconds < 60) return "just now";

    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;

    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} hr ago`;

    const days = Math.round(hours / 24);
    if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;

    const weeks = Math.round(days / 7);
    if (weeks < 5) return `${weeks} week${weeks === 1 ? "" : "s"} ago`;

    const months = Math.round(days / 30);
    return `${months} month${months === 1 ? "" : "s"} ago`;
}

/**
 * How a confidence score is presented.
 *
 * The word "match" is avoided entirely. A score is a suggestion for a human to
 * look at, and the cascade is text-and-vision similarity, not proof - labelling
 * it "verified" would be a lie the UI would be making on the model's behalf.
 */
export function confidenceLabel(confidence: number): string {
    if (confidence >= 0.75) return "Very likely the same item";
    if (confidence >= 0.6) return "Probably the same item";
    if (confidence >= 0.45) return "Worth a look";
    return "Unlikely";
}

/** Per-tier score, as a short human phrase for the match card. */
export function scoreReason(
    scores: { description?: number; metadata?: number; image?: number },
    imageThreshold: number,
): string {
    const reasons: string[] = [];

    if (typeof scores.image === "number" && scores.image >= imageThreshold) {
        reasons.push("the photos look alike");
    }
    if (typeof scores.description === "number" && scores.description >= 0.6) {
        reasons.push("the descriptions agree");
    }
    if (typeof scores.metadata === "number" && scores.metadata >= 0.7) {
        reasons.push("the details match");
    }

    if (reasons.length === 0) return "partial information in common";
    if (reasons.length === 1) return reasons[0];

    const last = reasons[reasons.length - 1];
    return `${reasons.slice(0, -1).join(", ")} and ${last}`;
}
