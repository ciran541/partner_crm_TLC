/**
 * Lead Inbox: shared types and wording (agreed 2026-12-23).
 *
 * A LEAD is a person who enquired (website form, calculator, Meta ad). It is not
 * a case: it needs no follow-up date and never touches the pipeline or analytics
 * until someone converts it. One lead per mobile number, with every enquiry kept
 * under it. The rules that change data live in SQL (20261227000000_lead_inbox.sql).
 *
 * Private feature: only import this from the inbox's own screens, its routes and
 * the admin settings, never from a screen every agent loads.
 *
 * Pure: no React, no network.
 */

/** TLC's own statuses (2026-12-24). The database allows exactly these (20261230000000_lead_crm.sql). */
export const STATUS_LABELS = {
    new: 'New',
    assigned: 'Assigned',
    contacted: 'Contacted',
    referred: 'Referred',
    converted: 'Converted to case',
    closed_won: 'Closed Won',
    lost_reprice: 'Closed Lost - Reprice',
    lost_not_interested: 'Closed Lost - Not Interested',
    lost_not_eligible: 'Closed Lost - Not Eligible',
    lost_competitor: 'Closed Lost - Competitor',
    lost_uncontactable: 'Closed Lost - Uncontactable',
    fake: 'Fake',
    not_qualified: 'Not Qualified',
    did_not_enquire: 'Did not send enquiry',
    duplicate: 'Duplicate',
} as const
export type LeadStatus = keyof typeof STATUS_LABELS
export const LEAD_STATUSES = Object.keys(STATUS_LABELS) as LeadStatus[]
/** What a person can set by hand; 'converted' only happens by creating the case. */
export type SettableStatus = Exclude<LeadStatus, 'converted'>
export const SETTABLE_STATUSES = LEAD_STATUSES.filter((s): s is SettableStatus => s !== 'converted')
/** Still being worked: may have a follow-up date. Same as lead_is_open() in SQL. */
export const OPEN_STATUSES: readonly LeadStatus[] = ['new', 'assigned', 'contacted', 'referred']
export const isOpen = (s: LeadStatus) => OPEN_STATUSES.includes(s)

/** Views across the top of the list. No `statuses` = not about the status. */
export const LEAD_VIEWS = [
    { key: 'all', label: 'All' },
    { key: 'new', label: 'New', statuses: ['new'] },
    { key: 'progress', label: 'In progress', statuses: ['assigned', 'contacted', 'referred'] },
    { key: 'follow_up', label: 'Follow-up' },
    { key: 'won', label: 'Won', statuses: ['converted', 'closed_won'] },
    { key: 'lost', label: 'Closed Lost', statuses: ['lost_reprice', 'lost_not_interested', 'lost_not_eligible', 'lost_competitor', 'lost_uncontactable'] },
    { key: 'invalid', label: 'Not valid', statuses: ['fake', 'not_qualified', 'did_not_enquire', 'duplicate'] },
] as const satisfies readonly { key: string; label: string; statuses?: readonly LeadStatus[] }[]
export type LeadView = (typeof LEAD_VIEWS)[number]['key']
export const viewStatuses = (v: LeadView): readonly LeadStatus[] | undefined => {
    const x = LEAD_VIEWS.find(y => y.key === v)
    return x && 'statuses' in x ? x.statuses : undefined
}
/** Pill colour, by where the lead stands. */
export function statusTone(s: LeadStatus): 'new' | 'progress' | 'won' | 'lost' | 'invalid' {
    if (s === 'new') return 'new'
    return (['progress', 'won', 'lost'] as const).find(v => viewStatuses(v)!.includes(s)) ?? 'invalid'
}

/** "+6591234567" → "+65 9123 4567"; anything else as it is. */
export const showMobile = (m: string) => m.replace(/^(\+?65)?([3689]\d{3})(\d{4})$/, (_x, c, a, b) => `${c ? '+65 ' : ''}${a} ${b}`)

export const SORTS = { recent: 'Newest first', oldest: 'Oldest first', follow_up: 'Follow-up date' } as const
export type LeadSort = keyof typeof SORTS
export const PERIODS = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 365: 'Last 12 months' } as const

export interface LeadRow {
    id: string
    name: string | null
    mobile: string | null
    email: string | null
    status: LeadStatus
    follow_up_date: string | null
    assigned_to: string | null
    unread: boolean
    enquiry_count: number
    last_enquiry_at: string
    case_id: string | null
    source_name: string | null
    /** Its case's stage today, once converted. */
    case_stage: string | null
    /** What they want, in a few words: "Refinancing · $400,000 · DBS". */
    wants: string | null
    /** The mobile is on a case HUB already has (any agent, any plan). */
    is_client: boolean
}

