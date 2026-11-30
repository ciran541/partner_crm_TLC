import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auth/auditLog'
import { invalidateOrgSettings, orgIdOfUser } from '@/lib/settings/server'
import { DEFAULT_SETTINGS, MONEY_FIELDS, applySettingsPatch, parseSettings, settingChanges } from '@/lib/settings/schema'

// Company settings, admin side (Admin → Settings).
//   GET   → { settings, defaults, updatedAt }
//   PATCH { settings: <changed keys>, expectedUpdatedAt } → { settings, updatedAt }
// The admin edits their own company's row. Every save is validated against
// lib/settings/schema.ts, refused if someone else saved in between, and written
// to the Audit Log as "old → new" per setting.

async function readRow(orgId: string) {
    return createAdminClient().from('org_settings').select('settings, updated_at').eq('org_id', orgId).maybeSingle()
}

export async function GET() {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const { data, error } = await readRow(await orgIdOfUser(auth.userId))
    if (error) {
        console.error('[GET /api/admin/settings]', error.message)
        return NextResponse.json({ error: 'Could not load settings' }, { status: 500 })
    }
    return NextResponse.json({
        settings: parseSettings(data?.settings),
        defaults: DEFAULT_SETTINGS,
        updatedAt: data?.updated_at ?? null,
    })
}

export async function PATCH(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const body = await request.json().catch(() => null) as { settings?: unknown; expectedUpdatedAt?: string | null } | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

    const orgId = await orgIdOfUser(auth.userId)
    const { data: row, error: readErr } = await readRow(orgId)
    if (readErr) {
        console.error('[PATCH /api/admin/settings] read', readErr.message)
        return NextResponse.json({ error: 'Could not load settings' }, { status: 500 })
    }
    const currentUpdatedAt = (row?.updated_at as string | undefined) ?? null
    if ((body.expectedUpdatedAt ?? null) !== currentUpdatedAt) {
        return NextResponse.json({ error: 'Someone else changed the settings while you were editing. Reload to see their changes.' }, { status: 409 })
    }

    const before = parseSettings(row?.settings)
    const next = applySettingsPatch(before, body.settings)
    if (typeof next === 'string') return NextResponse.json({ error: next }, { status: 400 })

    const changes = settingChanges(before, next)
    if (!changes.length) return NextResponse.json({ settings: before, updatedAt: currentUpdatedAt })

    const db = createAdminClient()
    // Money terms are safe to change only once closed cases carry their own
    // (migration 20261222000000); before that a new rate would be applied to
    // cases that already closed. Refuse until the column exists.
    if (MONEY_FIELDS.some(f => before[f.key] !== next[f.key])) {
        const probe = await db.from('cases').select('commission_rate').limit(1)
        if (probe.error) {
            return NextResponse.json({ error: 'The database update for commission terms hasn’t been applied yet, so money settings can’t change. Everything else can.' }, { status: 409 })
        }
    }
    const now = new Date().toISOString()
    // Conditional on the updated_at we checked, so two saves can't both win.
    const write = row
        ? db.from('org_settings').update({ settings: next, updated_at: now, updated_by: auth.userId })
            .eq('org_id', orgId).eq('updated_at', currentUpdatedAt!).select('updated_at')
        : db.from('org_settings').insert({ org_id: orgId, settings: next, updated_at: now, updated_by: auth.userId }).select('updated_at')
    const { data: saved, error: writeErr } = await write
    if (writeErr) {
        console.error('[PATCH /api/admin/settings] write', writeErr.message)
        return NextResponse.json({ error: 'Could not save settings' }, { status: 500 })
    }
    if (!saved?.length) {
        return NextResponse.json({ error: 'Someone else changed the settings while you were editing. Reload to see their changes.' }, { status: 409 })
    }

    invalidateOrgSettings(orgId)
    await logAdminAction({
        actorId: auth.userId,
        action: 'settings_updated',
        targetType: 'organisation',
        details: Object.fromEntries(changes.map(c => [c.label, `${c.from} → ${c.to}`])),
    })
    return NextResponse.json({ settings: next, updatedAt: saved[0].updated_at })
}
