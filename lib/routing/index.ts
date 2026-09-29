/**
 * `lib/routing` — the complaint routing core.
 *
 * Pure: no IO, no Supabase client, no cookies, nothing that reaches
 * `lib/supabase.ts`. The whole module is a function of (the map, the report) to
 * (an officer, a reason), which is what makes it testable exhaustively and
 * simulatable before an admin commits a change that moves other people's work.
 *
 * The authority to route still lives in the database — `route_report()` in
 * `supabase/migrations/0111_route_report.sql` is the only thing that writes
 * `report_assignments` and `reports.officer_id`, because it is the only reader of
 * `users.role` that cannot be argued with. This module is that decision expressed
 * twice, deliberately: once in SQL for the trigger, once in TypeScript for the
 * preview and the queue. `tests/routing/` is what keeps the two from drifting.
 *
 * Vocabulary comes from `lib/campus.ts` and is imported, never restated.
 */

export * from "./types";
export * from "./tiers";
export * from "./order";
export * from "./rows";
export * from "./reasons";
