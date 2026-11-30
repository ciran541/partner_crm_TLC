import { Resend } from 'resend'
import {
    clientLoanReminderContent, DEFAULT_COMPANY_NAME, DEFAULT_REMINDER_TEMPLATE,
    type ClientLoanReminderParams, type ReminderTemplate,
} from '@/lib/email/clientLoanReminderContent'
import { senderFrom } from '@/lib/email/sender'

/**
 * The client reminder email — sent by the daily insurance follow-up job, ONLY
 * for a Closed Won case whose agent ticked "Client agreed to receive a
 * reminder", once, on the follow-up date (see reminderDue() in
 * lib/insurance/followUps.ts).
 *
 * Goes to the AGENT'S client, from TLC's address, with the agent as reply-to,
 * so the client's reply reaches the person who looks after them.
 *
 * Wording: a company setting (Admin → Settings → Client reminder email);
 * the default is the 2026-11-20 draft, see clientLoanReminderContent.ts.
 */

const resend = new Resend(process.env.RESEND_API_KEY)
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? 'noreply@tlcmortgage.sg'

// Content (and the editable template) lives in clientLoanReminderContent.ts.
export { clientLoanReminderContent, type ClientLoanReminderParams } from '@/lib/email/clientLoanReminderContent'

/** Throws on failure, so the caller can leave the reminder un-marked and retry tomorrow. */
export async function sendClientLoanReminder(
    p: ClientLoanReminderParams,
    template: ReminderTemplate = DEFAULT_REMINDER_TEMPLATE,
    companyName: string = DEFAULT_COMPANY_NAME,
): Promise<void> {
    const { subject, html, text } = clientLoanReminderContent(p, template, companyName)
    const { error } = await resend.emails.send({
        from: senderFrom(companyName, FROM_EMAIL),
        to: p.to,
        replyTo: p.agentEmail || undefined,
        subject,
        html,
        text,
    })
    if (error) throw new Error(error.message)
}
