/**
 * Content of the client reminder email (sendClientLoanReminder.ts sends it).
 * Pure, no Resend import, so the admin Settings page can preview it.
 *
 * The wording is a company setting (settings.reminderEmail + companyName).
 * DEFAULT_REMINDER_TEMPLATE is the wording signed off on 2026-11-20 and renders
 * byte-for-byte the email HUB sent before it became editable
 * (lib/settings/__tests__/reminderEmail.fixture.json pins that). It avoids
 * promising savings or that a review is free; admins editing it should keep
 * to that.
 *
 * Placeholders (REMINDER_PLACEHOLDERS) are filled from the case; values are
 * HTML-escaped. Paragraphs are separated by a blank line.
 */

export interface ReminderTemplate {
    subject: string
    heading: string
    body: string
    footer: string
}

export const DEFAULT_REMINDER_TEMPLATE: ReminderTemplate = {
    subject: 'Time to review your home loan, {first_name}',
    heading: 'Time to review your home loan',
    body: [
        'Hi {first_name},',
        'When you took up your home loan{with_bank}, you asked us to remind you when it was time to review it.{lock_in_sentence}',
        'Once a lock-in period ends, the interest rate on many loans goes up. Reviewing your loan before then gives you time to compare what banks are offering and decide whether to reprice or refinance.',
        "{agent_name} will be in touch to go through your options. If you'd like to talk sooner, you can reach them directly:",
    ].join('\n\n'),
    footer: "You're receiving this because you agreed to a reminder from {agent_name} at {company_name}. If you'd rather not get these, just reply and let us know.",
}

export const REMINDER_PLACEHOLDERS: { key: string; help: string }[] = [
    { key: 'first_name', help: "Client's first name (\"there\" if unknown)" },
    { key: 'agent_name', help: "Agent's name" },
    { key: 'company_name', help: 'Company name (Settings)' },
    { key: 'with_bank', help: '" with DBS", or nothing if the bank is unknown' },
    { key: 'lock_in_sentence', help: '" Your current lock-in period ends on 31 March 2027.", or nothing' },
    { key: 'bank', help: 'Bank name, or nothing' },
    { key: 'lock_in_end', help: 'Lock-in end date, or nothing' },
]

export const REMINDER_LIMITS: Record<keyof ReminderTemplate, number> = { subject: 150, heading: 100, body: 2000, footer: 500 }

/** Placeholders used in a text that aren't known; empty = fine. */
export function unknownPlaceholders(text: string): string[] {
    const known = new Set(REMINDER_PLACEHOLDERS.map(p => p.key))
    return [...new Set([...text.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]))].filter(k => !known.has(k))
}

export interface ClientLoanReminderParams {
    to: string
    clientName: string
    agentName: string
    agentMobile?: string | null
    agentEmail?: string | null
    bank?: string | null
    /** YYYY-MM-DD, when known. */
    lockInEnd?: string | null
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-SG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export const DEFAULT_COMPANY_NAME = 'The Loan Connection'

export function clientLoanReminderContent(
    p: ClientLoanReminderParams,
    template: ReminderTemplate = DEFAULT_REMINDER_TEMPLATE,
    companyName: string = DEFAULT_COMPANY_NAME,
): { subject: string; html: string; text: string } {
    const first = p.clientName.trim().split(/\s+/)[0] || 'there'
    const agent = p.agentName.trim() || 'Your loan specialist'
    const company = companyName.trim() || DEFAULT_COMPANY_NAME
    const values: Record<string, string> = {
        first_name: first,
        agent_name: agent,
        company_name: company,
        with_bank: p.bank ? ` with ${p.bank}` : '',
        lock_in_sentence: p.lockInEnd ? ` Your current lock-in period ends on ${fmtDate(p.lockInEnd)}.` : '',
        bank: p.bank ?? '',
        lock_in_end: p.lockInEnd ? fmtDate(p.lockInEnd) : '',
    }
    const fill = (t: string) => t.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in values ? values[k] : m))

    const subject = fill(template.subject)
    const heading = fill(template.heading)
    const paragraphs = template.body.split(/\n\s*\n/).map(s => fill(s.trim())).filter(Boolean)
    const footer = fill(template.footer)
    const contact = [p.agentMobile && `Mobile: ${p.agentMobile}`, p.agentEmail && `Email: ${p.agentEmail}`].filter(Boolean) as string[]

    const textBody = paragraphs.flatMap((para, i) => (i === 0 ? [para] : ['', para]))
    const text = [...textBody, ...contact, '', company, '', footer].join('\n')

    const paraHtml = paragraphs
        .map((para, i) => `<p style="margin:0 0 ${i === paragraphs.length - 1 ? 10 : 14}px;">${esc(para)}</p>`)
        .join('\n          ')

    const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:white;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
        <tr><td style="background:#052d4a;padding:28px 36px;">
          <p style="margin:0;color:rgba(255,255,255,0.75);font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:1px;">${esc(company)}</p>
          <h1 style="margin:8px 0 0;color:white;font-size:21px;font-weight:700;">${esc(heading)}</h1>
        </td></tr>
        <tr><td style="padding:28px 36px;color:#334155;font-size:15px;line-height:1.6;">
          ${paraHtml}
          ${contact.length ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 18px;background:#f1f5f9;border-radius:8px;width:100%;"><tr><td style="padding:14px 16px;">
            <p style="margin:0 0 4px;font-weight:700;color:#052d4a;">${esc(agent)}</p>
            ${contact.map(c => `<p style="margin:0;color:#475569;font-size:14px;">${esc(c)}</p>`).join('')}
          </td></tr></table>` : ''}
          <p style="margin:0;">${esc(company)}</p>
        </td></tr>
        <tr><td style="padding:16px 36px 24px;border-top:1px solid #f1f5f9;color:#94a3b8;font-size:12px;line-height:1.5;">${esc(footer)}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

    return { subject, html, text }
}
