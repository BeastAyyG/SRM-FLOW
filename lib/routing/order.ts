/**
 * Queue ordering, as one definition.
 *
 * `get_my_routed_queue()` in `0112_routing_functions.sql` ends with
 * `order by r.severity desc, r.created_at asc, a.id asc`, and `0101`'s SLA view
 * and `app/actions/officer-queue.ts` order the same way for their own reasons.
 * This is the reading of that triple, and `tests/routing/order.test.ts` pins it
 * against the SQL text so the list an officer sees cannot disagree with the list
 * the database produced.
 *
 * Worst first, then oldest. A queue is worked from the top, so the order IS the
 * triage: a severity-9 electrical hazard must not sit behind a fortnight-old
 * complaint about a broken fan whoever owns either. Severity is the primary key
 * and age the tie-break — two cases of equal severity are meted out in the order
 * campus was inconvenienced, not the order somebody noticed.
 *
 * Pure and total: `a.id` as the last term means two rows that match on severity
 * and timestamp still come out in a stable, reproducible order rather than in
 * whatever order the input happened to arrive in.
 */

/** The columns the SQL order-by reads, under the names this repo's rows carry. */
export type QueueSortable = {
    severity: number;
    created_at: string;
    id?: string;
};

/** Severity descending, then age ascending, then id ascending. Mirrors the SQL. */
export function byRoutedQueueOrder(a: QueueSortable, b: QueueSortable): number {
    if (a.severity !== b.severity) return b.severity - a.severity;

    const aCreated = Date.parse(a.created_at);
    const bCreated = Date.parse(b.created_at);
    if (aCreated !== bCreated) return aCreated - bCreated;

    const aId = a.id ?? "";
    const bId = b.id ?? "";
    return aId < bId ? -1 : aId > bId ? 1 : 0;
}

/** Ordered copy. Never sorts the caller's array in place. */
export function sortQueue<T extends QueueSortable>(rows: readonly T[]): T[] {
    return [...rows].sort(byRoutedQueueOrder);
}

/** The minimum severity that counts as an emergency, from `lib/campus.ts`'s band. */
export const EMERGENCY_SEVERITY = 9;

export function isEmergencyRow(row: QueueSortable): boolean {
    return row.severity >= EMERGENCY_SEVERITY;
}

/**
 * The three scopes the officer queue offers.
 *
 * `mine` is the routed work — what the map says this session is responsible for.
 * `unrouted` is nobody's, which is the state that must be visible rather than
 * inferred from absence. `all` is what `/officer/queue` showed before routing
 * existed and stays available precisely because a per-officer queue is a queue
 * that can hide a case the map forgot: the scope control is an addition on top of
 * the whole list, not a replacement for it.
 *
 * An officer's own queue must never be reachable by asking for somebody else's:
 * see `app/actions/routing.ts` `getMyRoutedQueue`, which takes no officer id, and
 * `get_my_routed_queue()`, which resolves `auth.uid()` inside the database.
 */
export const QUEUE_SCOPES = ["mine", "unrouted", "all"] as const;

export type QueueScope = (typeof QUEUE_SCOPES)[number];

export const DEFAULT_QUEUE_SCOPE: QueueScope = "all";

/** A query-string value that is not a scope falls back to `all` rather than throwing. */
export function parseQueueScope(value: string | null | undefined): QueueScope {
    return (QUEUE_SCOPES as readonly string[]).includes(value ?? "")
        ? (value as QueueScope)
        : DEFAULT_QUEUE_SCOPE;
}

export function isQueueScope(value: unknown): value is QueueScope {
    return typeof value === "string" && (QUEUE_SCOPES as readonly string[]).includes(value);
}

/**
 * Which cases a scope shows, as a predicate the client can also run.
 *
 * `mine` and `all` are decided by the server (RLS, and the shape of the read) and
 * this only ever narrows an already-authorised list; it is not an authorisation
 * mechanism and must never be described as one.
 */
export function matchesScope(scope: QueueScope, row: { isMine: boolean; isUnrouted: boolean }): boolean {
    if (scope === "mine") return row.isMine;
    if (scope === "unrouted") return row.isUnrouted;
    return true;
}
