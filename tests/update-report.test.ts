import { describe, it, expect, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder, type MockClientConfig } from './helpers/supabase-mock';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { updateReportStatusAction } = await import('@/app/actions/update-report');
const { upvoteReportAction } = await import('@/app/actions/upvote');
const { getPublicReportUpdates } = await import('@/app/actions/get-updates');

const REPORT_ID = '11111111-2222-3333-4444-555555555555';
const OFFICER = { id: 'officer-1' };
const CITIZEN = { id: 'citizen-1' };

function install(config: MockClientConfig) {
    const client = createSupabaseMock(config);
    supabaseMockHolder.client = client;
    return client;
}

describe('updateReportStatusAction — F5', () => {
    it('rejects an anonymous caller and never issues the write', async () => {
        const client = install({ user: null, tables: { reports: { rows: [{ id: REPORT_ID }] } } });

        const result = await updateReportStatusAction(REPORT_ID, 'RESOLVED');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('unauthenticated');
        expect(client.find('reports', 'update')).toBeUndefined();
    });

    it('rejects a signed-in citizen and never issues the write', async () => {
        const client = install({ user: CITIZEN, role: 'citizen', tables: { reports: { rows: [{ id: REPORT_ID }] } } });

        const result = await updateReportStatusAction(REPORT_ID, 'RESOLVED');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('forbidden');
        expect(client.find('reports', 'update')).toBeUndefined();
    });

    it('lets an officer through and scopes the write to that report id', async () => {
        const client = install({ user: OFFICER, role: 'official', tables: { reports: { rows: [{ id: REPORT_ID }] } } });

        const result = await updateReportStatusAction(REPORT_ID, 'IN_PROGRESS');

        expect(result.ok).toBe(true);
        expect(client.find('reports', 'update')?.args[0]).toEqual({ status: 'IN_PROGRESS' });
        expect(client.find('reports', 'eq')?.args).toEqual(['id', REPORT_ID]);
    });

    it('reports failure when RLS blocks the write, instead of claiming success', async () => {
        // RLS rejects an update by returning zero rows rather than an error, so without the
        // .select() round-trip this path was indistinguishable from a committed write.
        install({ user: OFFICER, role: 'official', tables: { reports: { rows: [] } } });

        const result = await updateReportStatusAction(REPORT_ID, 'RESOLVED');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('rls_blocked');
    });
});

describe('upvoteReportAction — F2', () => {
    const voted = { data: { upvotes: 3, alreadyVoted: false } };

    it('persists the vote through the narrow RPC rather than a table update', async () => {
        const client = install({ user: CITIZEN, rpc: { upvote_report: voted } });

        const result = await upvoteReportAction(REPORT_ID);

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toEqual({ upvotes: 3, alreadyVoted: false });
        expect(client.calls.find((c) => c.op === 'rpc:upvote_report')?.args[0]).toEqual({
            p_report_id: REPORT_ID,
        });
        // The whole point of 0006/0011: a vote must never travel through an UPDATE on reports,
        // which is the write that let anyone close a complaint.
        expect(client.find('reports', 'update')).toBeUndefined();
    });

    it('requires a session, which the counter before 0011 did not', async () => {
        const client = install({ user: null, rpc: { upvote_report: voted } });

        const result = await upvoteReportAction(REPORT_ID);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('unauthenticated');
        expect(client.calls.some((c) => c.op === 'rpc:upvote_report')).toBe(false);
    });

    it('reports the stored total unchanged on a second vote by the same user', async () => {
        // 0011 inserts on conflict do nothing, so the database hands back the same count with
        // alreadyVoted true. The action must surface that rather than pretend it incremented.
        const client = install({ user: CITIZEN, rpc: { upvote_report: { data: { upvotes: 3, alreadyVoted: true } } } });

        const result = await upvoteReportAction(REPORT_ID);

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toEqual({ upvotes: 3, alreadyVoted: true });
        expect(client.calls.filter((c) => c.op === 'rpc:upvote_report')).toHaveLength(1);
    });

    it('refuses to claim success when the function returns no state', async () => {
        install({ user: CITIZEN, rpc: { upvote_report: { data: null } } });

        const result = await upvoteReportAction(REPORT_ID);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('db');
    });

    it('rejects a non-uuid id before it reaches the database', async () => {
        const client = install({ user: CITIZEN, rpc: { upvote_report: voted } });

        const result = await upvoteReportAction('1; drop table reports');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
        expect(client.calls.some((c) => c.op === 'rpc:upvote_report')).toBe(false);
    });
});

describe('getPublicReportUpdates — F12', () => {
    it('reads the note-filtered view, not the raw table', async () => {
        const client = install({
            user: null,
            tables: {
                report_updates_public: { rows: [{ id: 'u1', type: 'progress', officer_name: 'Officer A' }] },
            },
        });

        const result = await getPublicReportUpdates(REPORT_ID);

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toHaveLength(1);
        expect(client.calls.some((c) => c.table === 'report_updates_public')).toBe(true);
        expect(client.calls.some((c) => c.table === 'report_updates')).toBe(false);
    });
});
