/**
 * Shapes for the Lost & Found module.
 *
 * Mirrors supabase/migrations/0102_lost_found.sql and 0104_lost_found_matching.sql.
 * Kept in one place so a column rename in SQL is a one-line change here.
 *
 * The most important type in this file is `PublicItem`. It is the ONLY item
 * shape that reaches a browser, and it is built by projecting the
 * `lf_items_public` view, which does not include `contact`. A lost item's photo
 * and description are public; the finder phone number is not.
 */

/**
 * Return shape for a server action.
 *
 * Deliberately NOT the repo's own convention. The fixes branch is authoring a
 * canonical ActionResult<T> in lib/action-result.ts, but that file does not
 * exist yet and coupling to it would block this work. If and when it lands this
 * is a mechanical rename of one type, not a redesign.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export const ITEM_KINDS = ["lost", "found"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = [
    "open",
    "claim_pending",
    "handed_over",
    "claimed",
    "disputed",
    "closed",
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const CLAIM_STATUSES = ["submitted", "approved", "rejected", "disputed"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/**
 * A listing as the public sees it. Every field here is safe to render to
 * anyone who has the public_token. `contact` is deliberately absent and the
 * table's SELECT grant is revoked, so it cannot be smuggled in by accident.
 */
export type PublicItem = {
    id: string;
    public_token: string;
    kind: ItemKind;
    item_type: string;
    color: string | null;
    brand: string | null;
    location: string | null;
    /**
     * Optional short label for the browse list. May be null - see
     * composeItemTitle() for the fallback the UI uses.
     */
    title: string | null;
    description: string;
    ai_description: string | null;
    status: ItemStatus;
    flagged: boolean;
    flag_count: number;
    view_count: number;
    created_at: string;
    resolved_at: string | null;
};

export type ItemImage = {
    id: string;
    item_id: string;
    /** Storage path under lf-items/, not a public URL. */
    path: string;
    position: number;
};

export type Claim = {
    id: string;
    item_id: string;
    claim_token: string;
    proof_answer: string | null;
    status: ClaimStatus;
    finder_confirmed_at: string | null;
    owner_confirmed_at: string | null;
    created_at: string;
};

/**
 * A handover as the UI reasons about it: the claim's own status plus which of
 * the two halves have been given.
 *
 * This is the shape the two-sided rule is expressed against. It is deliberately
 * not `Claim` — it carries no ids and no token, because the rule needs neither
 * and a component that can see a token is a component that can leak one.
 */
export type HandoverView = {
    claimStatus: ClaimStatus;
    finderConfirmed: boolean;
    ownerConfirmed: boolean;
};

/**
 * A candidate pair from lf_match_candidates, before any AI scoring.
 *
 * `prefilter_score` is free — it is computed in SQL and never costs a model
 * call. `hours_apart` is informational; the 60-day window is already applied.
 */
export type MatchCandidate = {
    lost_id: string;
    lost_token: string;
    found_id: string;
    found_token: string;
    item_type: string;
    lost_color: string | null;
    found_color: string | null;
    lost_brand: string | null;
    found_brand: string | null;
    lost_location: string | null;
    found_location: string | null;
    prefilter_score: number;
    hours_apart: number;
};

/** A scored candidate: the pair plus the cascade's verdict. */
export type ScoredMatch = {
    /** The 'lost' side of the pair, in public form. */
    lost: PublicItem;
    /** The 'found' side of the pair, in public form. */
    found: PublicItem;
    /** 0..1, combined across whichever tiers ran. See combineConfidence. */
    confidence: number;
    /** Per-tier raw scores, for the UI ("matched on image, not text"). */
    scores: { description?: number; metadata?: number; image?: number };
};

/** The fixed item-type vocabulary. Mirrors lf_item_types in 0104. */
export const ITEM_TYPE_SLUGS = [
    "electronics",
    "keys",
    "wallet",
    "clothing",
    "bag",
    "jewellery",
    "book",
    "id_card",
    "pet",
    "other",
] as const;

export type ItemTypeSlug = (typeof ITEM_TYPE_SLUGS)[number];

export const ITEM_TYPE_LABELS: Record<ItemTypeSlug, string> = {
    electronics: "Electronics",
    keys: "Keys",
    wallet: "Wallet / Purse",
    clothing: "Clothing",
    bag: "Bag / Backpack",
    jewellery: "Jewellery / Watch",
    book: "Book / Notebook",
    id_card: "ID / Cards",
    pet: "Pet",
    other: "Other",
};

/** Storage prefix. Must match the policies in 0103. */
export const LF_STORAGE_PREFIX = "lf-items";
export const LF_BUCKET = "report-images";

/** lostlink capped uploads at 3; the SQL has no cap so enforce it here. */
export const MAX_IMAGES = 3;

/**
 * Distinct reports that hide a listing. Must stay in sync with lf_auto_flag()
 * in 0102 and with the `flag_count >= 3` in lf_items_public's WHERE clause.
 *
 * Lives here rather than in the flag action because a "use server" file may
 * only export async functions, and the flag button needs this number to explain
 * what just happened.
 */
export const AUTO_FLAG_THRESHOLD = 3;
