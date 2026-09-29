export type ActionErrorCode =
    | 'unauthenticated'
    | 'forbidden'
    | 'not_found'
    | 'validation'
    /** Row Level Security rejected the write. Surfaces as zero affected rows, not an error. */
    | 'rls_blocked'
    | 'db';

export type ActionResult<T> =
    | { ok: true; data: T }
    | { ok: false; error: string; code: ActionErrorCode };

export function ok<T>(data: T): ActionResult<T> {
    return { ok: true, data };
}

export function fail<T = never>(code: ActionErrorCode, error: string): ActionResult<T> {
    return { ok: false, error, code };
}
