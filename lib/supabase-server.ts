import { createAnonReadClient } from '@/lib/supabase/read';

/**
 * @deprecated Prefer `createServerSupabase()` from `@/lib/supabase/server` for anything
 * that writes. This returns an anon, sessionless client: `auth.uid()` is always null, so
 * a write through it runs as the `anon` role and succeeds only because a policy allows it.
 * Kept as the export name its five existing call sites import.
 */
export const createClient = () => createAnonReadClient();
