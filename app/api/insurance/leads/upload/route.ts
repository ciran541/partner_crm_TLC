import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { rpcError } from '@/lib/admin/rpcError'
import { loadLeadPeople, requireLeadInbox } from '@/lib/leads/access'
import { leadMobileKey } from '@/lib/leads/leads'
import { guessLeadSource } from '@/lib/leads/sources'
import { EMAIL_RE, MAX_ANSWERS, VALUE_MAX } from '@/lib/leads/payload'
import { CHUNK, MAX_LEAD_ROWS, UPLOAD_STATUSES } from '@/lib/leads/upload'
import { loadOrgSettings } from '@/lib/settings/server'

export const maxDuration = 60

/** GET — source names to choose from, and the last uploads (each can be undone). */
export async function GET() {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const db = createAdminClient()
    const [uploads, sources] = await Promise.all([
        db.from('lead_uploads').select('id, source_name, file_name, added, merged, created_at, undone_at, by:profiles!lead_uploads_uploaded_by_fkey(name)')
            .eq('org_id', auth.orgId).or('added.gt.0,merged.gt.0').order('created_at', { ascending: false }).limit(20),
        db.from('lead_connections').select('name').eq('org_id', auth.orgId).order('name'),
    ])
    const problem = uploads.error ?? sources.error
    if (problem) {
        console.error('[GET /api/insurance/leads/upload]', problem)
        return NextResponse.json({ error: 'Could not load earlier uploads.' }, { status: 500 })
    }
    return NextResponse.json({
        sources: (sources.data ?? []).map(s => s.name as string),
        uploads: (uploads.data ?? []).map(({ by, ...u }) => ({ ...u, by_name: (by as unknown as { name: string | null } | null)?.name ?? null })),
    })
}

const id = z.string().uuid()
const mobile = z.string().max(20).refine(v => !!leadMobileKey(v), 'A mobile in the file isn’t a phone number').nullable()
const email = z.string().max(200).regex(EMAIL_RE).nullable()
const row = z.object({
    name: z.string().max(120).nullable(), mobile, email,
    status: z.enum(UPLOAD_STATUSES),
    received_at: z.string().datetime().refine(v => Date.parse(v) <= Date.now() + 60_000, 'A date in the file is in the future'),
    precision: z.enum(['time', 'day', 'none']),
    answers: z.array(z.object({ label: z.string().max(120), value: z.string().max(VALUE_MAX) })).max(MAX_ANSWERS),
}).refine(r => r.mobile || r.email, 'A row has no mobile or email')

const actions = z.discriminatedUnion('action', [
    /** How many of these people are leads already. Saves nothing. */
    z.object({ action: z.literal('check'), people: z.array(z.object({ k: z.string().max(15).nullable(), e: z.string().max(200).nullable() })).max(MAX_LEAD_ROWS) }),
    z.object({ action: z.literal('start'), source: z.string().trim().min(1, 'Say where these leads came from').max(80), fileName: z.string().trim().min(1).max(200), assignedTo: id.nullable() }),
    /** Some rows, newest first. Sending the same rows again adds nothing. */
    z.object({ action: z.literal('rows'), id, rows: z.array(row).min(1).max(CHUNK) }),
    z.object({ action: z.literal('undo'), id }),
])

export async function POST(request: Request) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const parsed = actions.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const b = parsed.data
    const db = createAdminClient()
    const where = `POST /api/insurance/leads/upload ${b.action}`

    switch (b.action) {
        case 'check': {
            const { data, error } = await db.rpc('lead_known', { p_org: auth.orgId, p_people: b.people })
            return error ? rpcError(where, error, 'Could not check the leads.') : NextResponse.json({ known: data })
        }
        case 'start': {
            if (b.assignedTo && !(await loadLeadPeople(auth.orgId)).some(p => p.id === b.assignedTo)) {
                return NextResponse.json({ error: 'That person doesn’t have access to leads.' }, { status: 400 })
            }
            const { settings } = await loadOrgSettings(auth.orgId)
            const from = await db.rpc('lead_connection_for', { p_org: auth.orgId, p_name: b.source, p_lead_source: guessLeadSource(b.source, settings.leadSources) })
            if (from.error) return rpcError(where, from.error, 'Could not start the upload.')
            const conn = from.data as { id: string | null; name: string; lead_source: string }
            const { data, error } = await db.from('lead_uploads').insert({
                org_id: auth.orgId, connection_id: conn.id, source_name: conn.name, lead_source: conn.lead_source,
                file_name: b.fileName, assigned_to: b.assignedTo, uploaded_by: auth.userId,
            }).select('id').single()
            return error ? rpcError(where, error, 'Could not start the upload.') : NextResponse.json({ id: data.id })
        }
        case 'rows': {
            const { data, error } = await db.rpc('lead_import', {
                p_org: auth.orgId, p_upload: b.id, p_rows: b.rows.map(r => ({ ...r, mobile_key: leadMobileKey(r.mobile) })),
            })
            return error ? rpcError(where, error, 'Could not save these leads.') : NextResponse.json(data)
        }
        case 'undo': {
            const { data, error } = await db.rpc('lead_upload_undo', { p_org: auth.orgId, p_upload: b.id, p_actor: auth.userId })
            return error ? rpcError(where, error, 'Could not undo the upload.') : NextResponse.json(data)
        }
    }
}
