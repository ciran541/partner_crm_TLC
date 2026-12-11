import { NextResponse } from 'next/server'
import { requireInsuranceUser } from '@/lib/auth/requireInsuranceUser'
import { buildAuthUrl } from '@/lib/google/oauth'
import { makeOAuthState, OAUTH_STATE_COOKIE, oauthStateCookieOptions } from '@/lib/google/oauthState'

/**
 * GET /api/insurance/google/auth
 * Starts the Google OAuth flow for an insurance agent to connect their calendar.
 * Uses the shared callback; the one-time state (cookie + Google's `state`) is
 * checked there, and its "insurance." prefix routes the redirect back here.
 */
export async function GET() {
    const auth = await requireInsuranceUser()
    if (!auth.authorized) return auth.response

    try {
        const { state, cookieValue } = makeOAuthState('insurance', auth.userId)
        const res = NextResponse.redirect(buildAuthUrl(state))
        res.cookies.set(OAUTH_STATE_COOKIE, cookieValue, oauthStateCookieOptions)
        return res
    } catch (err) {
        console.error('[Insurance Google auth] failed to build auth URL:', err)
        return NextResponse.json({ error: 'Google Calendar integration is not configured' }, { status: 503 })
    }
}
