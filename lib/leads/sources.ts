import { activeLeadSources, type LeadSourceInfo } from '@/lib/insurance/leadSources'

/** Shown for a lead whose form forgot to say. Saved all the same: a lead is never refused for this. */
export const NO_SOURCE = 'No source given'

const SOCIAL = /(^|[^a-z])(meta|facebook|fb|instagram|ig|tiktok|linkedin|social)([^a-z]|$)/i

/**
 * First guess of the case lead source for a new webhook `source`: the same name as
 * one of the company's, else social ads, else the website. Admins can change it.
 */
export function guessLeadSource(source: string, list: LeadSourceInfo[]): string {
    const shown = activeLeadSources(list)
    const same = shown.find(s => s.label.toLowerCase() === source.toLowerCase())
    if (same) return same.value
    const want = SOCIAL.test(source) ? 'social_media' : 'website_search'
    return shown.some(s => s.value === want) ? want : 'others'
}
