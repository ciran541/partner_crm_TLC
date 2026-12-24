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

export const LEAD_STATUSES = ['new', 'contacted', 'follow_up', 'converted', 'not_interested', 'junk'] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]
/** What a person can set by hand; 'converted' only happens by creating the case. */
export const SETTABLE_STATUSES = ['new', 'contacted', 'follow_up', 'not_interested', 'junk'] as const satisfies readonly LeadStatus[]

export const STATUS_LABELS: Record<LeadStatus, string> = {
    new: 'New', contacted: 'Contacted', follow_up: 'Follow up later',
    converted: 'Converted', not_interested: 'Not interested', junk: 'Junk',
}

export const LEAD_TABS = ['new', 'contacted', 'follow_up', 'converted', 'closed', 'all'] as const
export type LeadTab = (typeof LEAD_TABS)[number]
export const TAB_LABELS: Record<LeadTab, string> = {
    new: 'New', contacted: 'Contacted', follow_up: 'Follow up', converted: 'Converted', closed: 'Closed', all: 'All',
}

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
    /** The mobile is on a case HUB already has (any agent, any plan). */
    is_client: boolean
}

export interface LeadCounts { new: number; contacted: number; follow_up: number; due: number; converted: number; closed: number; all: number }
export interface LeadPerson { id: string; name: string }
export interface LeadListMeta { counts: LeadCounts; people: LeadPerson[]; me: string }

export interface LeadAnswer { label: string; value: string }
export interface LeadEnquiry {
    id: string
    source_name: string
    contact: { name?: string; mobile?: string; email?: string }
    answers: LeadAnswer[]
    received_at: string
}
export type LeadEventKind = 'note' | 'status' | 'assigned' | 'details' | 'returned' | 'converted'
export interface LeadEvent { id: number; kind: LeadEventKind; detail: Record<string, unknown>; by_user: string | null; by_name: string | null; created_at: string }
export interface LeadMatch { client_name: string | null; agent: string | null; plan: 'premium' | 'property'; status: string; owner: string; id: string }

export interface LeadDetail {
    lead: LeadRow & { first_enquiry_at: string; lead_source: string | null }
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

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** One history line in plain words. */
export function eventText(e: Pick<LeadEvent, 'kind' | 'detail'>, nameOf: (id: string) => string): string {
    const d = e.detail
    const who = (v: unknown) => (typeof v === 'string' && v ? nameOf(v) : 'nobody')
    switch (e.kind) {
        case 'note': return str(d.text)
        case 'status': {
            const to = STATUS_LABELS[d.to as LeadStatus] ?? str(d.to)
            return d.to === 'follow_up' && d.follow_up_date
                ? `${to}: ${str(d.follow_up_date).split('-').reverse().join('/')}` : `Marked ${to}`
        }
        case 'assigned': return `Assigned to ${who(d.to)}`
        case 'details': return `Changed the ${(Array.isArray(d.fields) ? d.fields : []).join(', ')}`
        case 'returned': return `Enquired again (was ${STATUS_LABELS[d.from as LeadStatus] ?? str(d.from)})`
        case 'converted': return `Converted to a case for ${who(d.to)}`
    }
}
