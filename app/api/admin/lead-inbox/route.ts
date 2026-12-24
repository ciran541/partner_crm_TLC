import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { logAdminAction } from '@/lib/auth/auditLog'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadOrgSettings, orgIdOfUser } from '@/lib/settings/server'
import { activeLeadSources, isLeadSource, leadSourceLabel } from '@/lib/insurance/leadSources'
import { loadLeadAccounts } from '@/lib/leads/access'
import { newKey } from '@/lib/leads/keys'

export const dynamic = 'force-dynamic'

/**
 * Admin → Settings → Lead Inbox: who can open it, the one webhook, where leads
 * have come from, and the commission on cases that come from it. Every change saves at once and goes to
 * the Audit Log. Managing it does not show an admin any lead.
 *
 *   GET  → { people, candidates, webhook, sources, settings, leadSources }
 *   POST → { action, … } (see `actions`)
 */
export async function GET() {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const orgId = await orgIdOfUser(auth.userId)
    const db = createAdminClient()
    try {
        // A company's first visit creates its row, and with it its webhook key.
        const row = () => db.from('lead_inbox_settings').select('agent_share, default_assignee, webhook_key').eq('org_id', orgId).maybeSingle()
        const ownRow = async () => {
            const found = await row()
            if (found.data || found.error) return found
            const { error } = await db.from('lead_inbox_settings').upsert({ org_id: orgId }, { onConflict: 'org_id', ignoreDuplicates: true })
            return error ? { data: null, error } : row()
        }
        const [accounts, sources, settings, { settings: org }] = await Promise.all([
            loadLeadAccounts(orgId),
            db.from('lead_connections').select('id, name, lead_source, received_count, last_received_at').eq('org_id', orgId).order('last_received_at', { ascending: false, nullsFirst: false }),
            ownRow(),
            loadOrgSettings(orgId),
        ])
        const problem = sources.error ?? settings.error
        if (problem) throw new Error(problem.message)
        return NextResponse.json({
            people: accounts.filter(a => a.has_access),
            candidates: accounts.filter(a => !a.has_access).map(a => ({ name: a.name, email: a.email })),
            webhook: { url: `${process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/api/leads/incoming`, key: settings.data?.webhook_key },
            sources: sources.data,
            settings: { agentShare: Number(settings.data?.agent_share ?? 0), defaultAssignee: settings.data?.default_assignee ?? null },
            leadSources: activeLeadSources(org.leadSources).map(s => ({ value: s.value, label: s.label })),
        })
    } catch (err) {
        console.error('[GET /api/admin/lead-inbox]', err)
        return NextResponse.json({ error: 'Could not load the Lead Inbox settings. If HUB was just updated, its database change may not be applied yet.' }, { status: 500 })
    }
}

const id = z.string().uuid()
const actions = z.discriminatedUnion('action', [
    z.object({ action: z.literal('add_person'), email: z.string().trim().min(1, 'Enter an email') }),
    z.object({ action: z.literal('remove_person'), userId: id }),
    z.object({ action: z.literal('set_alerts'), userId: id, on: z.boolean() }),
    z.object({ action: z.literal('set_lead_source'), id, leadSource: z.string() }),
    z.object({ action: z.literal('remove_source'), id }),
    z.object({ action: z.literal('new_key') }),
    z.object({ action: z.literal('save_settings'), agentShare: z.number().min(0).max(1).optional(), defaultAssignee: id.nullable().optional() }),
])

