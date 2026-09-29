
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { DEMO_GRANTS_OFFICER_ACCESS } from '@/lib/demo/flags'

export async function middleware(request: NextRequest) {
    // Demo mode: there is no Supabase project behind this run, so the officer
    // gate cannot be evaluated. Skip it rather than redirecting every /officer URL
    // to /login and making the console undemonstrable.
    //
    // It reads the SAME flag the pages read, rather than re-testing the env
    // variable here. Two definitions of "are we demoing" is how you get a request
    // that the gate thinks is live — so it calls createServerClient with no URL
    // and throws — while the page underneath it thinks it is a demo and renders a
    // seeded queue.
    //
    // DEMO_GRANTS_OFFICER_ACCESS, not DEMO_MODE: a production build that asked for
    // demo data still has to clear the role check. See lib/demo/flags.ts.
    if (DEMO_GRANTS_OFFICER_ACCESS) {
        // Surfaces that can only work against a real database point at the
        // queue instead, so no link in the demo dead-ends on a spinner.
        const path = request.nextUrl.pathname;
        if (path === '/officer' || path === '/officer/nearby') {
            return NextResponse.redirect(new URL('/officer/queue', request.url));
        }
        return NextResponse.next();
    }

    let response = NextResponse.next({
        request: {
            headers: request.headers,
        },
    })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                get(name: string) {
                    return request.cookies.get(name)?.value
                },
                set(name: string, value: string, options: CookieOptions) {
                    request.cookies.set({
                        name,
                        value,
                        ...options,
                    })
                    response = NextResponse.next({
                        request: {
                            headers: request.headers,
                        },
                    })
                    response.cookies.set({
                        name,
                        value,
                        ...options,
                    })
                },
                remove(name: string, options: CookieOptions) {
                    request.cookies.set({
                        name,
                        value: '',
                        ...options,
                    })
                    response = NextResponse.next({
                        request: {
                            headers: request.headers,
                        },
                    })
                    response.cookies.set({
                        name,
                        value: '',
                        ...options,
                    })
                },
            },
        }
    )

    const { data: { user } } = await supabase.auth.getUser()

    // Protect /officer route
    if (request.nextUrl.pathname.startsWith('/officer')) {
        if (!user) {
            return NextResponse.redirect(new URL('/login', request.url))
        }

        // Check if user has 'official' or 'admin' role
        const { data: userData, error } = await supabase
            .from('users')
            .select('role')
            .eq('id', user.id)
            .single()

        const isOfficial = userData?.role === 'official' || userData?.role === 'admin';

        if (error || !isOfficial) {
            // Redirect unauthorized users to home or a specific unauthorized page
            return NextResponse.redirect(new URL('/', request.url)) // Or /unauthorized
        }
    }

    // Protect /profile route
    if (request.nextUrl.pathname.startsWith('/profile') && !user) {
        // For profile, we might want to allow anon access or redirect
        return NextResponse.redirect(new URL('/login', request.url))
    }

    return response
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
