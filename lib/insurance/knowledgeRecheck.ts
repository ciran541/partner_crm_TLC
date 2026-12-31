/**
 * When a live Knowledge article must be checked again. Pure and browser-safe;
 * pinned by __tests__/knowledgeRecheck.test.ts.
 *
 * TLC's own articles often rest on a page HUB watches (ABSD, LTV…) without
 * being drafted from it, so they are matched to it by their source link.
 */

export type Recheck = 'changed' | 'unchecked' | 'due'

/** Days a check lasts. A watched page tells us itself when it changes, so its articles only need a yearly look. */
export const RECHECK_DAYS = { watched: 365, source: 90, none: 180 } as const

export interface RecheckArticle {
    status: string
    source?: string | null
    checked_on?: string | null
    source_changed_at?: string | null
    official_page_id?: string | null
}

/** One page however its address is written: %27 or ', www or not, a trailing slash, ?query or #part. */
export function pageKey(url: string): string | null {
    if (!URL.canParse(url)) return null
    const u = new URL(url)
    let path = u.pathname
    try { path = decodeURIComponent(path) } catch { /* keep it as written */ }
    return `${u.hostname.replace(/^www\./, '')}${path.replace(/\/+$/, '')}`.toLowerCase()
}

/** A source can hold several links, or a link inside a sentence. */
export function citesPage(source: string | null | undefined, pageUrl: string): boolean {
    const key = pageKey(pageUrl)
    return !!key && (source?.match(/https?:\/\/[^\s,;]+/g) ?? []).some(u => pageKey(u) === key)
}

const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** The date its check runs out; null when it was never checked. */
export function checkRunsOut(a: RecheckArticle, watchedUrls: string[]): string | null {
    if (!a.checked_on) return null
    const watched = !!a.official_page_id || watchedUrls.some(u => citesPage(a.source, u))
    return addDays(a.checked_on, RECHECK_DAYS[watched ? 'watched' : a.source?.trim() ? 'source' : 'none'])
}

/** Why a live article needs checking, or null. Drafts are never "due": they wait to be published. */
export function recheckReason(a: RecheckArticle, watchedUrls: string[], today: string): Recheck | null {
    if (a.status !== 'published') return null
    if (a.source_changed_at) return 'changed'
    const until = checkRunsOut(a, watchedUrls)
    return !until ? 'unchecked' : until <= today ? 'due' : null
}

/** Pages HUB really reads; one it can't open or hasn't read yet protects nothing. */
export const watchedUrls = (pages: { url: string; status: string }[]) => pages.filter(p => p.status !== 'blocked' && p.status !== 'new').map(p => p.url)
