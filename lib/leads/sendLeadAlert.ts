import { Resend } from 'resend'
import * as Sentry from '@sentry/nextjs'
import { createAdminClient } from '@/lib/supabase/admin'
import { senderFrom } from '@/lib/email/sender'
import { loadOrgSettings } from '@/lib/settings/server'
import { loadLeadAccounts } from '@/lib/leads/access'
import { leadAlertContent } from '@/lib/leads/alertEmail'

const FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? 'noreply@tlcmortgage.sg'
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

/**
 * Email everyone with inbox access and alerts on, one email each. Runs after the
 * webhook has answered; the lead is already saved, so a mail problem is reported
 * to Sentry (without client details) and never fails the form.
 */
export async function sendLeadAlert(orgId: string, leadId: string, sourceName: string, isNew: boolean): Promise<void> {
    try {
        const [{ data: lead }, accounts, { settings }] = await Promise.all([
            createAdminClient().from('leads').select('name, mobile, email, status, assigned_to').eq('id', leadId).single(),
            loadLeadAccounts(orgId),
            loadOrgSettings(orgId),
        ])
        // Junk was marked by a person: a spammer retrying must not keep emailing.
        if (!lead || lead.status === 'junk') return
        const to = accounts.filter(a => a.has_access && a.active && a.email_alerts && a.email)
        if (!to.length) return
        const { subject, html, text } = leadAlertContent({
            leadId, name: lead.name, mobile: lead.mobile, email: lead.email, sourceName,
            kind: isNew ? 'new' : lead.status === 'converted' ? 'client' : 'again',
            assignedName: accounts.find(a => a.user_id === lead.assigned_to)?.name ?? null,
        }, APP_URL)
        const resend = new Resend(process.env.RESEND_API_KEY)
        const results = await Promise.all(to.map(a => resend.emails.send({
            from: senderFrom(settings.companyName, FROM_EMAIL), to: a.email, subject, html, text,
        })))
        const failed = results.map(r => r.error?.message).filter(Boolean)
        if (failed.length) throw new Error(failed.join('; '))
    } catch (err) {
        console.error('[lead alert]', err instanceof Error ? err.message : err)
        Sentry.captureMessage('New-lead email failed', { level: 'error', extra: { leadId, problem: String(err instanceof Error ? err.message : err).slice(0, 300) } })
    }
}
