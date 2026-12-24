import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { rpcError } from '@/lib/admin/rpcError'
import { loadLeadPeople, requireLeadInbox } from '@/lib/leads/access'
import { intakeToCaseRow, mobileKey, validateIntake, type RawIntake } from '@/lib/insurance/caseIntake'
import { loadBankNames, ownMobileIndex } from '@/lib/insurance/caseIntakeServer'
import { syncInsuranceFollowUp } from '@/lib/google/syncFollowUpInsurance'
import { loadOrgSettings } from '@/lib/settings/server'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

/**
 * POST /api/insurance/leads/[id]/convert — create the case. Same body, validation
 * and duplicate check as "+ New Case". The case belongs to the person the lead is
 * assigned to, or to whoever converts it when nobody is. lead_convert() creates
 * the case, stamps the lead commission share and closes the lead in one step.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const { id } = await params
    const body = await request.json().catch(() => null) as (RawIntake & { force?: boolean }) | null
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

    const db = createAdminClient()
    const { data: lead } = await db.from('leads').select('id, assigned_to, case_id').eq('id', id).eq('org_id', auth.orgId).maybeSingle()
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 })
    if (lead.case_id) return NextResponse.json({ error: 'This lead is already a case.' }, { status: 409 })
    const owner: string = lead.assigned_to ?? auth.userId

    const [banks, { settings }, people] = await Promise.all([loadBankNames(db), loadOrgSettings(auth.orgId), loadLeadPeople(auth.orgId)])
    const result = validateIntake(body, banks, { requireLeadSource: true, lockInLimitMonths: settings.lockInLimitMonths, leadSources: settings.leadSources })
    if (!result.ok) return NextResponse.json({ error: result.errors.join('. ') }, { status: 400 })
    const ownerName = people.find(p => p.id === owner)?.name ?? null

    if (!body.force) {
        const existing = (await ownMobileIndex(db, owner)).get(mobileKey(result.value.client_mobile))
        if (existing) return NextResponse.json({ error: 'duplicate', existing: { ...existing, ownerName: owner === auth.userId ? null : ownerName } }, { status: 409 })
    }

    const row = intakeToCaseRow(result.value, owner, undefined, settings.lockInLeadMonths)
    const { data: caseId, error } = await db.rpc('lead_convert', { p_org: auth.orgId, p_lead: id, p_actor: auth.userId, p_row: row })
    if (error) return rpcError('convert lead', error, 'Could not create the case')

    if (row.follow_up_date) {
        await syncInsuranceFollowUp(owner, caseId as string, 'upsert', row.follow_up_date, row.client_name, `${APP_URL}/premium/cases/${caseId}`, row.client_mobile)
            .catch(err => console.error('[Calendar sync] lead:', err))
    }
    return NextResponse.json({ id: caseId, mine: owner === auth.userId, ownerName })
}
