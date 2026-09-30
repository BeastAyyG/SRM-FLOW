/**
 * The declared migration blocks, in one place.
 *
 * There is no migration runner in this repo: `supabase_schema.sql:1` tells a human to paste
 * these into the Supabase SQL editor, so apply order and ownership are encoded *only* in the
 * four-digit prefix. Three separate test files each kept their own copy of "which ranges are
 * legal", and the moment the lanes merged — schema, modules, routing, caution and timetable all
 * in one tree — the copies disagreed and three guards went red at once. A gap between blocks is
 * the thing worth catching, and it can only be caught against one list.
 *
 * Blocks are contiguous by design. Adding a lane means adding a row here, and every range test
 * picks it up.
 */

export type MigrationBlock = {
    /** Inclusive four-digit lower bound. */
    from: number;
    /** Inclusive four-digit upper bound. */
    to: number;
    owner: string;
};

export const MIGRATION_BLOCKS: readonly MigrationBlock[] = [
    { from: 1, to: 11, owner: "schema layer (identity, authz, visibility)" },
    { from: 100, to: 109, owner: "campus modules (tracking, SLA, lost & found, case actions)" },
    { from: 110, to: 119, owner: "complaint routing" },
    { from: 120, to: 129, owner: "caution money ledger" },
    { from: 200, to: 299, owner: "timetable and calendar sync" },
];

/**
 * The pre-migration legacy file. It is not idempotent and not re-runnable — it is the original
 * hand-run script that `0001` onward supersedes — so it is excluded from the per-file invariants
 * rather than quietly passing them.
 */
export const LEGACY_PREFIX = "2024";

export function migrationNumber(name: string): number | null {
    const match = /^(\d{4})/.exec(name);
    return match ? Number(match[1]) : null;
}

export function isLegacy(name: string): boolean {
    return name.startsWith(LEGACY_PREFIX);
}

/** The block a file belongs to, or null when it sits in an undeclared gap. */
export function blockOf(name: string): MigrationBlock | null {
    if (isLegacy(name)) return null;
    const number = migrationNumber(name);
    if (number === null) return null;
    return MIGRATION_BLOCKS.find((block) => number >= block.from && number <= block.to) ?? null;
}

/** Names that are neither in a declared block nor legacy — the list a guard should fail on. */
export function undeclared(names: readonly string[]): string[] {
    return names.filter((name) => !isLegacy(name) && blockOf(name) === null);
}

/** Every block that has no file, which usually means a lane forgot to ship its schema. */
export function emptyBlocks(names: readonly string[]): MigrationBlock[] {
    return MIGRATION_BLOCKS.filter(
        (block) =>
            !names.some((name) => {
                const number = migrationNumber(name);
                return number !== null && number >= block.from && number <= block.to;
            })
    );
}
