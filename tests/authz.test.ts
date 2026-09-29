import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSupabaseMock, supabaseMockHolder } from './helpers/supabase-mock';
import { getRole, requireOfficer, requireUser } from '@/lib/supabase/session';

vi.mock('@/lib/supabase/server', async () => {
    const { requireMockClient } = await import('./helpers/supabase-mock');
    return { createServerSupabase: async () => requireMockClient() };
});

const OFFICER = { id: 'officer-1' };
const CITIZEN = { id: 'citizen-1' };

describe('requireUser', () => {
    beforeEach(() => {
        supabaseMockHolder.client = createSupabaseMock({ user: null });
    });

    it('rejects an anonymous request with a machine-readable code', async () => {
        const result = await requireUser();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('unauthenticated');
    });
});

describe('getRole', () => {
    it('returns the role for a user that has a public.users row', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: OFFICER, role: 'official' });

        await expect(getRole(OFFICER.id)).resolves.toBe('official');
    });

    it('returns null rather than throwing when public.users has no row (the F11 shape)', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: CITIZEN, role: null });

        await expect(getRole(CITIZEN.id)).resolves.toBeNull();
    });

    it('reads with maybeSingle so zero rows is not a PostgREST error', async () => {
        const client = createSupabaseMock({ user: CITIZEN, role: null });
        supabaseMockHolder.client = client;

        await getRole(CITIZEN.id);

        expect(client.find('users', 'maybeSingle')).toBeDefined();
        expect(client.find('users', 'single')).toBeUndefined();
        expect(client.find('users', 'eq')?.args).toEqual(['id', CITIZEN.id]);
    });
});

describe('requireOfficer', () => {
    it('refuses an anonymous caller', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: null });

        const result = await requireOfficer();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('unauthenticated');
    });

    it('refuses a signed-in citizen', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: CITIZEN, role: 'citizen' });

        const result = await requireOfficer();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('forbidden');
    });

    it('refuses when no users row exists at all, instead of crashing', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: CITIZEN, role: null });

        const result = await requireOfficer();
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('forbidden');
    });

    it('admits an official and carries the principal through', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: OFFICER, role: 'official' });

        const result = await requireOfficer();
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.data.role).toBe('official');
            expect(result.data.user.id).toBe(OFFICER.id);
        }
    });

    it('admits an admin', async () => {
        supabaseMockHolder.client = createSupabaseMock({ user: OFFICER, role: 'admin' });

        await expect(requireOfficer()).resolves.toMatchObject({ ok: true });
    });
});
