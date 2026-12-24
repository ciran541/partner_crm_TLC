/** The "new lead" email. Pure, tested in __tests__/leadAlert.test.ts. */

export interface LeadAlert {
    leadId: string
    name: string | null
    mobile: string | null
    email: string | null
    sourceName: string
    kind: 'new' | 'again' | 'client'
    assignedName: string | null
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export function leadAlertContent(a: LeadAlert, appUrl: string): { subject: string; html: string; text: string } {
    const who = oneLine(a.name ?? '') || a.mobile || a.email || 'No name given'
    const heading = a.kind === 'new' ? 'New lead' : a.kind === 'again' ? 'Enquired again' : 'Existing client enquired again'
    const link = `${appUrl}/premium/leads?id=${a.leadId}`
    const rows: [string, string, string?][] = [
        ['Name', oneLine(a.name ?? '') || 'Not given'],
        ['Mobile', a.mobile ?? 'Not given', a.mobile ? `tel:${a.mobile.replace(/[^\d+]/g, '')}` : undefined],
        ['Email', a.email ?? 'Not given'],
        ['From', oneLine(a.sourceName)],
        ['Assigned to', a.assignedName ?? 'Nobody yet'],
    ]
    return {
        subject: `${heading}: ${who} (${oneLine(a.sourceName)})`.slice(0, 150),
        text: [`${heading}`, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', `Open in HUB: ${link}`].join('\n'),
        html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
<h1 style="font-size:20px;color:#052d4a;margin:0 0 16px">${heading}</h1>
<table style="width:100%;border-collapse:collapse;font-size:15px">${rows.map(([k, v, href]) => `<tr><td style="padding:8px 0;color:#64748b;width:110px">${k}</td><td style="padding:8px 0;font-weight:600">${href ? `<a href="${esc(href)}" style="color:#0369a1">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}</table>
<p style="margin:24px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#052d4a;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px">Open in HUB</a></p>
</div>`,
    }
}
