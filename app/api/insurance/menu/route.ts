import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { createAdminClient } from '@/lib/supabase/admin'
import { hasLeadInbox } from '@/lib/leads/access'
import { viewCount, type LeadCounts } from '@/lib/leads/leads'
import { orgIdOf } from '@/lib/settings/server'

/**
 * GET /api/insurance/menu → { items: [{ name, href, icon, badge }] }
 * Sidebar items only some accounts have. They come from here, not from the
 * sidebar's own code, so nobody else's browser ever receives their names.
 */
export async function GET() {
    const { user, profile } = await getServerUser()
    if (!user || !profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!(await hasLeadInbox(user, profile))) return NextResponse.json({ items: [] })
    const { data } = await createAdminClient().rpc('lead_counts', { p_org: orgIdOf(profile) })
    const c = data as LeadCounts | null
    return NextResponse.json({ items: [{ name: 'Leads', href: '/premium/leads', icon: 'inbox', badge: c ? viewCount(c, 'new') + c.due : 0 }] })
}
