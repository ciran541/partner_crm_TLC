import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { rpcError } from '@/lib/admin/rpcError'
import { requireLeadInbox } from '@/lib/leads/access'
import { SETTABLE_STATUSES } from '@/lib/leads/leads'

const body = z.object({
    ids: z.array(z.string().uuid()).min(1, 'Choose some leads').max(200, 'Up to 200 leads at a time'),
    status: z.enum(SETTABLE_STATUSES).optional(),
    assigned_to: z.string().uuid().nullable().optional(),
}).strict().refine(b => b.status || b.assigned_to !== undefined, 'Nothing to change')

/** POST — the same status or person for many leads, all or nothing. Leads that are a case are skipped: { done, skipped }. */
export async function POST(request: Request) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const parsed = body.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const { ids, ...changes } = parsed.data
    const { data, error } = await createAdminClient().rpc('lead_bulk_update', { p_org: auth.orgId, p_leads: [...new Set(ids)], p_actor: auth.userId, p_changes: changes })
    return error ? rpcError('POST leads/bulk', error, 'Could not change these leads. Nothing was saved.') : NextResponse.json(data)
}
