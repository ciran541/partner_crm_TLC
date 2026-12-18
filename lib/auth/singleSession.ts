import type { SupabaseClient } from '@supabase/supabase-js'
import { isAdmin } from '@/lib/permissions'
import type { UserRole } from '@/lib/types/shared'

/**
 * One device at a time for agents, enforced on the server (audit 6.7).
 *
 * The profile records the agent's ONE active Supabase session
 * (active_session_id + when it signed in). Every server request compares its
 * own session with that record: the most recent sign-in wins, whichever way
 * it happened (login page, password-reset link, signup, account switcher,
 * the Supabase API directly), and every other session is revoked.
 *
 * Runs in middleware (Edge) and getServerUser() (Node), so it only uses
 * fetch and the request's own Supabase client.
 *
 * Fails OPEN on its own errors (migration not applied, database hiccup): a
 * fault here must never lock every agent out. Admins are exempt.
 *
 * What it doesn't cover: a replaced device's browser keeps its access token
 * for direct database reads/writes (RLS) until it expires (≤1h), because its
 * refresh token is revoked at take-over but the token itself can't be
 * recalled. Every HUB page and /api route is cut off at once.
 */

export interface SessionFacts {
    sessionId: string
    /** When this session signed in (ms). Stays the same across token refreshes. */
    authAt: number
}

/** The session id and sign-in time from a Supabase access token (already verified by getUser()). */
export function sessionFacts(accessToken: string | null | undefined): SessionFacts | null {
    if (!accessToken) return null
    try {
        const part = accessToken.split('.')[1]
        if (!part) return null
        const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
        const claims = JSON.parse(atob(b64)) as { session_id?: unknown; amr?: { timestamp?: unknown }[] }
        const sessionId = typeof claims.session_id === 'string' ? claims.session_id : null
        // amr = how and when this session authenticated (password, recovery link, …).
        // Token refreshes keep it, unlike iat, so it's the session's sign-in time.
        const times = (Array.isArray(claims.amr) ? claims.amr : [])
            .map(a => Number(a?.timestamp))
            .filter(t => Number.isFinite(t) && t > 0)
        if (!sessionId || times.length === 0) return null
        return { sessionId, authAt: Math.max(...times) * 1000 }
    } catch {
        return null
    }
}

export interface ActiveSession {
    active_session_id?: string | null
    active_session_at?: string | null
}

export type SessionVerdict = 'current' | 'claim' | 'replaced'

/** Pure rule: is this request's session the active one, a newer one taking over, or an older one? */
export function sessionVerdict(active: ActiveSession, facts: SessionFacts): SessionVerdict {
    if (active.active_session_id && active.active_session_id === facts.sessionId) return 'current'
    const activeAt = active.active_session_at ? Date.parse(active.active_session_at) : NaN
    if (!active.active_session_id || !Number.isFinite(activeAt)) return 'claim'
    return facts.authAt > activeAt ? 'claim' : 'replaced'
}

/** Takes over as the active session (atomic in SQL). null = couldn't check. */
async function claim(userId: string, facts: SessionFacts): Promise<boolean | null> {
    try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/claim_agent_session`, {
            method: 'POST',
            headers: {
                apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
                Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY!}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ p_user: userId, p_session: facts.sessionId, p_auth_at: new Date(facts.authAt).toISOString() }),
            cache: 'no-store',
        })
        if (!res.ok) {
            console.error('[singleSession] claim failed', res.status)
            return null
        }
        return (await res.json()) === true
    } catch (err) {
        console.error('[singleSession] claim failed', err)
        return null
    }
}

/**
 * 'ok' = carry on · 'replaced' = this device was signed in elsewhere since:
 * treat it as signed out. `profile` must be the freshly loaded profile row.
 */
export async function checkSingleSession(
    supabase: SupabaseClient,
    userId: string,
    profile: (ActiveSession & { role: UserRole }) | null,
): Promise<'ok' | 'replaced'> {
    if (!profile || isAdmin(profile.role)) return 'ok'
    // Migration not applied yet: the columns aren't on the row at all.
    if (!('active_session_id' in profile)) return 'ok'

    const { data: { session } } = await supabase.auth.getSession()
    const facts = sessionFacts(session?.access_token)
    if (!facts) return 'ok'

    const verdict = sessionVerdict(profile, facts)
    if (verdict === 'current') return 'ok'
    if (verdict === 'replaced') return 'replaced'

    const won = await claim(userId, facts)
    if (won === null) return 'ok'
    if (!won) return 'replaced'
    // Newly active: sign every other session of this user out now (their
    // refresh tokens stop working; getUser() rejects them on their next request).
    const { error } = await supabase.auth.signOut({ scope: 'others' })
    if (error) console.error('[singleSession] signing out other sessions failed', error.message)
    return 'ok'
}
