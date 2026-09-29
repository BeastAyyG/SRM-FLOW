import { describe, it, expect, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder, type MockClientConfig } from './helpers/supabase-mock';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

const { postUpdate, claimReport, getCampusReportsForOfficer } = await import('@/app/actions/officer');

const REPORT_ID = '11111111-2222-3333-4444-555555555555';
const OFFICER = { id: 'officer-1' };
const CITIZEN = { id: 'citizen-1' };
const PHOTO = 'https://mock.supabase.co/storage/v1/object/public/report-images/resolutions/x.jpg';

function install(extra: MockClientConfig = {}) {
    const client = createSupabaseMock({
        tables: {
            report_updates: { rows: [{ id: 'u1', type: 'resolution' }] },
            report_assignments: { rows: [{ id: 'a1', report_id: REPORT_ID }] },
            reports: { rows: [{ id: REPORT_ID }] },
        },
        ...extra,
    });
    supabaseMockHolder.client = client;
    return client;
}

describe('postUpdate — F4, the resolution photo', () => {
    it('refuses to close a report with no photo attached', async () => {
        const client = install({ user: OFFICER, role: 'official' });

        const result = await postUpdate(REPORT_ID, 'resolution', 'Fixed the tap');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
        // Nothing may be written: no update row, and the report must not be marked RESOLVED.
        expect(client.find('report_updates', 'insert')).toBeUndefined();
        expect(client.find('reports', 'update')).toBeUndefined();
    });

    it('closes a report when the proof photo is present', async () => {
        const client = install({ user: OFFICER, role: 'official' });

        const result = await postUpdate(REPORT_ID, 'resolution', 'Fixed the tap', PHOTO);

        expect(result.ok).toBe(true);
        expect(client.find('report_updates', 'insert')?.args[0]).toMatchObject({
            image_url: PHOTO,
            type: 'resolution',
            officer_id: OFFICER.id,
        });
        expect(client.find('reports', 'update')?.args[0]).toEqual({ status: 'RESOLVED' });
    });

    it('completes the assignment scoped to the acting officer', async () => {
        const client = install({ user: OFFICER, role: 'official' });

        await postUpdate(REPORT_ID, 'resolution', 'Done', PHOTO);

        const call = client.find('report_assignments', 'update');
        expect(call?.args[0]).toEqual({ status: 'COMPLETED' });
        expect(client.calls.filter((c) => c.table === 'report_assignments' && c.op === 'eq').map((c) => c.args)).toEqual([
            ['report_id', REPORT_ID],
            ['officer_id', OFFICER.id],
        ]);
    });

    it('still allows a progress update with no photo', async () => {
        install({ user: OFFICER, role: 'official' });

        await expect(postUpdate(REPORT_ID, 'progress', 'On site now')).resolves.toMatchObject({ ok: true });
    });

    it('rejects an empty description', async () => {
        install({ user: OFFICER, role: 'official' });

        const result = await postUpdate(REPORT_ID, 'progress', '   ', PHOTO);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
    });

    it('requires an officer, not merely a session', async () => {
        const client = install({ user: CITIZEN, role: 'citizen' });

        const result = await postUpdate(REPORT_ID, 'progress', 'I fixed it myself', PHOTO);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('forbidden');
        expect(client.find('report_updates', 'insert')).toBeUndefined();
    });
});

describe('claimReport', () => {
    it('attributes the assignment to the acting officer', async () => {        const client = install({ user: OFFICER, role: 'official' });

        const result = await claimReport(REPORT_ID);

        expect(result.ok).toBe(true);
        expect(client.find('report_assignments', 'insert')?.args[0]).toEqual({
            report_id: REPORT_ID,
            officer_id: OFFICER.id,
            status: 'ACTIVE',
        });
    });

    it('refuses an anonymous caller without writing', async () => {
        const client = install({ user: null });

        const result = await claimReport(REPORT_ID);

        expect(result.ok).toBe(false);
        expect(client.find('report_assignments', 'insert')).toBeUndefined();
    });
});

describe('getCampusReportsForOfficer — F7 fallback', () => {
    it('lists open reports for an officer whose GPS was denied', async () => {
        const client = install({ user: OFFICER, role: 'official' });

        const result = await getCampusReportsForOfficer();

        expect(result.ok).toBe(true);
        expect(client.find('reports', 'select')).toBeDefined();
        const predicates = client.calls
            .filter((c) => c.table === 'reports' && ['neq', 'order', 'gte', 'lte'].includes(c.op))
            .map((c) => c.args);
        // Resolved tickets are out, and nothing filters by where the officer is standing.
        expect(predicates).toContainEqual(['status', 'RESOLVED']);
        expect(predicates).toContainEqual(['severity', { ascending: false }]);
        expect(predicates).toContainEqual(['created_at', { ascending: true }]);
        expect(predicates.some((p) => p[0] === 'lat' || p[0] === 'lng')).toBe(false);
    });

    it('refuses an anonymous caller and a citizen', async () => {
        install({ user: null });
        const anonymous = await getCampusReportsForOfficer();
        expect(anonymous.ok).toBe(false);
        if (!anonymous.ok) expect(anonymous.code).toBe('unauthenticated');

        install({ user: CITIZEN, role: 'citizen' });
        const citizen = await getCampusReportsForOfficer();
        expect(citizen.ok).toBe(false);
        if (!citizen.ok) expect(citizen.code).toBe('forbidden');
    });
});
