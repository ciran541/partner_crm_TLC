import { randomBytes } from 'node:crypto'

/**
 * The company's one lead-webhook key (lead_inbox_settings.webhook_key). Admins can
 * read it again in Settings, since every new form needs the same one. It can only
 * send leads in, never read anything.
 */
const KEY_RE = /^hub_[0-9a-f]{64}$/

/** Same shape as the column's default. */
export const newKey = () => `hub_${randomBytes(32).toString('hex')}`

/** The key from `X-Hub-Key` or `Authorization: Bearer …`. Never from the address, which gets logged. */
export function keyFrom(headers: Headers): string | null {
    const raw = headers.get('x-hub-key') ?? headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    const key = raw.trim()
    return KEY_RE.test(key) ? key : null
}
