import { createClient } from '@supabase/supabase-js';

/**
 * Anonymous, sessionless read client. `auth.uid()` is always null here, so any write
 * made through it runs as the `anon` role and succeeds only if a policy allows it —
 * which is exactly how the F5 unauthenticated `RESOLVED` write was possible.
 *
 * Mutating code must use createServerSupabase() instead.
 */
export function createAnonReadClient() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
        throw new Error(
            'Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY'
        );
    }

    return createClient(url, key, {
        auth: { persistSession: false },
    });
}