export async function POST(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const parsed = actions.safeParse(await request.json().catch(() => null))
    const no = (error: string, status = 400) => NextResponse.json({ error }, { status })
    if (!parsed.success) return no(parsed.error.issues[0]?.message ?? 'Invalid request')
    const b = parsed.data
    const orgId = await orgIdOfUser(auth.userId)
    const db = createAdminClient()
    const log = (details: Record<string, unknown>, targetId?: string) =>
        logAdminAction({ actorId: auth.userId, action: 'lead_inbox_updated', targetType: 'lead_inbox', targetId, details })
    const failed = (error: { code?: string; message: string }) => {
        console.error(`[POST /api/admin/lead-inbox] ${b.action}`, error)
        return no('Could not save. Please try again.', 500)
    }

    switch (b.action) {
        case 'add_person': {
            const account = (await loadLeadAccounts(orgId)).find(a => a.email.toLowerCase() === b.email.toLowerCase())
            if (!account) return no('No active Premium account uses that email.', 404)
            if (account.has_access) return no(`${account.name} already has access.`, 409)
            const { error } = await db.from('feature_access').insert({ user_id: account.user_id, feature: 'lead_inbox', org_id: orgId, granted_by: auth.userId })
            if (error) return failed(error)
            await log({ 'Access given to': `${account.name} (${account.email})` }, account.user_id)
            return NextResponse.json({ ok: true })
        }
        case 'remove_person': {
            const account = (await loadLeadAccounts(orgId)).find(a => a.user_id === b.userId)
            const { data: freed, error } = await db.rpc('lead_inbox_remove_user', { p_org: orgId, p_user: b.userId, p_actor: auth.userId })
            if (error) return failed(error)
            if (freed == null) return no('They no longer have access.', 404)
            await log({ 'Access removed from': account ? `${account.name} (${account.email})` : b.userId, 'Leads now unassigned': freed }, b.userId)
            return NextResponse.json({ ok: true, freed })
        }
        case 'set_alerts': {
            const { data, error } = await db.from('feature_access').update({ email_alerts: b.on }).eq('user_id', b.userId).eq('org_id', orgId).eq('feature', 'lead_inbox').select('user_id')
            if (error) return failed(error)
            return data?.length ? NextResponse.json({ ok: true }) : no('They no longer have access.', 404)
        }
        case 'set_lead_source': {
            const { settings } = await loadOrgSettings(orgId)
            if (!isLeadSource(b.leadSource, settings.leadSources)) return no('Choose a lead source')
            const { data: old } = await db.from('lead_connections').select('name, lead_source').eq('id', b.id).eq('org_id', orgId).maybeSingle()
            if (!old) return no('That source is no longer in the list.', 404)
            const { error } = await db.from('lead_connections').update({ lead_source: b.leadSource }).eq('id', b.id).eq('org_id', orgId)
            if (error) return failed(error)
            const label = (v: string) => leadSourceLabel(v, settings.leadSources)
            await log({ Source: old.name, 'Lead source': `${label(old.lead_source)} → ${label(b.leadSource)}` }, b.id)
            return NextResponse.json({ ok: true })
        }
        // Only the list entry: its leads stay, and each enquiry keeps its own source name.
        case 'remove_source': {
            const { data, error } = await db.from('lead_connections').delete().eq('id', b.id).eq('org_id', orgId).select('name')
            if (error) return failed(error)
            if (!data?.length) return no('That source is no longer in the list.', 404)
            await log({ 'Source removed from the list': data[0].name }, b.id)
            return NextResponse.json({ ok: true })
        }
        case 'new_key': {
            const { data, error } = await db.from('lead_inbox_settings').update({ webhook_key: newKey(), updated_at: new Date().toISOString(), updated_by: auth.userId }).eq('org_id', orgId).select('org_id')
            if (error) return failed(error)
            if (!data?.length) return no('Refresh the page and try again.', 404)
            await log({ 'Webhook key': 'replaced' })
            return NextResponse.json({ ok: true })
        }
        case 'save_settings': {
            const { data: old, error: readErr } = await db.from('lead_inbox_settings').select('agent_share, default_assignee').eq('org_id', orgId).maybeSingle()
            if (readErr) return failed(readErr)
            const accounts = await loadLeadAccounts(orgId)
            if (b.defaultAssignee && !accounts.some(a => a.user_id === b.defaultAssignee && a.has_access && a.active)) return no('That person doesn’t have access.')
            const before = { agent_share: Number(old?.agent_share ?? 0), default_assignee: (old?.default_assignee ?? null) as string | null }
            const next = {
                agent_share: b.agentShare === undefined ? before.agent_share : Math.round(b.agentShare * 1e4) / 1e4,
                default_assignee: b.defaultAssignee === undefined ? before.default_assignee : b.defaultAssignee,
            }
            const { error } = await db.from('lead_inbox_settings').upsert({ org_id: orgId, ...next, updated_at: new Date().toISOString(), updated_by: auth.userId })
            if (error) return failed(error)
            const pct = (v: number) => `${+(v * 100).toFixed(2)}%`
            const who = (v: string | null) => accounts.find(a => a.user_id === v)?.name ?? 'nobody'
            const changes = {
                ...(next.agent_share !== before.agent_share ? { 'Person’s share of a lead’s commission': `${pct(before.agent_share)} → ${pct(next.agent_share)}` } : {}),
                ...(next.default_assignee !== before.default_assignee ? { 'New leads go to': `${who(before.default_assignee)} → ${who(next.default_assignee)}` } : {}),
            }
            if (Object.keys(changes).length) await log(changes)
            return NextResponse.json({ ok: true })
        }
    }
}
