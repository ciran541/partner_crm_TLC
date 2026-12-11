import { NextResponse } from 'next/server'
import { requirePropertyUser } from '@/lib/auth/requirePropertyUser'
import { buildAuthUrl } from '@/lib/google/oauth'
import { makeOAuthState, OAUTH_STATE_COOKIE, oauthStateCookieOptions } from '@/lib/google/oauthState'

/**
 * GET /api/property/google/auth
 * Initiates the Google OAuth flow for an agent to connect their Google Calendar.
 * Redirects the browser to Google's consent screen, with a one-time state that
 * the callback checks against this browser's cookie (CSRF protection).
 */
export async function GET() {
    const auth = await requirePropertyUser()
    if (!auth.authorized) return auth.response

    try {
        const { state, cookieValue } = makeOAuthState('property', auth.userId)
        const res = NextResponse.redirect(buildAuthUrl(state))
        res.cookies.set(OAUTH_STATE_COOKIE, cookieValue, oauthStateCookieOptions)
        return res
    } catch (err) {
        console.error('[Google auth] failed to build auth URL:', err)
        return NextResponse.json(
            { error: 'Google Calendar integration is not configured' },
            { status: 503 }
        )
    }
}
