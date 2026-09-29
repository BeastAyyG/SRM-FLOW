import { vi } from 'vitest';

export type Row = Record<string, unknown>;
export type QueryError = { message: string; code?: string } | null;
export type QueryResult = { data: unknown; error: QueryError };

export type RecordedCall = {
    table: string | null;
    op: string;
    args: unknown[];
};

export type TableReply = {
    rows?: Row[];
    error?: QueryError;
};

export type MockClientConfig = {
    /** Value returned by auth.getUser(). Null means an anonymous request. */
    user?: Row | null;
    /** Convenience: the role row that `from('users').select('role')` should return. */
    role?: string | null;
    tables?: Record<string, TableReply>;
    rpc?: Record<string, { data?: unknown; error?: QueryError }>;
    /**
     * When set, every storage upload fails with this error. Used to prove a flow aborts
     * instead of continuing with a missing photo.
     */
    uploadError?: QueryError;
};

const PGRST116 = 'JSON object requested, multiple (or no) rows returned';

/**
 * Chains are recorded rather than executed: filters are logged so a test can assert
 * *which* predicate a write used (e.g. that an update is scoped by owner), while the
 * rows a call resolves to come from the config. Filtering the rows here would make the
 * mock's behaviour depend on filter semantics we are not testing.
 */
class QueryBuilder implements PromiseLike<QueryResult> {
    private op = 'select';

    constructor(
        private readonly table: string,
        private readonly reply: TableReply,
        private readonly calls: RecordedCall[],
        private readonly terminal: 'none' | 'single' | 'maybeSingle' = 'none'
    ) {}

    private record(op: string, args: unknown[]): this {
        this.calls.push({ table: this.table, op, args });
        return this;
    }

    select(columns?: string) {
        this.op = 'select';
        return this.record('select', [columns]);
    }
    insert(payload: Row | Row[]) {
        this.op = 'insert';
        return this.record('insert', [payload]);
    }
    update(payload: Row) {
        this.op = 'update';
        return this.record('update', [payload]);
    }
    delete() {
        this.op = 'delete';
        return this.record('delete', []);
    }
    upsert(payload: Row | Row[]) {
        this.op = 'upsert';
        return this.record('upsert', [payload]);
    }

    eq(column: string, value: unknown) {
        return this.record('eq', [column, value]);
    }
    neq(column: string, value: unknown) {
        return this.record('neq', [column, value]);
    }
    gt(column: string, value: unknown) {
        return this.record('gt', [column, value]);
    }
    gte(column: string, value: unknown) {
        return this.record('gte', [column, value]);
    }
    lt(column: string, value: unknown) {
        return this.record('lt', [column, value]);
    }
    lte(column: string, value: unknown) {
        return this.record('lte', [column, value]);
    }
    in(column: string, values: unknown[]) {
        return this.record('in', [column, values]);
    }
    is(column: string, value: unknown) {
        return this.record('is', [column, value]);
    }
    order(column: string, options?: { ascending?: boolean }) {
        return this.record('order', [column, options]);
    }
    limit(count: number) {
        return this.record('limit', [count]);
    }
    range(from: number, to: number) {
        return this.record('range', [from, to]);
    }

    single() {
        this.calls.push({ table: this.table, op: 'single', args: [] });
        return new QueryBuilder(this.table, this.reply, this.calls, 'single');
    }
    maybeSingle() {
        this.calls.push({ table: this.table, op: 'maybeSingle', args: [] });
        return new QueryBuilder(this.table, this.reply, this.calls, 'maybeSingle');
    }

    then<R1 = QueryResult, R2 = never>(
        onfulfilled?: ((value: QueryResult) => R1 | PromiseLike<R1>) | null,
        onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
    ): PromiseLike<R1 | R2> {
        return this.resolve().then(onfulfilled, onrejected);
    }

    private async resolve(): Promise<QueryResult> {
        if (this.reply.error) return { data: null, error: this.reply.error };

        const rows = this.reply.rows ?? [];

        if (this.terminal === 'single') {
            if (rows.length !== 1) return { data: null, error: { message: PGRST116, code: 'PGRST116' } };
            return { data: rows[0], error: null };
        }
        if (this.terminal === 'maybeSingle') {
            return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
    }
}

export type MockSupabaseClient = {
    from(table: string): QueryBuilder;
    rpc(name: string, args?: Row): Promise<QueryResult>;
    auth: {
        getUser(): Promise<{ data: { user: Row | null }; error: QueryError }>;
        signOut(): Promise<{ error: QueryError }>;
    };
    storage: {
        from(bucket: string): {
            upload(
                path: string,
                file: unknown,
                options?: Record<string, unknown>
            ): Promise<{ data: { path: string } | null; error: QueryError }>;
            remove(paths: string[]): Promise<{ data: unknown; error: QueryError }>;
            getPublicUrl(path: string): { data: { publicUrl: string } };
        };
    };
    /** Every recorded step, in call order. */
    calls: RecordedCall[];
    /** Steps filtered to one table and/or one op — the assertion helper tests use. */
    find(table: string, op: string): RecordedCall | undefined;
};

export function createSupabaseMock(config: MockClientConfig = {}): MockSupabaseClient {
    const calls: RecordedCall[] = [];
    const tables: Record<string, TableReply> = { ...(config.tables ?? {}) };

    if (config.role !== undefined && !tables.users) {
        tables.users = { rows: config.role === null ? [] : [{ role: config.role }] };
    }

    const client: MockSupabaseClient = {
        calls,
        from(table: string) {
            return new QueryBuilder(table, tables[table] ?? { rows: [] }, calls);
        },
        async rpc(name, args) {
            calls.push({ table: null, op: `rpc:${name}`, args: [args] });
            const reply = config.rpc?.[name];
            if (!reply) return { data: null, error: { message: `no rpc stub for ${name}` } };
            return { data: reply.data ?? null, error: reply.error ?? null };
        },
        auth: {
            async getUser() {
                calls.push({ table: null, op: 'auth.getUser', args: [] });
                return { data: { user: config.user ?? null }, error: null };
            },
            async signOut() {
                calls.push({ table: null, op: 'auth.signOut', args: [] });
                return { error: null };
            },
        },
        storage: {
            from(bucket: string) {
                return {
                    async upload(path, file) {
                        calls.push({ table: null, op: `storage.upload:${bucket}`, args: [path, file] });
                        if (config.uploadError) {
                            return { data: null, error: config.uploadError };
                        }
                        return { data: { path }, error: null };
                    },
                    async remove(paths) {
                        calls.push({ table: null, op: `storage.remove:${bucket}`, args: [paths] });
                        return { data: paths, error: null };
                    },
                    getPublicUrl(path: string) {
                        return {
                            data: {
                                publicUrl: `https://mock.supabase.co/storage/v1/object/public/${bucket}/${path}`,
                            },
                        };
                    },
                };
            },
        },
        find(table, op) {
            return calls.find((c) => c.table === table && c.op === op);
        },
    };

    return client;
}

/**
 * Mutable holder so a test file can install a client before importing the module under
 * test. Pair with a hoisted vi.mock of the factory the module uses:
 *
 *   const mock = createSupabaseMock({ user: { id: 'u1' }, role: 'official' });
 *   supabaseMockHolder.client = mock;
 */
export const supabaseMockHolder: { client: MockSupabaseClient | null } = { client: null };

export function requireMockClient(): MockSupabaseClient {
    if (!supabaseMockHolder.client) {
        throw new Error('supabase mock client not installed — set supabaseMockHolder.client first');
    }
    return supabaseMockHolder.client;
}

export { vi };
