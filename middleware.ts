import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { canAccessAdmin, getSafeRoute } from '@/lib/permissions'
import type { AppType, UserRole } from '@/lib/types/shared'
import { checkSingleSession, type ActiveSession } from '@/lib/auth/singleSession'
import { checkTwoStep, TWO_STEP_PATH, type TwoStepProfile } from '@/lib/auth/twoStep'

/**
 * Edge auth gate + session refresh for the Premium (/premium) and property apps and
 * the /admin console.
 *
 * Runs on /property/*, /premium/* and /admin/* page navigations (the matcher
 * excludes /api, static assets and _next). It refreshes the Supabase session
 * cookie and bounces unauthenticated visitors to /login (the one login page),
 * and logged-in non-admins away from /admin — so the
 * client layout can render the shell instantly without blocking on a network
 * auth check. Role/domain authorization stays in the API routes and layouts.
 *
 * Also enforces account activation: disabled/pending accounts are bounced with
 * ?reason=suspended.
 *
 * Two-step login (lib/auth/twoStep.ts): a session that still owes its code, or
 * an account that must set one up first, goes to /two-step.
 *
 * Agents are signed in on one device at a time (lib/auth/singleSession.ts):
 * the most recent sign-in becomes the active session and signs the others out;
 * an older session that still reaches a page is signed out here and sent to
 * /login?reason=elsewhere. Admins are exempt.
 */

type ProfileGuard = ActiveSession & TwoStepProfile & { status: string; role: UserRole; app_type: AppType }

async function fetchProfileGuard(userId: string): Promise<ProfileGuard | null> {
    try {
        const res = await fetch(
            // select=* (not a column list) so this keeps working before the
            // single-session columns exist: a missing column would fail the whole
            // lookup, and with it the disabled-account check.
            `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=*&limit=1`,
            {
                headers: {
                    apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
                    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY!}`,
                    Accept: 'application/json',
                },
            }
        )
        if (!res.ok) return null
        const rows: ProfileGuard[] = await res.json()
        return rows[0] ?? null
    } catch {
        return null
    }
}

export async function middleware(request: NextRequest) {
    let response = NextResponse.next({ request })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
                    response = NextResponse.next({ request })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        response.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    const { data: { user } } = await supabase.auth.getUser()

    // Redirects must carry over any cookies `setAll` wrote onto `response` above —
    // otherwise a session refreshed (and rotated) on this same request never reaches
    // the browser, leaving it stuck with a dead refresh token until cookies are cleared.
    const redirectTo = (url: URL) => {
        const redirectResponse = NextResponse.redirect(url)
        response.cookies.getAll().forEach(cookie => redirectResponse.cookies.set(cookie))
        return redirectResponse
    }

    const { pathname } = request.nextUrl
    const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/')
    // /login is the ONE login page for every plan and for admins; it sends each
    // user to their own home (homeRoute()). Signup stays per app because the
    // invite decides the plan. The old /insurance/login and /property/login
    // addresses are redirects in next.config.ts and never reach this code.
    const isAuthPage = pathname === '/premium/signup' || pathname === '/property/signup'
    const isProtected = isAdminPath || pathname.startsWith('/property/')
        || pathname === '/premium' || pathname.startsWith('/premium/')

    if (!user) {
        if (isProtected && !isAuthPage) {
            const url = request.nextUrl.clone()
            url.pathname = '/login'
            url.search = ''
            return redirectTo(url)
        }
    } else if (!isAuthPage) {
        // Skip this check on the signup pages. (/login itself is outside the matcher,
        // so a disabled user sent there with ?reason=suspended can't loop.)
        const profile = await fetchProfileGuard(user.id)

        if (profile?.status === 'disabled') {
            const url = request.nextUrl.clone()
            url.pathname = '/login'
            url.search = '?reason=suspended'
            return redirectTo(url)
        }

        // Before the single-session check, so a stolen password can't sign the
        // real person's device out.
        if (isProtected && await checkTwoStep(supabase, user, profile) !== 'ok') {
            const url = request.nextUrl.clone()
            url.pathname = TWO_STEP_PATH
            url.search = `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`
            return redirectTo(url)
        }

        // Signed in on another device since: sign this one out (clears the
        // cookies) and say why on the login page.
        if (isProtected && await checkSingleSession(supabase, user.id, profile) === 'replaced') {
            await supabase.auth.signOut({ scope: 'local' })
            const url = request.nextUrl.clone()
            url.pathname = '/login'
            url.search = '?reason=elsewhere'
            return redirectTo(url)
        }

        // Logged-in non-admins never get the admin console's HTML at all —
        // bounced to their own home before any admin page renders. If the
        // profile lookup itself failed (profile null), fall through: the admin
        // layout re-checks client-side and every /api/admin/* route enforces
        // requireAdminUser(), so data access never depends on this redirect.
        if (isAdminPath && profile && !canAccessAdmin(profile.role)) {
            const url = request.nextUrl.clone()
            url.pathname = getSafeRoute(profile.role, profile.app_type)
            url.search = ''
            return redirectTo(url)
        }
    }

    return response
}

export const config = {
    matcher: ['/property/:path*', '/premium/:path*', '/admin/:path*'],
}
