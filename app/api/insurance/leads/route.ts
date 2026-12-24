import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadLeadPeople, requireLeadInbox } from '@/lib/leads/access'
import { LEAD_VIEWS, PERIODS, SORTS, leadMobileKey, viewStatuses, type LeadAnswer, type LeadRow, type LeadStatus, type LeadView } from '@/lib/leads/leads'
import { leadWants } from '@/lib/leads/prefill'
import { normaliseMobile } from '@/lib/insurance/caseIntake'
import { loadOrgSettings } from '@/lib/settings/server'
import { isLeadSource } from '@/lib/insurance/leadSources'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/insurance/leads?view=&status=&source=&assigned=<user id | none>&days=&search=&sort=&limit=&cursor=
 * { rows, nextCursor, total, meta: { counts, sources, people, me } }. Leads are shared
 * by everyone with access; `total` and `meta` come with the first page only.
 */
export async function GET(request: Request) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response

    const sp = new URL(request.url).searchParams
    const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
    const view = (sp.get('view') ?? 'all') as LeadView
    if (!LEAD_VIEWS.some(v => v.key === view)) return bad('Unknown view')
    const inView = viewStatuses(view)
    const status = sp.get('status') as LeadStatus | null
    if (status && !inView?.includes(status)) return bad('Unknown status')
    const assigned = sp.get('assigned') || null
    if (assigned && assigned !== 'none' && !UUID.test(assigned)) return bad('Unknown person')
    const sort = sp.get('sort') ?? 'recent'
    if (!Object.hasOwn(SORTS, sort)) return bad('Unknown order')
    const days = sp.get('days')
    if (days && !Object.hasOwn(PERIODS, days)) return bad('Unknown period')
    const search = sp.get('search')?.trim().slice(0, 80) || null
    const source = sp.get('source')?.trim().toLowerCase().slice(0, 80) || null
    const filter = {
        ...(inView ? { statuses: status ? [status] : inView } : {}),
        ...(view === 'follow_up' ? { follow_up: true } : {}),
        ...(source ? { sources: [source] } : {}),
        ...(assigned ? { assigned } : {}),
        ...(days ? { from: new Date(Date.now() - Number(days) * 86_400_000).toISOString() } : {}),
        ...(search ? { search } : {}),
    }
    const cursor = sp.get('cursor')
    const [key, id] = cursor?.split('|') ?? []
    if (cursor && (!/^-?\d+(\.\d+)?$/.test(key) || !UUID.test(id ?? ''))) return bad('Invalid cursor')
    const limit = Math.min(200, Math.max(1, Number.parseInt(sp.get('limit') ?? '50', 10) || 50))

    const db = createAdminClient()
    try {
        const [list, counts, sources, people] = await Promise.all([
            db.rpc('lead_list', { p_org: auth.orgId, p_filter: filter, p_sort: sort, p_limit: limit, p_cursor_key: key ?? null, p_cursor_id: id ?? null }),
            cursor ? null : db.rpc('lead_counts', { p_org: auth.orgId, p_filter: filter }),
            cursor ? null : db.rpc('lead_source_counts', { p_org: auth.orgId, p_filter: filter }),
            cursor ? null : loadLeadPeople(auth.orgId),
        ])
        const problem = list.error ?? counts?.error ?? sources?.error
        if (problem) throw new Error(problem.message)
        const d = list.data as { rows: (LeadRow & { answers: LeadAnswer[] })[]; next_cursor: string | null; total: number | null }
        return NextResponse.json({
            rows: d.rows.map(({ answers, ...row }) => ({ ...row, wants: leadWants(row.source_name ?? '', answers) })),
            nextCursor: d.total != null && d.rows.length >= d.total ? null : d.next_cursor,
            total: d.total,
            ...(cursor ? {} : { meta: { counts: counts!.data, sources: sources!.data, people, me: auth.userId } }),
        })
    } catch (err) {
        console.error('[GET /api/insurance/leads]', err)
        return NextResponse.json({ error: 'Failed to load leads' }, { status: 500 })
    }
}

const addSchema = z.object({
    name: z.string().trim().min(1, 'Name is required').max(120),
    mobile: z.string().trim().max(40),
    email: z.union([z.literal(''), z.string().trim().email('That email isn’t valid').max(200)]).default(''),
    lead_source: z.string(),
    assigned_to: z.string().regex(UUID).nullable().default(null),
    note: z.string().trim().max(2000).default(''),
})

/** POST — add a lead by hand (a phone call, a walk-in). 409 with the existing lead if the mobile is known. */
export async function POST(request: Request) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response

    const parsed = addSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const b = parsed.data
    const mobileKey = leadMobileKey(b.mobile)
    if (b.mobile && !mobileKey) return NextResponse.json({ error: 'That mobile doesn’t look like a phone number' }, { status: 400 })
    if (!mobileKey && !b.email) return NextResponse.json({ error: 'Enter a mobile or an email' }, { status: 400 })
    const { settings } = await loadOrgSettings(auth.orgId)
    if (!isLeadSource(b.lead_source, settings.leadSources)) return NextResponse.json({ error: 'Choose where this lead came from' }, { status: 400 })

    const db = createAdminClient()
    if (mobileKey) {
        const { data: existing } = await db.from('leads').select('id, name').eq('org_id', auth.orgId).eq('mobile_key', mobileKey).maybeSingle()
        if (existing) return NextResponse.json({ error: 'duplicate', existing }, { status: 409 })
    }
    const { data, error } = await db.rpc('lead_ingest', {
        p_org: auth.orgId, p_connection: null,
        p_lead: {
            name: b.name, mobile: b.mobile ? normaliseMobile(b.mobile) : null, mobile_key: mobileKey, email: b.email || null,
            lead_source: b.lead_source, source_name: 'Added by hand', assigned_to: b.assigned_to,
            answers: b.note ? [{ label: 'Note', value: b.note }] : [],
        },
    })
    if (error) {
        console.error('[POST /api/insurance/leads]', error)
        return NextResponse.json({ error: 'Could not add the lead' }, { status: 500 })
    }
    return NextResponse.json({ id: (data as { lead_id: string }).lead_id })
}
