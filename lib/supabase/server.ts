import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

function requiredEnv() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
        throw new Error(
            'Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY'
        );
    }
    return { url, key };
}

/**
 * Session-scoped client. It reads the caller's auth cookie, so `auth.uid()` resolves
 * and Postgres RLS evaluates as that user. Every write belongs behind this client.
 */
export async function createServerSupabase() {
    const { url, key } = requiredEnv();
    const cookieStore = await cookies();

    return createServerClient(url, key, {
        cookies: {
            getAll() {
                return cookieStore.getAll();
            },
            setAll(cookiesToSet) {
                try {
                    cookiesToSet.forEach(({ name, value, options }) =>
                        cookieStore.set(name, value, options)
                    );
                } catch {
                    // Reached when the refresh runs from a Server Component, where cookies
                    // are read-only. The browser already holds them and middleware.ts renews
                    // the session per request, so swallowing this is correct — not a no-op bug.
                }
            },
        },
    });
}
