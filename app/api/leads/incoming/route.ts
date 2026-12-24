import { NextResponse, after } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkWindow } from '@/lib/rateLimit'
import { keyFrom } from '@/lib/leads/keys'
import { MAX_BODY_BYTES, parseLead } from '@/lib/leads/payload'
import { NO_SOURCE, guessLeadSource } from '@/lib/leads/sources'
import { loadOrgSettings } from '@/lib/settings/server'
import { sendLeadAlert } from '@/lib/leads/sendLeadAlert'

export const maxDuration = 30

/**
 * POST /api/leads/incoming — the ONE webhook for every website form, calculator
 * and ad sheet: same address, same key (Admin → Settings → Lead Inbox), sent server
 * to server as `X-Hub-Key` or a Bearer token.
 *
 * Body: `source` (which form it is) plus any fields, JSON or form-encoded
 * (lib/leads/payload.ts). A new source adds itself to the list. Answers:
 *   201 saved · 200 the same submission again · 400 nothing in it · 401 unknown key
 *   413 too big · 429 too many · 500 not saved, send it again
 * Anything but 200/201 means HUB does NOT have the lead: the sender should keep it.
 */
export async function POST(request: Request) {
    const key = keyFrom(request.headers)
    if (!key) return NextResponse.json({ error: 'Unknown key' }, { status: 401 })

    const db = createAdminClient()
    const { data: org, error: keyErr } = await db.from('lead_inbox_settings').select('org_id').eq('webhook_key', key).maybeSingle()
    if (keyErr) return notSaved('key lookup', keyErr.message)
    if (!org) return NextResponse.json({ error: 'Unknown key' }, { status: 401 })
    const orgId = org.org_id as string

    // Far above any real campaign; stops a looping form.
    const limit = await checkWindow('lead-incoming', 300, '1 m', orgId)
    if (limit && !limit.success) return NextResponse.json({ error: 'Too many leads at once. Send it again in a minute.' }, { status: 429, headers: { 'Retry-After': '60' } })

    const body = await readBody(request)
    if (body === 'too_big') return NextResponse.json({ error: 'Too much data for one lead' }, { status: 413 })
    const lead = parseLead(body)
    if (!lead) return NextResponse.json({ error: 'No lead details found in the request' }, { status: 400 })

    const source = lead.source ?? NO_SOURCE
    const { settings } = await loadOrgSettings(orgId)
    const from = await db.rpc('lead_connection_for', { p_org: orgId, p_name: source, p_lead_source: guessLeadSource(source, settings.leadSources) })
    if (from.error) return notSaved('source', from.error.message)
    const conn = from.data as { id: string | null; name: string; lead_source: string }

    const { data, error } = await db.rpc('lead_ingest', {
        p_org: orgId,
        p_connection: conn.id,
        p_lead: {
            name: lead.name, mobile: lead.mobile, mobile_key: lead.mobileKey, email: lead.email, answers: lead.answers,
            external_id: lead.externalId, received_at: lead.receivedAt, lead_source: conn.lead_source, source_name: conn.name,
        },
    })
    if (error) return notSaved('save', error.message)

    const saved = data as { lead_id: string; is_new: boolean; duplicate: boolean }
    if (!saved.duplicate) after(() => sendLeadAlert(orgId, saved.lead_id, conn.name, saved.is_new))
    return NextResponse.json({ ok: true, duplicate: saved.duplicate }, { status: saved.duplicate ? 200 : 201 })
}

function notSaved(where: string, message: string) {
    console.error(`[lead webhook] ${where}`, message)
    Sentry.captureMessage('A lead could not be saved', { level: 'error', extra: { where, message } })
    return NextResponse.json({ error: 'Not saved. Please send it again.' }, { status: 500 })
}

async function readBody(request: Request): Promise<unknown> {
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return 'too_big'
    const type = request.headers.get('content-type') ?? ''
    try {
        if (type.includes('multipart/form-data')) return fromPairs([...(await request.formData()).entries()].filter(([, v]) => typeof v === 'string'))
        const raw = await request.text()
        if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return 'too_big'
        if (type.includes('application/x-www-form-urlencoded')) return fromPairs([...new URLSearchParams(raw).entries()])
        return JSON.parse(raw)
    } catch {
        return null
    }
}

/** Tick boxes send one name several times: keep every value. */
function fromPairs(pairs: [string, unknown][]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [k, v] of pairs) out[k] = k in out ? [out[k], v].flat() : v
    return out
}
