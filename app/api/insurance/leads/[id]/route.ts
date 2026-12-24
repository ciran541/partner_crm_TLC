import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { rpcError } from '@/lib/admin/rpcError'
import { loadLeadPeople, requireLeadInbox } from '@/lib/leads/access'
import { SETTABLE_STATUSES, leadMobileKey, type LeadEnquiry } from '@/lib/leads/leads'
import { leadPrefill } from '@/lib/leads/prefill'
import { normaliseMobile } from '@/lib/insurance/caseIntake'
import { loadBankNames } from '@/lib/insurance/caseIntakeServer'
import { isDay } from '@/lib/insurance/actionCentre'
import { todaySgt } from '@/lib/insurance/promotions'

type Ctx = { params: Promise<{ id: string }> }
const uuid = z.string().uuid()
const notFound = () => NextResponse.json({ error: 'Lead not found' }, { status: 404 })

/** GET — one lead with its enquiries, history and any existing client on the same mobile. Opening it marks it read. */
export async function GET(_request: Request, { params }: Ctx) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const { id } = await params
    if (!uuid.safeParse(id).success) return notFound()

    const db = createAdminClient()
    const { data: lead, error } = await db.from('leads').select('*').eq('id', id).eq('org_id', auth.orgId).maybeSingle()
    if (error) return failed(error.message)
    if (!lead) return notFound()
    const [enquiries, events, matches, people, banks] = await Promise.all([
        db.from('lead_enquiries').select('id, source_name, contact, answers, received_at').eq('lead_id', id)
            .order('received_at', { ascending: false }).order('created_at', { ascending: false }).limit(50),
        db.from('lead_events').select('id, kind, detail, by_user, created_at, by:profiles!lead_events_by_user_fkey(name)').eq('lead_id', id).order('id', { ascending: false }).limit(200),
        db.rpc('lead_client_matches', { p_org: auth.orgId, p_lead: id }),
        loadLeadPeople(auth.orgId),
        loadBankNames(db),
    ])
    const problem = enquiries.error ?? events.error ?? matches.error
    if (problem) return failed(problem.message)

    if (lead.unread) after(async () => { await db.from('leads').update({ unread: false }).eq('id', id) })
    const list = (enquiries.data ?? []) as LeadEnquiry[]
    return NextResponse.json({
        lead,
        enquiries: list,
        events: (events.data ?? []).map(({ by, ...e }) => ({ ...e, by_name: (by as unknown as { name: string | null } | null)?.name ?? null })),
        matches: matches.data ?? [],
        people,
        me: auth.userId,
        prefill: leadPrefill(lead, list, banks),
    })
}

const patchSchema = z.object({
    status: z.enum(SETTABLE_STATUSES).optional(),
    follow_up_date: z.string().nullable().optional(),
    assigned_to: uuid.nullable().optional(),
    name: z.string().trim().min(1, 'Name is required').max(120).optional(),
    mobile: z.string().trim().max(40).optional(),
    email: z.union([z.literal(''), z.string().trim().email('That email isn’t valid').max(200)]).optional(),
    note: z.string().trim().max(2000, 'Notes can be up to 2,000 characters').optional(),
}).strict()

/** PATCH — status, follow-up date (null clears it), assignee, contact details and/or a note. Every change is logged with who made it. */
export async function PATCH(request: Request, { params }: Ctx) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const { id } = await params
    if (!uuid.safeParse(id).success) return notFound()
    const parsed = patchSchema.safeParse(await request.json().catch(() => null))
    const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? 'Invalid request')
    const { note, follow_up_date, ...b } = parsed.data

    const changes: Record<string, string | null> = {}
    if (b.status) changes.status = b.status
    if (follow_up_date !== undefined) {
        if (follow_up_date !== null && !isDay(follow_up_date)) return bad('Choose when to follow up')
        if (follow_up_date !== null && follow_up_date < todaySgt()) return bad('The follow-up date is in the past')
        changes.follow_up_date = follow_up_date
    }
    if (b.assigned_to !== undefined) changes.assigned_to = b.assigned_to
    if (b.name !== undefined) changes.name = b.name
    if (b.mobile !== undefined) {
        const key = leadMobileKey(b.mobile)
        if (b.mobile && !key) return bad('That mobile doesn’t look like a phone number')
        changes.mobile = b.mobile ? normaliseMobile(b.mobile) : null
        changes.mobile_key = key
    }
    if (b.email !== undefined) changes.email = b.email || null
    if (!Object.keys(changes).length && !note) return bad('Nothing to save')

    const { error } = await createAdminClient().rpc('lead_update', { p_org: auth.orgId, p_lead: id, p_actor: auth.userId, p_changes: changes, p_note: note ?? null })
    if (error?.code === '23505') return NextResponse.json({ error: 'Another lead already has this mobile' }, { status: 409 })
    if (error?.code === 'P0002') return notFound()
    if (error) return rpcError('PATCH lead', error, 'Could not save')
    return NextResponse.json({ ok: true })
}

function failed(message: string) {
    console.error('[GET /api/insurance/leads/[id]]', message)
    return NextResponse.json({ error: 'Could not load this lead' }, { status: 500 })
}
