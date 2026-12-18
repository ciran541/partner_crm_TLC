import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'

/**
 * Called by the login page right after an agent signs in, so the take-over
 * happens at once instead of on the first page load.
 *
 * getServerUser() runs the single-session check (lib/auth/singleSession.ts):
 * this newer sign-in becomes the agent's active session and every other
 * session is signed out. The same check runs on every page and API request,
 * so signing in any other way (reset link, signup, account switcher) ends the
 * other devices too; this route is only the fast path.
 */
export async function POST() {
    const { user } = await getServerUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ ok: true })
}
