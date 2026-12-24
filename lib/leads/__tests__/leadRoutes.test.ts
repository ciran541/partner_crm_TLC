import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), conn: vi.fn(), rpc: vi.fn(), window: vi.fn() }))
vi.mock('@sentry/nextjs', () => ({ captureMessage: vi.fn() }))
vi.mock('@/lib/auth/getUser', () => ({ getServerUser: m.user }))
vi.mock('@/lib/rateLimit', () => ({ checkWindow: m.window }))
vi.mock('@/lib/settings/server', async orig => ({ ...(await orig<typeof import('@/lib/settings/server')>()), loadOrgSettings: async () => ({ settings: (await import('@/lib/settings/schema')).DEFAULT_SETTINGS }) }))
vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({
        rpc: m.rpc,
        from: (t: string) => { const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: t === 'feature_access' ? m.access : m.conn }; return q },
    }),
}))
import { POST as incoming } from '@/app/api/leads/incoming/route'
import { GET as list, POST as add } from '@/app/api/insurance/leads/route'
import { GET as one, PATCH as patch } from '@/app/api/insurance/leads/[id]/route'
import { POST as bulk } from '@/app/api/insurance/leads/bulk/route'
import { POST as convert } from '@/app/api/insurance/leads/[id]/convert/route'
import { GET as uploads, POST as upload } from '@/app/api/insurance/leads/upload/route'
import { POST as readFile } from '@/app/api/insurance/leads/upload/read/route'
import { GET as menu } from '@/app/api/insurance/menu/route'
import { newKey } from '@/lib/leads/keys'

const key = newKey()
const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request('http://x/api', { method: 'POST', body, headers: { 'X-Hub-Key': key, 'Content-Type': 'application/json', ...headers } })
const from = { id: 'c', name: 'Refi form', lead_source: 'website_search' }
const answer = (ingest: unknown) => m.rpc.mockImplementation(async (fn: string) => fn === 'lead_connection_for' ? { data: from } : ingest)
const ingested = () => m.rpc.mock.calls.find(c => c[0] === 'lead_ingest')?.[1]

beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.conn.mockResolvedValue({ data: { org_id: 'o' } }); m.window.mockResolvedValue(null)
    answer({ data: { lead_id: 'l', is_new: true, duplicate: false } })
    m.access.mockResolvedValue({ data: null })
})

describe('webhook', () => {
    it('saves a lead', async () => {
        expect((await incoming(post(JSON.stringify({ source: 'Refi form', name: 'Tan', mobile: '91234567' })))).status).toBe(201)
        expect(m.rpc).toHaveBeenCalledWith('lead_connection_for', { p_org: 'o', p_name: 'Refi form', p_lead_source: 'website_search' })
        expect(m.rpc).toHaveBeenCalledWith('lead_ingest', expect.objectContaining({ p_org: 'o', p_connection: 'c', p_lead: expect.objectContaining({ mobile_key: '91234567', source_name: 'Refi form' }) }))
    })
    it('reads form-encoded bodies, keeping every ticked box', async () => {
        await incoming(post('name=Tan&mobile=91234567&needs=Refi&needs=Equity', { 'Content-Type': 'application/x-www-form-urlencoded' }))
        expect(ingested().p_lead.answers).toEqual([{ label: 'Needs', value: 'Refi, Equity' }])
    })
    it('a lead without a source is still saved', async () => {
        expect((await incoming(post(JSON.stringify({ name: 'Tan' })))).status).toBe(201)
        expect(m.rpc.mock.calls[0][1].p_name).toBe('No source given')
    })
    it('a retry is accepted', async () => {
        answer({ data: { lead_id: 'l', is_new: false, duplicate: true } })
        expect((await incoming(post(JSON.stringify({ name: 'Tan' })))).status).toBe(200)
    })
    it.each([
        ['no key', () => incoming(post('{}', { 'X-Hub-Key': '' })), 401],
        ['unknown key', () => { m.conn.mockResolvedValue({ data: null }); return incoming(post('{"name":"A"}')) }, 401],
        ['nothing in it', () => incoming(post('{}')), 400],
        ['not JSON', () => incoming(post('<html>')), 400],
        ['too big', () => incoming(post(JSON.stringify({ name: 'x'.repeat(70_000) }))), 413],
        ['too many', () => { m.window.mockResolvedValue({ success: false }); return incoming(post('{"name":"A"}')) }, 429],
    ])('%s is refused and nothing is saved', async (_n, call, status) => {
        expect((await call()).status).toBe(status)
        expect(m.rpc).not.toHaveBeenCalled()
    })
    it('a database problem says "send it again", without details', async () => {
        answer({ error: { message: 'secret table' } })
        const r = await incoming(post('{"name":"A"}'))
        expect(r.status).toBe(500)
        expect(await r.text()).not.toContain('secret')
    })
})

