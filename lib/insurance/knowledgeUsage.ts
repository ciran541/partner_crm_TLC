/** How agents use Knowledge: daily totals by type of answer. Never who asked, or what. Browser-safe. */

/** The Ask route's reply types; the database allows exactly these. */
export const ASK_KINDS = ['article', 'live', 'calc', 'answer', 'related', 'none'] as const
export type AskKind = (typeof ASK_KINDS)[number]

export const KIND_LABEL: Record<AskKind, string> = {
    article: 'An article, word for word',
    live: "Today's rates, SORA or promotions",
    calc: 'A calculator',
    answer: 'AI, from several articles',
    related: 'Only the closest articles',
    none: 'Not covered',
}

export interface UsageSummary {
    /** First day ever counted; null before the first question. */
    since: string | null
    kinds: Partial<Record<AskKind, number>>
    top: { id: string; title: string; asks: number }[]
    live: number
    unused: number
}

/** Totals for the tiles. Shares are null with no questions: "0%" would read as a result. */
export function usageTotals(kinds: UsageSummary['kinds']) {
    const n = (...k: AskKind[]) => k.reduce((s, x) => s + (kinds[x] ?? 0), 0)
    const total = n(...ASK_KINDS)
    const group = (count: number) => ({ count, share: total ? Math.round((count / total) * 100) : null })
    return { total, instant: group(n('article', 'live', 'calc')), ai: group(n('answer')), unanswered: group(n('related', 'none')) }
}

/**
 * Agents' new questions on the live site only: not admins trying things out, not
 * local or preview testing, and not a calculator form being filled in again.
 */
export const shouldCount = (o: { admin: boolean; refill: boolean; environment?: string }) => !o.admin && !o.refill && o.environment === 'production'
