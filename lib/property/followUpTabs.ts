/**
 * Basic & Starter's Follow Up page: which tab a case belongs to.
 * Overdue is strictly before today: a follow-up due today is not late yet.
 * Dates are compared as YYYY-MM-DD in Singapore time (todaySgt()).
 */
export type FollowUpTab = 'overdue' | 'today' | 'upcoming'

export const FOLLOW_UP_TABS: FollowUpTab[] = ['overdue', 'today', 'upcoming']

export function followUpTab(date: string, today: string): FollowUpTab {
    const d = date.slice(0, 10)
    return d < today ? 'overdue' : d === today ? 'today' : 'upcoming'
}

/** Cases by tab, each soonest first (so the longest overdue is on top). */
export function groupFollowUps<T extends { follow_up_date: string }>(cases: T[], today: string): Record<FollowUpTab, T[]> {
    const groups: Record<FollowUpTab, T[]> = { overdue: [], today: [], upcoming: [] }
    for (const c of cases) groups[followUpTab(c.follow_up_date, today)].push(c)
    for (const t of FOLLOW_UP_TABS) groups[t].sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date))
    return groups
}

/** The most urgent tab with cases in it, or null when there are none. */
export function urgentFollowUpTab(groups: Record<FollowUpTab, unknown[]>, except?: FollowUpTab): FollowUpTab | null {
    return FOLLOW_UP_TABS.find(t => t !== except && groups[t].length > 0) ?? null
}

/** "Due today" · "3 days overdue" · "in 12 days" */
export function dueLabel(date: string, today: string): string {
    const days = Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
    if (days === 0) return 'Due today'
    const n = Math.abs(days)
    const text = `${n} day${n === 1 ? '' : 's'}`
    return days < 0 ? `${text} overdue` : `in ${text}`
}