describe('who can see leads', () => {
    const ctx = { params: Promise.resolve({ id: ID }) }
    const calls = () => [list(new Request('http://x/api')), add(post('{}')), one(new Request('http://x'), ctx), patch(post('{}'), ctx), convert(post('{}'), ctx), bulk(post('{}')), uploads(), upload(post('{}')), readFile(post('{}'))]
    const as = (role: string, app_type: string) => m.user.mockResolvedValue({ user: { id: 'u' }, profile: { role, app_type } })

    it.each([['agent', 'insurance'], ['agent', 'property'], ['super_admin', 'insurance']])('%s (%s) without access gets "not found" everywhere', async (role, app) => {
        as(role, app)
        for (const r of await Promise.all(calls())) expect(r.status).toBe(404)
        expect(m.rpc).not.toHaveBeenCalled()
    })
    it('signed out: not found', async () => {
        m.user.mockResolvedValue({ user: null, profile: null })
        for (const r of await Promise.all(calls())) expect(r.status).toBe(404)
    })
    it('a Basic / Starter account is refused even if a row exists', async () => {
        as('agent', 'property'); m.access.mockResolvedValue({ data: { user_id: 'u' } })
        expect((await list(new Request('http://x/api'))).status).toBe(404)
    })
    it('a failed access check means no access', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: null, error: { message: 'down' } })
        expect((await list(new Request('http://x/api'))).status).toBe(404)
    })
    it("other people's menu says nothing", async () => {
        as('agent', 'insurance')
        expect(await (await menu()).json()).toEqual({ items: [] })
    })
    it('with access, the menu shows Leads with new + due', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: { user_id: 'u' } }); m.rpc.mockResolvedValue({ data: { status: { new: 2, contacted: 7 }, returning: 1, follow_up: 4, due: 2, all: 10 } })
        expect(await (await menu()).json()).toEqual({ items: [{ name: 'Leads', href: '/premium/leads', icon: 'inbox', badge: 5 }] })
    })
    it('uploaded rows are checked again on the server, which works out the mobile key itself', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: { user_id: 'u' } }); m.rpc.mockResolvedValue({ data: { added: 1, merged: 0, skipped: 0 } })
        const row = { name: 'A', mobile: '+65 9123 4567', email: null, status: 'contacted', received_at: '2025-01-01T00:00:00.000Z', precision: 'time', answers: [] }
        const send = (o: object) => upload(post(JSON.stringify({ action: 'rows', id: ID, rows: [{ ...row, ...o }] }))).then(r => r.status)
        for (const bad of [{ status: 'converted' }, { mobile: '12' }, { mobile: null }, { received_at: '2099-01-01T00:00:00.000Z' }]) expect(await send(bad)).toBe(400)
        expect(m.rpc).not.toHaveBeenCalled()
        expect(await send({ mobile_key: '99999999' })).toBe(200)
        expect(m.rpc).toHaveBeenCalledWith('lead_import', { p_org: expect.any(String), p_upload: ID, p_rows: [{ ...row, mobile_key: '91234567' }] })
    })
    it('a lead can only be updated with known fields', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: { user_id: 'u' } }); m.rpc.mockResolvedValue({ error: null })
        const send = (b: unknown) => patch(post(JSON.stringify(b)), ctx).then(r => r.status)
        expect(await send({ org_id: 'x' })).toBe(400)
        expect(await send({ status: 'converted' })).toBe(400)
        expect(await send({ status: 'follow_up' })).toBe(400)
        expect(await send({ follow_up_date: '2020-01-01' })).toBe(400)
        expect(await send({ follow_up_date: '' })).toBe(400)
        expect(m.rpc).not.toHaveBeenCalled()
        expect(await send({ status: 'contacted', note: 'Called' })).toBe(200)
        expect(m.rpc).toHaveBeenCalledWith('lead_update', expect.objectContaining({ p_actor: 'u', p_changes: { status: 'contacted' }, p_note: 'Called' }))
        expect(await send({ follow_up_date: null })).toBe(200)
        expect(m.rpc).toHaveBeenLastCalledWith('lead_update', expect.objectContaining({ p_changes: { follow_up_date: null } }))
    })
    it('the list passes its filters on, and sends a short line instead of the answers', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: { user_id: 'u' } })
        m.rpc.mockImplementation(async (fn: string) => fn === 'lead_list'
            ? { data: { rows: [{ id: ID, source_name: 'Meta', answers: [{ label: 'Service Required', value: 'Refinancing' }, { label: 'Loan Amount', value: '$400,000' }] }], next_cursor: null, total: 1 } }
            : { data: fn === 'lead_source_counts' ? [{ name: 'Meta', count: 1 }] : { status: {}, returning: 0, follow_up: 0, due: 0, all: 1 } })
        const get = (q: string) => list(new Request(`http://x/api?cursor=1|${ID}&${q}`))
        for (const q of ['view=x', 'view=new&status=fake', 'assigned=x', 'days=5', 'sort=toString']) expect((await get(q)).status).toBe(400)
        expect(m.rpc).not.toHaveBeenCalled()
        const r = await (await get(`view=lost&status=lost_reprice&source=META&assigned=none&search=tan&sort=oldest`)).json()
        expect(m.rpc).toHaveBeenCalledWith('lead_list', expect.objectContaining({ p_filter: { statuses: ['lost_reprice'], sources: ['meta'], assigned: 'none', search: 'tan' }, p_sort: 'oldest' }))
        expect(r.rows[0]).toEqual({ id: ID, source_name: 'Meta', wants: 'Refinancing · $400,000' })
    })
    it('many leads change together, never to "converted"', async () => {
        as('agent', 'insurance'); m.access.mockResolvedValue({ data: { user_id: 'u' } }); m.rpc.mockResolvedValue({ data: { done: 1, skipped: 0 } })
        const send = (b: unknown) => bulk(post(JSON.stringify(b))).then(r => r.status)
        for (const b of [{ ids: [ID] }, { ids: [], status: 'fake' }, { ids: [ID], status: 'converted' }, { ids: Array(201).fill(ID), status: 'fake' }]) expect(await send(b)).toBe(400)
        expect(m.rpc).not.toHaveBeenCalled()
        expect(await send({ ids: [ID, ID], status: 'fake' })).toBe(200)
        expect(m.rpc).toHaveBeenCalledWith('lead_bulk_update', expect.objectContaining({ p_leads: [ID], p_actor: 'u', p_changes: { status: 'fake' } }))
    })
})
