import { randomBytes, timingSafeEqual } from 'crypto'

/**
 * CSRF protection for the Google Calendar connect flow (audit 6.6).
 *
 * Without it, anyone could start the flow with THEIR Google account and send a
 * logged-in agent a link to our callback carrying their `code`: HUB would store
 * the attacker's token on the agent's profile and write the agent's follow-ups
 * (client names, mobiles) into the attacker's calendar.
 *
 * So the start route creates a random one-time value, keeps it in an httpOnly
 * cookie in THIS browser (with the user it was made for), and sends it to Google
 * as `state`. The callback accepts the code only when Google's `state` matches
 * the cookie and the same user is still signed in. A crafted link can't carry
 * the victim's cookie, so it is refused.
 */

export type OAuthApp = 'property' | 'insurance'

export const OAUTH_STATE_COOKIE = 'hub_gcal_state'
/** Long enough to sign in to Google and approve; short enough to be single-use in practice. */
export const OAUTH_STATE_MAX_AGE_S = 10 * 60

/** state = "<app>.<nonce>" (goes to Google); cookie = "<nonce>.<userId>" (stays in the browser). */
export function makeOAuthState(app: OAuthApp, userId: string): { state: string; cookieValue: string } {
    const nonce = randomBytes(24).toString('hex')
    return { state: `${app}.${nonce}`, cookieValue: `${nonce}.${userId}` }
}

/** Which app the flow came from, read without trusting it (used only to pick the redirect page). */
export function oauthStateApp(state: string | null | undefined): OAuthApp {
    return state?.startsWith('insurance.') ? 'insurance' : 'property'
}

/**
 * True only when Google's `state` carries the nonce stored in this browser's
 * cookie AND the cookie was made for the user who is signed in now.
 */
export function checkOAuthState(
    state: string | null | undefined,
    cookieValue: string | null | undefined,
    userId: string,
): boolean {
    if (!state || !cookieValue) return false
    const nonce = state.slice(state.indexOf('.') + 1)
    const dot = cookieValue.indexOf('.')
    if (dot <= 0 || !/^(property|insurance)\.[0-9a-f]{48}$/.test(state)) return false
    const cookieNonce = cookieValue.slice(0, dot)
    const cookieUser = cookieValue.slice(dot + 1)
    if (cookieUser !== userId) return false
    const a = Buffer.from(nonce)
    const b = Buffer.from(cookieNonce)
    return a.length === b.length && timingSafeEqual(a, b)
}

export const oauthStateCookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // Lax: Google sends the browser back with a top-level GET, which carries Lax cookies.
    sameSite: 'lax' as const,
    path: '/api/property/google/callback',
    maxAge: OAUTH_STATE_MAX_AGE_S,
}
