import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessInsurance } from '@/lib/permissions'
import { orgIdOf } from '@/lib/settings/server'
import type { LeadPerson } from '@/lib/leads/leads'
import type { Profile } from '@/lib/types/shared'

/**
 * Who may open the Lead Inbox: a row in feature_access, given by an admin
 * (Admin → Settings → Lead Inbox). NOT "is admin". Read on every request, so
 * removing someone works at once.
 *
 * Everyone else gets "not found", never "forbidden": the feature is private and
 * its existence shouldn't be confirmed. Fails closed: a lookup error = no access.
 */
export async function hasLeadInbox(user: { id: string } | null, profile: Profile | null): Promise<boolean> {
    if (!user || !profile || !canAccessInsurance(profile.role, profile.app_type)) return false
    const { data, error } = await createAdminClient().from('feature_access').select('user_id')
        .eq('user_id', user.id).eq('feature', 'lead_inbox').eq('org_id', orgIdOf(profile)).maybeSingle()
    if (error) console.error('[lead inbox] access check', error.message)
    return !!data
}

type Guard = { authorized: true; userId: string; orgId: string } | { authorized: false; response: NextResponse }

export async function requireLeadInbox(): Promise<Guard> {
    const { user, profile } = await getServerUser()
    if (!(await hasLeadInbox(user, profile))) {
        return { authorized: false, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
    }
    return { authorized: true, userId: user!.id, orgId: orgIdOf(profile) }
}

export interface LeadAccount {
    user_id: string; name: string; email: string; active: boolean; has_access: boolean
    email_alerts: boolean; granted_at: string | null; granted_by_name: string | null
}

/** The company's active Premium accounts plus anyone with access. Emails included: server only. */
export async function loadLeadAccounts(orgId: string): Promise<LeadAccount[]> {
    const { data, error } = await createAdminClient().rpc('lead_inbox_accounts', { p_org: orgId })
    if (error) throw new Error(error.message)
    return (data ?? []) as LeadAccount[]
}

/** People a lead can be assigned to. */
export async function loadLeadPeople(orgId: string): Promise<LeadPerson[]> {
    return (await loadLeadAccounts(orgId)).filter(a => a.has_access && a.active).map(a => ({ id: a.user_id, name: a.name }))
}
