import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import {
    OAuthConfigError,
    readCallbackQuery,
    stateLooksWellFormed,
} from '@/lib/timetable/google-auth';
import {
    clearReturnPath,
    readReturnPath,
    requireSession,
    SessionUnavailableError,
} from '@/lib/timetable/server/session';
import { completeAuthorization, storeTokens } from '@/lib/timetable/server/google-oauth';
import { readPrimaryCalendar } from '@/lib/timetable/server/google-calendar';
import { upsertConnection } from '@/lib/timetable/server/repository';

/**
 * The Google callback.
 *
 * Rules this route exists to hold:
 * - a missing, malformed or already-consumed `state` is rejected before anything is
 *   exchanged, and a mismatch is rejected by the single-use redeem, which is the
 *   only place the stored hash is compared;
 * - PKCE stays enforced: the verifier is read back from the state row by
 *   `completeAuthorization` and sent with the exchange, never from the request;
 * - no credential is ever named here, echoed in a body, or written to a log. The
 *   only outputs are redirects, and the only thing the URL carries back is a short
 *   status word the timetable screen turns into a sentence.
 */

/** The vocabulary the screen has copy for. Nothing user-generated, nothing secret. */
type Status = 'connected' | 'denied' | 'state' | 'failed';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
    const query = readCallbackQuery(request.nextUrl);

    if (query.error) {
        return redirect(request, query.error === 'access_denied' ? 'denied' : 'failed');
    }
    if (!query.code) return redirect(request, 'failed');
    if (!stateLooksWellFormed(query.state)) return redirect(request, 'state');

    let session: Awaited<ReturnType<typeof requireSession>>;
    try {
        session = await requireSession();
    } catch (error) {
        // No session means nobody can own the connection being made. Send them to
        // sign in rather than creating an orphaned credential row.
        if (error instanceof SessionUnavailableError) {
            return NextResponse.redirect(new URL('/login', request.url));
        }
        return redirect(request, 'failed');
    }

    const state = query.state as string;
    try {
        // Redeem (single use, hash-matched, owner-matched, expiry-checked in SQL),
        // then exchange the code with the stored PKCE verifier.
        const { tokens, nonce } = await completeAuthorization(session.supabase, { code: query.code as string, state });
        await storeTokens(session.supabase, session.userId, tokens, nonce);

        // Ask Google which calendar this actually is, so the consent promise the
        // student read — "this calendar gets written to" — is a fact, not a guess.
        let calendarId = 'primary';
        let calendarLabel = '';
        try {
            const info = await readPrimaryCalendar(session.supabase, session.userId);
            calendarId = info.id;
            calendarLabel = info.label;
        } catch {
            // Connected, but we could not name the calendar. The screen shows the
            // id it has and the sync will surface a real error if there is one.
        }

        await upsertConnection(session.supabase, session.userId, {
            calendarId,
            calendarLabel,
            grantedScopes: tokens.scope,
        });

        const returnTo = await readReturnPath();
        await clearReturnPath();
        return NextResponse.redirect(new URL(`${returnTo}?tt=connected`, request.url));
    } catch (error) {
        if (error instanceof OAuthConfigError) {
            return redirect(request, error.code === 'bad_state' ? 'state' : 'failed');
        }
        // The message may quote the provider, which may quote the request, so the
        // only thing that leaves is the status word. A previous working connection
        // is deliberately left as it was: this attempt failed, not their account.
        return redirect(request, 'failed');
    }
}

function redirect(request: NextRequest, status: Status): NextResponse {
    const url = new URL(request.nextUrl.origin);
    url.pathname = '/timetable';
    url.searchParams.set('tt', status);
    return NextResponse.redirect(url);
}
