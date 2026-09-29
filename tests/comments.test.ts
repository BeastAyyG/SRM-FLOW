import { describe, it, expect, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder, type MockClientConfig, type Row } from './helpers/supabase-mock';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

vi.mock('@/lib/supabase/read', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createAnonReadClient: () => requireMockClient() };
});

const { addCommentAction, getCommentsAction } = await import('@/app/actions/comments');

const REPORT_ID = '11111111-2222-3333-4444-555555555555';
const CITIZEN = { id: 'citizen-1' };

const storedComment: Row = {
    id: 'c-1',
    report_id: REPORT_ID,
    user_id: CITIZEN.id,
    user_name: 'Rahul S.',
    content: 'Third week running now.',
    created_at: '2026-09-29T10:00:00.000Z',
};

function form(values: Record<string, string>) {
    return { get: (key: string) => values[key] ?? null } as unknown as FormData;
}

function install(config: MockClientConfig) {
    const client = createSupabaseMock({
        tables: {
            comments: { rows: [storedComment] },
            users: { rows: [{ name: 'Rahul S.' }] },
        },
        ...config,
    });
    supabaseMockHolder.client = client;
    return client;
}

describe('addCommentAction — F1 attribution', () => {
    it('refuses an anonymous caller and writes nothing', async () => {
        const client = install({ user: null });

        const result = await addCommentAction(form({ reportId: REPORT_ID, content: 'hello' }));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('unauthenticated');
        expect(client.find('comments', 'insert')).toBeUndefined();
    });

    it('attributes the comment to the session user, not to "anonymous"', async () => {
        const client = install({ user: CITIZEN });

        const result = await addCommentAction(form({ reportId: REPORT_ID, content: '  Third week running.  ' }));

        expect(result.ok).toBe(true);
        const payload = client.find('comments', 'insert')?.args[0] as Record<string, unknown>;
        expect(payload).toEqual({
            report_id: REPORT_ID,
            user_id: CITIZEN.id,
            user_name: 'Rahul S.',
            content: 'Third week running.',
        });
    });

    it('takes the display name from the profile, so a forged userName cannot impersonate', async () => {
        const client = install({ user: CITIZEN });

        await addCommentAction(
            form({ reportId: REPORT_ID, content: 'fine', userName: 'The Officer' })
        );

        const payload = client.find('comments', 'insert')?.args[0] as Record<string, unknown>;
        expect(payload.user_name).toBe('Rahul S.');
    });

    it('labels a profile with no name rather than leaving it blank', async () => {
        const client = createSupabaseMock({
            user: CITIZEN,
            tables: { comments: { rows: [storedComment] }, users: { rows: [{ name: null }] } },
        });
        supabaseMockHolder.client = client;

        await addCommentAction(form({ reportId: REPORT_ID, content: 'fine' }));

        const payload = client.find('comments', 'insert')?.args[0] as Record<string, unknown>;
        expect(payload.user_name).toBe('Resident');
    });

    it('returns the stored row instead of a client-side invention', async () => {
        install({ user: CITIZEN });

        const result = await addCommentAction(form({ reportId: REPORT_ID, content: 'fine' }));

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toEqual(storedComment);
    });

    it('reports failure when RLS silently drops the insert', async () => {
        install({ user: CITIZEN, tables: { comments: { rows: [] }, users: { rows: [{ name: 'R' }] } } });

        const result = await addCommentAction(form({ reportId: REPORT_ID, content: 'fine' }));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('rls_blocked');
    });

    it.each([
        ['an empty comment', { reportId: REPORT_ID, content: '   ' }],
        ['a missing comment', { reportId: REPORT_ID }],
        ['a non-uuid report id', { reportId: '../../etc/passwd', content: 'fine' }],
    ])('rejects %s before touching the database', async (_name, values) => {
        const client = install({ user: CITIZEN });

        const result = await addCommentAction(form(values as Record<string, string>));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
        expect(client.find('comments', 'insert')).toBeUndefined();
    });

    it('rejects an over-long comment', async () => {
        const client = install({ user: CITIZEN });

        const result = await addCommentAction(form({ reportId: REPORT_ID, content: 'a'.repeat(501) }));

        expect(result.ok).toBe(false);
        expect(client.find('comments', 'insert')).toBeUndefined();
    });
});

describe('getCommentsAction', () => {
    it('reads the thread for one report, oldest first', async () => {
        const client = install({ user: null });

        const result = await getCommentsAction(REPORT_ID);

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toEqual([storedComment]);
        expect(client.find('comments', 'select')).toBeDefined();
        expect(client.calls.filter((c) => c.table === 'comments' && (c.op === 'eq' || c.op === 'order')).map((c) => c.args))
            .toEqual([
                ['report_id', REPORT_ID],
                ['created_at', { ascending: true }],
            ]);
    });

    it('rejects a non-uuid report id without querying', async () => {
        const client = install({ user: null });

        const result = await getCommentsAction('1; drop table comments');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
        expect(client.find('comments', 'select')).toBeUndefined();
    });
});
