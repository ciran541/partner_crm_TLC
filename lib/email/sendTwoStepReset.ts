import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

const FROM = `TLC HUB <${process.env.RESEND_FROM_EMAIL ?? 'noreply@tlcmortgage.sg'}>`

/** Plain-text security notice to the person and to every active admin. True when every email was accepted. Never throws. */
export async function sendTwoStepResetEmails(db: SupabaseClient, { userId, actorId }: { userId: string; actorId: string }): Promise<boolean> {
    try {
        const [{ data: admins, error }, { data: named }] = await Promise.all([
            db.from('profiles').select('id').in('role', ['admin', 'super_admin']).eq('status', 'active'),
            db.from('profiles').select('id, name').in('id', [userId, actorId]),
        ])
        if (error) throw error
        const nameOf = (id: string) => named?.find(p => p.id === id)?.name || 'Unnamed user'
        const ids = [...new Set([userId, ...(admins ?? []).map(a => a.id as string)])]
        const when = new Date().toLocaleString('en-SG', { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'short' })

        const resend = new Resend(process.env.RESEND_API_KEY)
        const results = await Promise.all(ids.map(async id => {
            const { data } = await db.auth.admin.getUserById(id)
            const to = data.user?.email
            if (!to) return false
            const own = id === userId
            const { error: failed } = await resend.emails.send({
                from: FROM, to,
                subject: own ? 'Your TLC HUB two-step login was reset' : `Two-step login reset for ${nameOf(userId)}`,
                text: own
                    ? `${nameOf(actorId)} (admin) reset your two-step login on ${when}. The devices you used for codes no longer work.\n\nSign in with your password and set it up again.\n\nIf you didn't ask for this, tell an admin straight away.\n\nTLC HUB`
                    : `${nameOf(actorId)} reset two-step login for ${nameOf(userId)} on ${when}.\n\nIf this wasn't expected, change the password of both accounts and check Admin > Audit Log.\n\nTLC HUB`,
            })
            if (failed) console.error('[two-step reset email]', failed.message)
            return !failed
        }))
        return results.every(Boolean)
    } catch (err) {
        console.error('[two-step reset email]', err)
        return false
    }
}
