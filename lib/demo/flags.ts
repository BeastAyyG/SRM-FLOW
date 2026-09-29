/**
 * Demo mode — the app renders from an in-memory seed store instead of Supabase.
 *
 * Why this exists: `lib/supabase.ts` throws at import time when
 * NEXT_PUBLIC_SUPABASE_URL is missing, and `npm run build` hard-exits via
 * `scripts/check-env.js` without all three keys. Without demo mode nothing here
 * can be shown at all, because this environment has no Supabase project. With it
 * on, every screen is populated and every button really mutates state.
 *
 * It turns on when NEXT_PUBLIC_DEMO_MODE=1, or — outside a production build only —
 * when no Supabase URL is configured.
 *
 * The production guard is the point. The auto-enable rule reads "no database
 * behind this run, so there is nothing to be dishonest about", which is true of a
 * laptop and false of a deploy: a production release that simply forgot
 * NEXT_PUBLIC_SUPABASE_URL would otherwise serve seeded complaints on the citizen
 * feed and, because the officer gate cannot evaluate a role against a database
 * that is not there, hand the officer console to any visitor. A missing env var is
 * a misconfiguration, and a misconfiguration must never be read as consent to
 * stand up a fake app.
 */

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const EXPLICITLY_REQUESTED = process.env.NEXT_PUBLIC_DEMO_MODE === "1";

/**
 * True when demo data may be rendered. In production that requires the explicit
 * opt-in — never the accident of an absent URL.
 */
export const DEMO_MODE = EXPLICITLY_REQUESTED || (!IS_PRODUCTION && !process.env.NEXT_PUBLIC_SUPABASE_URL);

/**
 * True when demo mode may also step around the officer authorisation gate.
 *
 * Narrower than DEMO_MODE on purpose, and it is the only flag `middleware.ts`
 * consults for that. A production build that opted into demo data still requires a
 * real session to reach `/officer`: rendering a demonstration is not the same
 * thing as granting demonstration authority, and the two must be separable so a
 * reviewer can tell which one they are looking at.
 */
export const DEMO_GRANTS_OFFICER_ACCESS = DEMO_MODE && !IS_PRODUCTION;

/** Shown in the UI so a demo is never mistaken for live data. */
export const DEMO_BANNER = "DEMO MODE · in-memory data";
