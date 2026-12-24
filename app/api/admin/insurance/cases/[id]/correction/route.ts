import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { createAdminClient } from '@/lib/supabase/admin'
import { rpcError } from '@/lib/admin/rpcError'
import { loadOrgSettings, orgIdOfUser } from '@/lib/settings/server'
import { isZeroShare } from '@/lib/insurance/commission'

const schema = z.object({ reason: z.string().trim().min(1).max(2000), charge: z.boolean(), updated_at: z.string() })

/**
 * POST — send a Closed Won case back to the agent (Pending Signature) to fix.
 * Fixing it yourself is PATCH /api/admin/insurance/cases/[id]. Both go through
 * admin_edit_case(), which blocks a case that's been paid, fully or partly.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const { id } = await context.params
    const parsed = schema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Give a reason and decide on the fee.' }, { status: 400 })
    const db = createAdminClient()
    // The fee is the case owner's company setting (correctionFee, default $50).
    let fee = 0
    if (parsed.data.charge) {
        const { data: owner } = await db.from('cases').select('created_by, agent_share').eq('id', id).maybeSingle()
        if (!owner) return NextResponse.json({ error: 'Case not found' }, { status: 404 })
        // A case whose agent earns nothing (share 0) has nothing to charge: the fee
        // would sit in Payouts as an amount owed that can never be settled.
        fee = isZeroShare(owner) ? 0 : (await loadOrgSettings(await orgIdOfUser(owner.created_by as string))).settings.correctionFee
    }
    const { data, error } = await db.rpc('admin_edit_case', {
        p_case: id, p_actor: auth.userId, p_expected: parsed.data.updated_at, p_changes: {},
        p_reason: parsed.data.reason, p_fee: fee, p_reopen: true,
    })
    if (error) return rpcError('correction', error, 'Unable to send the case back.')
    return NextResponse.json(data)
}
