import { describe, it, expect, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder, type MockClientConfig } from './helpers/supabase-mock';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { submitReportAction } = await import('@/app/actions/submit-report');

const REPORT_ID = '11111111-2222-3333-4444-555555555555';

/**
 * A hand-rolled FormData stand-in: jsdom's FormData stringifies anything that is not a real
 * Blob, which would destroy the fake File before the action could read it.
 */
function form(values: Record<string, unknown>) {
    return { get: (key: string) => values[key] ?? null } as unknown as FormData;
}

function imageFile(bytes: number[] = [1, 2, 3, 4, 5, 6, 7, 8]) {
    const data = new Uint8Array(bytes);
    return {
        name: 'photo.jpg',
        type: 'image/jpeg',
        size: data.length,
        arrayBuffer: async () => data.buffer as ArrayBuffer,
    } as unknown as File;
}

const base = {
    category: 'Cleanliness',
    description: 'Bin overflowing outside the hostel gate',
    severity: '6',
    lat: '12.6916',
    lng: '80.2094',
};

function install(config: MockClientConfig) {
    const client = createSupabaseMock({
        tables: { reports: { rows: [{ id: REPORT_ID }] } },
        ...config,
    });
    supabaseMockHolder.client = client;
    return client;
}

describe('submitReportAction — F10, no simulated success', () => {
    it('returns the discriminated result rather than a success flag', async () => {
        install({ user: null });
        const result = await submitReportAction(form(base));

        expect(result.ok).toBe(true);
        // The deleted branch returned { success: true, message: "Report processed (Mock)" }.
        // Nothing on this shape may look like it.
        expect(result).not.toHaveProperty('success');
        expect(result).not.toHaveProperty('message');
        if (result.ok) expect(result.data).toBe(REPORT_ID);
    });

    it('fails loudly instead of reporting success when the insert is rejected', async () => {
        install({ user: null, tables: { reports: { error: { message: 'permission denied' } } } });

        const result = await submitReportAction(form(base));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('db');
    });

    it('treats zero affected rows as a failure, because RLS reports no error', async () => {
        install({ user: null, tables: { reports: { rows: [] } } });

        const result = await submitReportAction(form(base));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('rls_blocked');
    });
});

describe('submitReportAction — authorship', () => {
    it('files under the session user and ignores a client-supplied id', async () => {
        const client = install({ user: { id: 'u-9' } });

        await submitReportAction(form({ ...base, user_id: 'someone-else' }));

        expect(client.find('reports', 'insert')?.args[0]).toMatchObject({ user_id: 'u-9' });
    });

    it('still allows an anonymous report, filed with a null author', async () => {
        const client = install({ user: null });

        const result = await submitReportAction(form({ ...base, user_id: 'someone-else' }));

        expect(result.ok).toBe(true);
        expect(client.find('reports', 'insert')?.args[0]).toMatchObject({ user_id: null });
    });
});

describe('submitReportAction — photo and location', () => {
    it('aborts the submission when the photo upload fails, instead of filing a bare row', async () => {
        const client = install({ user: null, uploadError: { message: 'bucket unavailable' } });

        const result = await submitReportAction(form({ ...base, image: imageFile() }));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('db');
        expect(client.find('reports', 'insert')).toBeUndefined();
    });

    it('stores the shared fingerprint alongside the photo', async () => {
        const { hashImageFile } = await import('@/lib/image-hash');
        const file = imageFile();
        const client = install({ user: null });

        await submitReportAction(form({ ...base, image: file }));

        const payload = client.find('reports', 'insert')?.args[0] as Record<string, unknown>;
        expect(payload.image_hash).toBe(await hashImageFile(file));
        expect(payload.image_url).toContain('report-images/reports/');
    });

    it('rejects a missing location before touching storage or the database', async () => {
        const client = install({ user: null });

        const withoutLat = { ...base } as Record<string, unknown>;
        delete withoutLat.lat;
        const result = await submitReportAction(form(withoutLat));

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('validation');
        expect(client.find('reports', 'insert')).toBeUndefined();
        expect(client.calls.some((c) => c.op.startsWith('storage.upload'))).toBe(false);
    });

    it('rejects a non-image attachment', async () => {
        const client = install({ user: null });
        const notAnImage = { ...imageFile(), type: 'application/x-sh' } as unknown as File;

        const result = await submitReportAction(form({ ...base, image: notAnImage }));

        expect(result.ok).toBe(false);
        expect(client.find('reports', 'insert')).toBeUndefined();
    });
});
