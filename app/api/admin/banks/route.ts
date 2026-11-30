import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auth/auditLog'
import { invalidateBanksCache } from '@/lib/insurance/banksCache'

// The bank list (Admin → Settings → Banks): the `banks` table that every bank
// dropdown reads (New Case, mass upload, workflows, Basic & Starter cases) plus
// the Priority Banking filter on Rates.
//
//   GET                                  → { banks: [...] } incl. hidden
//   POST  { name }                       → add (shown, last)
//   PATCH { id, is_active?, priority_banking? } → show/hide, Priority flag
//   PATCH { order: id[] }                → new display order
//
// No rename and no delete on purpose: cases, rate packages and promotions store
// the bank's NAME as text, so renaming or deleting would orphan them. Hide instead.
// Banks are shared reference data (Singapore's banks), not per company.

const COLS = 'id, name, is_active, sort_order, priority_banking'

export async function GET() {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const { data, error } = await createAdminClient().from('banks').select(COLS).order('sort_order').order('name')
    if (error) {
        console.error('[GET /api/admin/banks]', error.message)
        return NextResponse.json({ error: 'Could not load banks' }, { status: 500 })
    }
    return NextResponse.json({ banks: data ?? [] })
}

export async function POST(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const body = await request.json().catch(() => null) as { name?: unknown } | null
    const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : ''
    if (!name) return NextResponse.json({ error: 'Type the bank’s name' }, { status: 400 })
    if (name.length > 60) return NextResponse.json({ error: 'Bank name is longer than 60 characters' }, { status: 400 })

    const db = createAdminClient()
    const { data: all, error: readErr } = await db.from('banks').select('name, sort_order')
    if (readErr) return NextResponse.json({ error: 'Could not load banks' }, { status: 500 })
    if ((all ?? []).some(b => (b.name as string).toLowerCase() === name.toLowerCase())) {
        return NextResponse.json({ error: `${name} is already in the list (it may be hidden)` }, { status: 409 })
    }
    const last = Math.max(0, ...(all ?? []).map(b => Number(b.sort_order) || 0))
    const { data, error } = await db.from('banks').insert({ name, sort_order: last + 1, is_active: true }).select(COLS).single()
    if (error) {
        console.error('[POST /api/admin/banks]', error.message)
        return NextResponse.json({ error: 'Could not add the bank' }, { status: 500 })
    }
    invalidateBanksCache()
    await logAdminAction({ actorId: auth.userId, action: 'bank_added', targetType: 'bank', details: { bank: name } })
    return NextResponse.json({ bank: data })
}

export async function PATCH(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const body = await request.json().catch(() => null) as
        { id?: unknown; is_active?: unknown; priority_banking?: unknown; order?: unknown } | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const db = createAdminClient()

    if (Array.isArray(body.order)) {
        const ids = body.order
        if (!ids.length || ids.length > 200 || !ids.every(x => typeof x === 'string')) {
            return NextResponse.json({ error: 'Invalid order' }, { status: 400 })
        }
        const { data: all } = await db.from('banks').select('id')
        const known = new Set((all ?? []).map(b => b.id as string))
        if (ids.length !== known.size || !ids.every(id => known.has(id as string))) {
            return NextResponse.json({ error: 'The bank list changed. Reload and try again.' }, { status: 409 })
        }
        const results = await Promise.all(ids.map((id, i) => db.from('banks').update({ sort_order: i + 1 }).eq('id', id as string)))
        if (results.some(r => r.error)) return NextResponse.json({ error: 'Could not save the order' }, { status: 500 })
        invalidateBanksCache()
        await logAdminAction({ actorId: auth.userId, action: 'banks_reordered', targetType: 'bank' })
        return NextResponse.json({ ok: true })
    }

    if (typeof body.id !== 'string') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const changes: Record<string, boolean> = {}
    if (typeof body.is_active === 'boolean') changes.is_active = body.is_active
    if (typeof body.priority_banking === 'boolean') changes.priority_banking = body.priority_banking
    if (!Object.keys(changes).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

    const { data, error } = await db.from('banks').update(changes).eq('id', body.id).select(COLS).maybeSingle()
    if (error) {
        console.error('[PATCH /api/admin/banks]', error.message)
        return NextResponse.json({ error: 'Could not save the bank' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Bank not found' }, { status: 404 })
    invalidateBanksCache()
    await logAdminAction({
        actorId: auth.userId, action: 'bank_updated', targetType: 'bank',
        details: {
            bank: data.name,
            ...(changes.is_active !== undefined ? { shown: changes.is_active ? 'Yes' : 'No' } : {}),
            ...(changes.priority_banking !== undefined ? { priority_banking: changes.priority_banking ? 'Yes' : 'No' } : {}),
        },
    })
    return NextResponse.json({ bank: data })
}
