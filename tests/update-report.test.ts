import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder, type MockClientConfig } from './helpers/supabase-mock';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { updateReportStatusAction } = await import('@/app/actions/update-report');
const { upvoteReportAction } = await import('@/app/actions/worker-1-upvote');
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
    beforeEach(() => {
        install({ user: null, rpc: { upvote_report: { data: 3 } } });
    });

    it('persists the vote through the narrow RPC rather than a table update', async () => {
        const client = install({ user: null, rpc: { upvote_report: { data: 3 } } });

        const result = await upvoteReportAction(REPORT_ID);

        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data).toBe(3);
        expect(client.calls.find((c) => c.op === 'rpc:upvote_report')?.args[0]).toEqual({
            p_report_id: REPORT_ID,
        });
        expect(client.find('reports', 'update')).toBeUndefined();
    });

    it('accepts an anonymous voter, since voting is the one public write left', async () => {
        const result = await upvoteReportAction(REPORT_ID);
        expect(result.ok).toBe(true);
    });

    it('rejects a non-uuid id before it reaches the database', async () => {
        const client = install({ user: null, rpc: { upvote_report: { data: 3 } } });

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
