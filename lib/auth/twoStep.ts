import type { SupabaseClient, User } from '@supabase/supabase-js'
import { jwtClaims } from '@/lib/auth/jwtClaims'

/**
 * Two-step login: password, then a 6-digit code from an authenticator app.
 * Supabase Auth keeps the devices and checks the codes; this file decides who
 * needs one. Runs in middleware (pages) and getServerUser() (every API route).
 * The database applies the same rule itself (two_step_ok(), migration
 * 20270101000000), so the browser's direct database access is covered too:
 * change one, change the other.
 *
 *  - an account with a verified device always needs the code;
 *  - an account whose profiles.two_step_from has passed must set one up first
 *    (admins: compulsory; agents: NULL = optional).
 */

export type TwoStepVerdict = 'ok' | 'code' | 'setup'

/** profiles.two_step_from; absent until the migration is applied = not compulsory. */
export interface TwoStepProfile { two_step_from?: string | null }

export const TWO_STEP_PATH = '/two-step'
export const twoStepUrl = (next: string) => `${TWO_STEP_PATH}?next=${encodeURIComponent(next)}`

export function hasTwoStepDevice(user: Pick<User, 'factors'>): boolean {
    return (user.factors ?? []).some(f => f.status === 'verified')
}

/** Pure rule. An unreadable session level counts as "password only". */
export function twoStepVerdict(
    s: { level: unknown; hasDevice: boolean; requiredFrom: string | null | undefined },
    now = Date.now(),
): TwoStepVerdict {
    if (s.level === 'aal2') return 'ok'
    if (s.hasDevice) return 'code'
    const from = s.requiredFrom ? Date.parse(s.requiredFrom) : NaN
    return from <= now ? 'setup' : 'ok'
}

/** `user` must come from getUser() on the same client: that is what verifies the session. */
export async function checkTwoStep(supabase: SupabaseClient, user: User, profile: TwoStepProfile | null): Promise<TwoStepVerdict> {
    const { data: { session } } = await supabase.auth.getSession()
    return twoStepVerdict({
        level: jwtClaims(session?.access_token)?.aal,
        hasDevice: hasTwoStepDevice(user),
        requiredFrom: profile?.two_step_from,
    })
}
