import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { settingsFor } from '@/lib/settings/server'

// GET /api/settings → { settings }
// The caller's company settings, for screens that apply them in the browser
// (follow-up remarks and dates, SORA warning). Any logged-in user: these are
// working rules, not secrets. Admins edit them via /api/admin/settings.
export async function GET() {
    const { user, profile } = await getServerUser()
    if (!user || !profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ settings: await settingsFor(profile) })
}
