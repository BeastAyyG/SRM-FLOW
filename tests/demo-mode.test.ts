import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * The flag is computed at module scope from process.env, so each case re-imports it
 * with the environment it describes. `NODE_ENV` is read by Next itself, hence the
 * explicit stub rather than a mutation that would leak into other files.
 */
async function flagsUnder(env: {
    nodeEnv: string;
    demo?: string;
    supabaseUrl?: string;
}) {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', env.nodeEnv);
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', env.demo ?? '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', env.supabaseUrl ?? '');
    return import('@/lib/demo/flags');
}

afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
});

describe('demo mode', () => {
    it('renders seeded data on a laptop with no database configured', async () => {
        const { DEMO_MODE } = await flagsUnder({ nodeEnv: 'development' });
        expect(DEMO_MODE).toBe(true);
    });

    it('stays off when a real database is configured and demo was not asked for', async () => {
        const { DEMO_MODE } = await flagsUnder({
            nodeEnv: 'development',
            supabaseUrl: 'https://real-project.supabase.co',
        });
        expect(DEMO_MODE).toBe(false);
    });

    // The regression this exists to prevent: a production deploy that forgot the
    // Supabase URL used to conclude it was demoing, publish twelve invented
    // complaints on the public feed, and leave /officer wide open.
    it('does not enable itself in production just because the URL is missing', async () => {
        const { DEMO_MODE, DEMO_GRANTS_OFFICER_ACCESS } = await flagsUnder({
            nodeEnv: 'production',
        });
        expect(DEMO_MODE).toBe(false);
        expect(DEMO_GRANTS_OFFICER_ACCESS).toBe(false);
    });

    it('renders demo data in production only when explicitly opted in', async () => {
        const { DEMO_MODE } = await flagsUnder({
            nodeEnv: 'production',
            demo: '1',
            supabaseUrl: 'https://real-project.supabase.co',
        });
        expect(DEMO_MODE).toBe(true);
    });

    // An opted-in production demo shows fake cases; it must not also hand out fake
    // authority, because the officer gate reads a database that is not there.
    it('never grants officer access in production, even when demo was opted in', async () => {
        const { DEMO_MODE, DEMO_GRANTS_OFFICER_ACCESS } = await flagsUnder({
            nodeEnv: 'production',
            demo: '1',
        });
        expect(DEMO_MODE).toBe(true);
        expect(DEMO_GRANTS_OFFICER_ACCESS).toBe(false);
    });

    it('grants officer access in a non-production demo, which is what makes it showable', async () => {
        const { DEMO_MODE, DEMO_GRANTS_OFFICER_ACCESS } = await flagsUnder({
            nodeEnv: 'test',
            demo: '1',
        });
        expect(DEMO_MODE).toBe(true);
        expect(DEMO_GRANTS_OFFICER_ACCESS).toBe(true);
    });
});
