/**
 * Only ever redirect within our own site. String-concatenating `${origin}${next}`
 * was an open redirect: next=@evil.com produced https://ourapp.com@evil.com
 * (everything before the @ is read as a username), and //evil.com or /\evil.com
 * are protocol-relative to browsers. Resolving against our origin and then
 * comparing origins catches all of those forms without enumerating them.
 */
export function safeNextPath(raw: string | null, origin: string, fallback = '/'): string {
    if (!raw) return fallback
    try {
        const url = new URL(raw, origin)
        if (url.origin !== origin) return fallback
        return url.pathname + url.search + url.hash
    } catch {
        return fallback
    }
}
