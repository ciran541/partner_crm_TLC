import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { logAdminAction } from '@/lib/auth/auditLog'
import { sendTwoStepResetEmails } from '@/lib/email/sendTwoStepReset'

const Body = z.object({ id: z.uuid() })

/**
 * POST /api/admin/reset-two-step { id }: for a lost phone. Removes every
 * authenticator on the account, records it, and tells the person AND every
 * admin by email, because it is also what someone with a stolen admin login
 * would try. An admin then has to set it up again at the next page they open.
 */
export async function POST(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const body = Body.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Missing user' }, { status: 400 })
    const { id } = body.data
    if (id === auth.userId) return NextResponse.json({ error: 'Manage your own devices in My Security.' }, { status: 400 })

    const db = createAdminClient()
    const { data, error } = await db.auth.admin.mfa.listFactors({ userId: id })
    if (error) {
        console.error('[reset-two-step] listing failed', error.message)
        return NextResponse.json({ error: 'Couldn’t load this user’s devices. Nothing was changed.' }, { status: 500 })
    }
    if (!data.factors.some(f => f.status === 'verified')) return NextResponse.json({ error: 'Two-step login isn’t on for this user.' }, { status: 409 })

    for (const f of data.factors) {
        const { error: failed } = await db.auth.admin.mfa.deleteFactor({ id: f.id, userId: id })
        if (failed) {
            console.error('[reset-two-step] delete failed', failed.message)
            return NextResponse.json({ error: 'Couldn’t remove every device. Please try again.' }, { status: 500 })
        }
    }

    await logAdminAction({ actorId: auth.userId, action: 'two_step_reset', targetType: 'profile', targetId: id })
    const emailed = await sendTwoStepResetEmails(db, { userId: id, actorId: auth.userId })
    return NextResponse.json({ success: true, emailed })
}
