import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { canAccessInsurance, canAccessProperty, isAdmin } from '@/lib/permissions'
import { getPublishedReports } from '@/lib/insurance/bankIntelligence'
import { guardDataRead } from '@/lib/security/dataReads'

// GET /api/insurance/bank-intelligence — agent-facing feed.
// Shared resource: any authenticated insurance OR property user can read.
// Only published, non-hidden reports are returned.
export async function GET() {
    const { user, profile } = await getServerUser()
    if (!user || !profile) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const allowed =
        canAccessInsurance(profile.role, profile.app_type) ||
        canAccessProperty(profile.role, profile.app_type)
    if (!allowed) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Started now, awaited after the data load so the check overlaps it.
    const guard = guardDataRead(user.id, 'research', isAdmin(profile.role))

    const data = await getPublishedReports()
    const limited = await guard
    if (limited) return limited
    return NextResponse.json({ data })
}
