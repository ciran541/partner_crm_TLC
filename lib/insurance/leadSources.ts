/**
 * Lead sources — where a case came from (agreed 2026-11-21).
 *
 * The list is a company setting (settings.leadSources, Admin → Settings): admins
 * rename, describe, reorder, hide and add sources. LEAD_SOURCES below is the
 * built-in list = the default. Every function takes the company's list as its
 * last argument and falls back to the built-in one.
 *
 * Rules: a source's `value` (code) never changes once created — cases store it.
 * Built-in codes can't be removed; HIDDEN sources stay valid on existing cases
 * and in analytics but aren't offered for new ones. existing_client (revisits)
 * and others (unrecognised uploads) can't be hidden. The DB accepts any code in
 * the company's list (trigger cases_lead_source_valid, 20261221000000).
 *
 * Pure: no React, no network.
 */

export type LeadSource =
    | 'existing_client' | 'referral' | 'professional_referral' | 'social_media'
    | 'website_search' | 'networking_events' | 'others'

export interface LeadSourceInfo {
    /** Stored code. Built-ins are LeadSource; added ones are 'custom_…'. */
    value: string
    label: string
    /** What it covers — shown as help text in the picker. */
    includes: string
    /** false = hidden: not offered for new cases, still shown where used. */
    active?: boolean
}

/** Can't be hidden: revisits default to existing_client; unrecognised uploads become others. */
export const REQUIRED_SOURCES: readonly string[] = ['existing_client', 'others']

export const LEAD_SOURCES: (LeadSourceInfo & { value: LeadSource })[] = [
    { value: 'existing_client', label: 'Existing Client', includes: 'Existing insurance or mortgage clients' },
    { value: 'referral', label: 'Client Referral', includes: 'Client referrals, friends, family' },
    { value: 'professional_referral', label: 'Professional Referral', includes: 'Property agents, insurance agents, bankers' },
    { value: 'social_media', label: 'Social Media', includes: 'Facebook, Instagram, TikTok' },
    { value: 'website_search', label: 'Website / Search', includes: 'Website, Google, Bing' },
    { value: 'networking_events', label: 'Networking / Events', includes: 'Roadshows, seminars, networking' },
    { value: 'others', label: 'Others', includes: 'Any other source' },
]

/** Older cases and uploads without a source. Shown, never hidden, in analytics. */
export const NOT_SET = 'not_set'
export const NOT_SET_LABEL = 'Not set'

type Sources = readonly LeadSourceInfo[]

const isActive = (s: LeadSourceInfo) => s.active !== false

export function leadSourceLabel(v: string | null | undefined, sources: Sources = LEAD_SOURCES): string {
    return sources.find(s => s.value === v)?.label ?? NOT_SET_LABEL
}

/** A code the company knows (shown or hidden): valid on an existing case. */
export function isLeadSource(v: unknown, sources: Sources = LEAD_SOURCES): v is string {
    return typeof v === 'string' && sources.some(s => s.value === v)
}

/** Sources offered for new cases. */
export function activeLeadSources(sources: Sources = LEAD_SOURCES): LeadSourceInfo[] {
    return sources.filter(isActive)
}

/** Picker options for a case: the shown sources, plus its current one if hidden. */
export function pickableLeadSources(current: string | null | undefined, sources: Sources = LEAD_SOURCES): LeadSourceInfo[] {
    return sources.filter(s => isActive(s) || s.value === current)
}

/**
 * Match what an agent typed in a spreadsheet: the label, the code, or a word
 * it obviously covers ("Facebook" → Social Media, "property agent" →
 * Professional Referral). Blank → undefined; unrecognisable → null.
 */
export function matchLeadSource(raw: unknown, sources: Sources = LEAD_SOURCES): string | undefined | null {
    const t = String(raw ?? '').trim().toLowerCase()
    if (!t) return undefined
    const flat = t.replace(/[^a-z]/g, '')
    const shown = activeLeadSources(sources)
    for (const s of shown) {
        if (flat === s.value.replace(/[^a-z]/g, '') || flat === s.label.toLowerCase().replace(/[^a-z]/g, '')) return s.value
    }
    const kw = keywordSource(t)
    // A keyword only counts while that source is shown; a hidden one falls through to null.
    return kw && shown.some(s => s.value === kw) ? kw : null
}

function keywordSource(t: string): LeadSource | null {
    // Match at the START of a word, so short tokens can't hide inside longer
    // words ("ig" in "campaign", "web" in "cobweb"); prefixes still work
    // ("referr" → "referral", "network" → "networking").
    // (The keywords below are plain words — nothing to escape.)
    const has = (...words: string[]) => words.some(w => new RegExp(`(^|[^a-z])${w}`).test(t))
    if (has('existing', 'past client', 'old client', 'current client', 'repeat')) return 'existing_client'
    if (has('agent', 'banker', 'professional', 'broker')) return 'professional_referral'
    if (has('referr', 'friend', 'family', 'word of mouth')) return 'referral'
    if (has('facebook', 'instagram', 'tiktok', 'social', 'fb', 'ig', 'linkedin')) return 'social_media'
    if (has('website', 'google', 'bing', 'search', 'web', 'seo')) return 'website_search'
    if (has('event', 'roadshow', 'seminar', 'network')) return 'networking_events'
    if (has('other')) return 'others'
    return null
}
