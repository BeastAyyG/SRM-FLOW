/**
 * Demo mode — the whole app renders from an in-memory seed store instead of
 * Supabase.
 *
 * Why this exists: `lib/supabase.ts` throws at import time when
 * NEXT_PUBLIC_SUPABASE_URL is missing, and `npm run build` hard-exits via
 * `scripts/check-env.js` without all three keys. That means the app cannot be
 * shown to anyone without credentials. With demo mode on, every screen is
 * populated and every button actually mutates state, so the product can be
 * demonstrated end to end offline.
 *
 * It turns on when NEXT_PUBLIC_DEMO_MODE=1, or automatically when no Supabase
 * URL is configured at all.
 */

export const DEMO_MODE =
    process.env.NEXT_PUBLIC_DEMO_MODE === "1" ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL;

/** Shown in the UI so a demo is never mistaken for live data. */
export const DEMO_BANNER = "DEMO MODE · in-memory data";
