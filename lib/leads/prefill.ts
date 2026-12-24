/**
 * Lead → starting values for its case, so nothing the client already told us is
 * typed again. Uses the mass upload's own column matcher and validation: an
 * answer HUB can't read as a proper value is left out of the form (it still goes
 * into the remarks), never guessed.
 *
 * Pure, tested in __tests__/prefill.test.ts.
 */

import { applyMapping, guessMapping, type MatchField } from '@/lib/insurance/columnMatch'
import { validateIntake, type CaseIntake, type RawIntake } from '@/lib/insurance/caseIntake'
import type { LeadAnswer, LeadEnquiry } from '@/lib/leads/leads'

/** Set by HUB or already known from the lead itself, never from an answer. */
const NOT_FROM_ANSWERS: MatchField[] = [
    'client_name', 'first_name', 'last_name', 'client_mobile', 'client_email',
    'stage', 'follow_up_date', 'lead_source', 'lead_source_other', 'remarks', 'extra_remarks',
]
const REMARKS_MAX = 2000

/** What the client asked for, when no answer names a case type: the "purpose", else the form they used. */
function caseTypeHint(e: LeadEnquiry): string | null {
    const purpose = e.answers.find(a => /^purpose/i.test(a.label))?.value ?? ''
    for (const t of [purpose, e.source_name]) {
        if (/decoupl/i.test(t)) return 'Decoupling'
        if (/equity|cash.?out/i.test(t)) return 'Equity Loan'
        if (/refinanc|\brefi\b|repric/i.test(t)) return 'Refinancing'
        if (/purchase|\bbuc\b|\bbto\b|eligib|new (loan|home)/i.test(t)) return 'Purchase'
    }
    return null
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric' })

/** Every enquiry in words, newest first, for the case's remarks. */
export function enquiryRemarks(enquiries: LeadEnquiry[]): string {
    const all = enquiries.map(e => [`${e.source_name}, ${day(e.received_at)}`, ...e.answers.map(a => `${a.label}: ${a.value}`)].join('\n')).join('\n\n')
    return all.length > REMARKS_MAX ? `${all.slice(0, REMARKS_MAX - 1)}…` : all
}

export function leadPrefill(
    lead: { name: string | null; mobile: string | null; email: string | null; lead_source: string | null },
    enquiries: LeadEnquiry[],
    banks: readonly string[] = [],
): Record<string, string> {
    // Newest enquiry first: its figures win, older ones only fill the gaps.
    const raw: RawIntake = {}
    for (const e of enquiries) {
        const labels = e.answers.map(a => a.label)
        const values = e.answers.map(a => a.value)
        const mapping = guessMapping(labels, [values], banks).map(g => (g.field && !NOT_FROM_ANSWERS.includes(g.field) ? g.field : null))
        for (const [k, v] of Object.entries(applyMapping(values, mapping, labels))) {
            if (raw[k as keyof RawIntake] === undefined && v !== '' && v != null) raw[k as keyof RawIntake] = v
        }
    }

    // Drop whatever doesn't validate, then read back the clean values.
    const stand = { client_name: 'x', client_mobile: '91234567' }
    const first = validateIntake({ ...raw, ...stand }, banks)
    if (!first.ok) for (const k of Object.keys(first.fieldErrors)) delete raw[k as keyof RawIntake]
    raw.case_type ??= enquiries.map(caseTypeHint).find(Boolean) ?? undefined
    const clean = validateIntake({ ...raw, ...stand }, banks)
    const out: Record<string, string> = {}
    if (clean.ok) {
        for (const k of Object.keys(raw) as (keyof CaseIntake)[]) {
            const v = clean.value[k]
            if (v !== undefined) out[k] = String(v)
        }
    }
    out.client_name = lead.name ?? ''
    out.client_mobile = lead.mobile ?? ''
    out.client_email = lead.email ?? ''
    out.lead_source = lead.lead_source ?? ''
    out.remarks = enquiryRemarks(enquiries)
    return out
}

/** One line for the list: what they want, how much, with which bank. Only what HUB read for certain. */
export function leadWants(source: string, answers: LeadAnswer[]): string | null {
    const p = leadPrefill({ name: null, mobile: null, email: null, lead_source: null }, [{ id: '', source_name: source, contact: {}, answers, received_at: '2020-01-01T00:00:00Z' }])
    const money = Number(p.loan_amount || p.property_value)
    return [
        p.case_type === 'Decouple' ? 'Decoupling' : p.case_type,
        p.property_type,
        money ? `$${money.toLocaleString('en-SG')}${p.loan_amount ? '' : ' property'}` : null,
        p.current_bank,
    ].filter(Boolean).join(' · ') || null
}