export interface LeadCounts {
    status: Partial<Record<LeadStatus, number>>
    /** Converted clients who enquired again and nobody opened yet: listed under New. */
    returning: number
    follow_up: number
    due: number
    all: number
}
/** How many leads a view holds. */
export function viewCount(c: LeadCounts, v: LeadView): number {
    if (v === 'all') return c.all
    if (v === 'follow_up') return c.follow_up
    return (viewStatuses(v) ?? []).reduce((n, s) => n + (c.status[s] ?? 0), v === 'new' ? c.returning : 0)
}
export interface LeadPerson { id: string; name: string }
export interface LeadListMeta { counts: LeadCounts; sources: { name: string; count: number }[]; people: LeadPerson[]; me: string }

export interface LeadAnswer { label: string; value: string }
export interface LeadEnquiry {
    id: string
    source_name: string
    contact: { name?: string; mobile?: string; email?: string }
    answers: LeadAnswer[]
    received_at: string
}
export type LeadEventKind = 'note' | 'status' | 'assigned' | 'details' | 'returned' | 'converted' | 'follow_up'
export interface LeadEvent { id: number; kind: LeadEventKind; detail: Record<string, unknown>; by_user: string | null; by_name: string | null; created_at: string }
export interface LeadMatch { client_name: string | null; agent: string | null; plan: 'premium' | 'property'; status: string; owner: string; id: string }

export interface LeadDetail {
    lead: Omit<LeadRow, 'wants' | 'case_stage' | 'source_name' | 'is_client'> & { first_enquiry_at: string; lead_source: string | null }
    enquiries: LeadEnquiry[]
    events: LeadEvent[]
    matches: LeadMatch[]
    people: LeadPerson[]
    me: string
    /** Starting values for the case form, read from the enquiries. */
    prefill: Record<string, string>
}

/**
 * Who a mobile belongs to: a Singapore number's 8 digits (however it was typed),
 * otherwise every digit. Stricter than caseIntake's mobileKey (last 8 digits),
 * because leads with the same key are MERGED: two foreign numbers that merely
 * end alike must stay two people.
 */
export function leadMobileKey(v: string | null | undefined): string | null {
    const d = String(v ?? '').replace(/\D/g, '').replace(/^00/, '')
    if (/^65\d{8}$/.test(d)) return d.slice(2)
    return d.length >= 8 && d.length <= 15 ? d : null
}

/** Number for wa.me / international dialling: Singapore's 8 digits get 65 in front. */
export function internationalMobile(v: string | null | undefined): string | null {
    const k = leadMobileKey(v)
    return k ? (k.length === 8 ? `65${k}` : k) : null
}

/** "just now", "12 min ago", "3 h ago", "2 days ago", then a date. Speed matters, so recent leads read precisely. */
export function timeAgo(iso: string, now: number = Date.now()): string {
    const min = Math.floor((now - new Date(iso).getTime()) / 60_000)
    if (min < 1) return 'just now'
    if (min < 60) return `${min} min ago`
    if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`
    const days = Math.floor(min / (24 * 60))
    if (days <= 7) return `${days} day${days === 1 ? '' : 's'} ago`
    return new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric' })
}

/** Statuses used before 2026-12-24, still in old history lines. */
const OLD_LABELS: Record<string, string> = { follow_up: 'Follow up later', not_interested: 'Not interested', junk: 'Junk' }
const statusText = (v: unknown) => STATUS_LABELS[v as LeadStatus] ?? OLD_LABELS[str(v)] ?? str(v)
const dmy = (v: unknown) => str(v).split('-').reverse().join('/')
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** One history line in plain words. */
export function eventText(e: Pick<LeadEvent, 'kind' | 'detail'>, nameOf: (id: string) => string): string {
    const d = e.detail
    const who = (v: unknown) => (typeof v === 'string' && v ? nameOf(v) : 'nobody')
    switch (e.kind) {
        case 'note': return str(d.text)
        case 'status': return `Status changed to ${statusText(d.to)}${d.follow_up_date ? `, follow up ${dmy(d.follow_up_date)}` : ''}`
        case 'follow_up': return d.to ? `Follow up on ${dmy(d.to)}` : 'Follow-up date removed'
        case 'assigned': return `Assigned to ${who(d.to)}`
        case 'details': return `Changed the ${(Array.isArray(d.fields) ? d.fields : []).join(', ')}`
        case 'returned': return `Enquired again (was ${statusText(d.from)})`
        case 'converted': return `Converted to a case for ${who(d.to)}`
    }
}
