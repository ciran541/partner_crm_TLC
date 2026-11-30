/**
 * The "From" header for every HUB email: the company's name (company setting
 * `companyName`, default "The Loan Connection") on the configured address.
 *
 * A typed name can't break the header: line breaks and angle brackets are
 * removed, and a name with characters that need it is quoted. The default
 * stays exactly "The Loan Connection <address>", as before.
 */
export const DEFAULT_SENDER_NAME = 'The Loan Connection'

export function senderFrom(companyName: string | null | undefined, address: string): string {
    const name = (companyName ?? '').replace(/[\r\n]/g, ' ').replace(/[<>"\\]/g, '').replace(/\s+/g, ' ').trim() || DEFAULT_SENDER_NAME
    return /^[A-Za-z0-9 .'&-]+$/.test(name) ? `${name} <${address}>` : `"${name}" <${address}>`
}

/** Sign-off in client email footers: "The TLC Team" for TLC (unchanged), else the company's name. */
export function teamSignoff(companyName: string | null | undefined): string {
    const name = (companyName ?? '').trim()
    if (!name || name === DEFAULT_SENDER_NAME) return 'The TLC Team'
    return name.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}
