import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getServerUser } from '@/lib/auth/getUser'
import { exchangeCodeForTokens } from '@/lib/google/oauth'
import { checkOAuthState, oauthStateApp, OAUTH_STATE_COOKIE, oauthStateCookieOptions } from '@/lib/google/oauthState'
import { createAdminClient } from '@/lib/supabase/admin'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

/**
 * GET /api/property/google/callback?code=...&state=<app>.<nonce>
 * Shared Google OAuth callback for BOTH apps (the OAuth redirect_uri is a single
 * fixed value). Stores the refresh_token on the authenticated user's profile and
 * redirects back to the profile page of whichever app started the flow.
 *
 * The code is used ONLY when `state` matches the one-time cookie the start route
 * set in this browser for this user (audit 6.6, lib/google/oauthState.ts):
 * otherwise a crafted link could connect someone else's Google account.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url)
    const code = searchParams.get('code')
    const error = searchParams.get('error')
    const state = searchParams.get('state')

    const profileUrl = oauthStateApp(state) === 'insurance'
        ? `${APP_URL}/premium/profile`
        : `${APP_URL}/property/profile`

    // Any authenticated user may connect their OWN calendar; the token is stored
    // on their own profile row only.
    const { user } = await getServerUser()
    if (!user) {
        return NextResponse.redirect(`${APP_URL}/login`)
    }

    // One-time: read it, then always clear it, whatever happens next.
    const cookieValue = (await cookies()).get(OAUTH_STATE_COOKIE)?.value
    const done = (url: string) => {
        const res = NextResponse.redirect(url)
        res.cookies.set(OAUTH_STATE_COOKIE, '', { ...oauthStateCookieOptions, maxAge: 0 })
        return res
    }

    if (error || !code) {
        return done(`${profileUrl}?calendar_error=${encodeURIComponent(error ?? 'no_code')}`)
    }
    if (!checkOAuthState(state, cookieValue, user.id)) {
        console.warn('[Google callback] state check failed: link not started from this browser by this user')
        return done(`${profileUrl}?calendar_error=state_mismatch`)
    }

    try {
        const { refresh_token } = await exchangeCodeForTokens(code)

        const admin = createAdminClient()
        const { error: saveError } = await admin
            .from('profiles')
            .update({
                google_refresh_token: refresh_token,
                google_calendar_connected: true,
            })
            .eq('id', user.id)
        if (saveError) {
            console.error('[Google callback] saving the token failed:', saveError.message)
            return done(`${profileUrl}?calendar_error=save_failed`)
        }

        return done(`${profileUrl}?calendar=connected`)
    } catch (err) {
        console.error('[Google callback] token exchange failed:', err)
        return done(`${profileUrl}?calendar_error=token_exchange`)
    }
}
