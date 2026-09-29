import type { User } from '@supabase/supabase-js';
import type { UserRole } from '@/lib/types';
import { fail, ok, type ActionResult } from '@/lib/action-result';
import { createServerSupabase } from './server';

const OFFICER_ROLES: UserRole[] = ['official', 'admin'];

export async function getSessionUser(): Promise<User | null> {
    const supabase = await createServerSupabase();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    return user ?? null;
}

export async function requireUser(): Promise<ActionResult<User>> {
    const user = await getSessionUser();
    return user ? ok(user) : fail('unauthenticated', 'Unauthorized');
}

/**
 * Reads `public.users.role`. That table is empty until fix F11 lands the trigger that
 * populates it, so a missing row is a normal case, not an error: it means "not an
 * officer". Uses maybeSingle() because .single() raises PGRST116 on zero rows, which is
 * the bug that currently redirects every real session away from /officer.
 */
export async function getRole(userId: string): Promise<UserRole | null> {
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.from('users').select('role').eq('id', userId).maybeSingle();

    if (error) {
        console.error('Failed to read user role:', error.message);
        return null;
    }

    const role = data?.role;
    return typeof role === 'string' ? (role as UserRole) : null;
}

export type OfficerPrincipal = { user: User; role: UserRole };

export async function requireOfficer(): Promise<ActionResult<OfficerPrincipal>> {
    const userResult = await requireUser();
    if (!userResult.ok) return fail(userResult.code, userResult.error);

    const role = await getRole(userResult.data.id);
    if (!role || !OFFICER_ROLES.includes(role)) {
        return fail('forbidden', 'Unauthorized: Officials only');
    }

    return ok({ user: userResult.data, role });
}
