import { describe, expect, it } from 'vitest'
import { leadPrefill } from '@/lib/leads/prefill'
import { validateIntake } from '@/lib/insurance/caseIntake'
import { leadAlertContent } from '@/lib/leads/alertEmail'
import { keyFrom, newKey } from '@/lib/leads/keys'
import { guessLeadSource } from '@/lib/leads/sources'
import { LEAD_SOURCES } from '@/lib/insurance/leadSources'
import { isZeroShare } from '@/lib/insurance/commission'
import type { LeadEnquiry } from '@/lib/leads/leads'

const lead = { name: 'Tan', mobile: '91234567', email: null, lead_source: 'website_search' }
const enquiry = (answers: Record<string, string>, received_at = '2026-12-23T04:00:00Z'): LeadEnquiry =>
    ({ id: 'e', source_name: 'Refi form', contact: {}, received_at, answers: Object.entries(answers).map(([label, value]) => ({ label, value })) })

describe('lead → case form', () => {
    it('fills what HUB understands and puts everything in the remarks', () => {
        const p = leadPrefill(lead, [enquiry({ 'Loan amount': '$750,000', 'Current bank': 'dbs', 'Interest rate': '3.2%', 'Property type': 'Condo', 'Best time': 'Evening' })], ['DBS'])
        expect(p).toMatchObject({ client_name: 'Tan', loan_amount: '750000', current_bank: 'DBS', current_rate: '3.2', property_type: 'Private Condo', lead_source: 'website_search' })
        expect(p.remarks).toBe('Refi form, 23 Dec 2026\nLoan amount: $750,000\nCurrent bank: dbs\nInterest rate: 3.2%\nProperty type: Condo\nBest time: Evening')
    })
    it('an unreadable answer is left out, the rest still fills', () => {
        const p = leadPrefill(lead, [enquiry({ 'Loan amount': 'not sure', Tenure: '22' })])
        expect(p.loan_amount).toBeUndefined()
        expect(p.remaining_tenure).toBe('22')
        expect(p.remarks).toContain('not sure')
    })
    it('the newest enquiry wins, older ones fill gaps', () => {
        const p = leadPrefill(lead, [enquiry({ 'Loan amount': '900000' }), enquiry({ 'Loan amount': '500000', Tenure: '20' }, '2026-12-01T04:00:00Z')])
        expect(p).toMatchObject({ loan_amount: '900000', remaining_tenure: '20' })
    })
    it('the result is something the case form accepts', () => {
        const p = leadPrefill(lead, [enquiry({ 'Loan amount': '750000' })])
        expect(validateIntake(p, [], { requireLeadSource: true }).ok).toBe(true)
    })
})

it('the webhook key is accepted from the headers only', () => {
    const k = newKey()
    expect(keyFrom(new Headers({ 'X-Hub-Key': k }))).toBe(k)
    expect(keyFrom(new Headers({ Authorization: `Bearer ${k}` }))).toBe(k)
    expect(keyFrom(new Headers({ 'X-Hub-Key': 'nope' }))).toBeNull()
    expect(keyFrom(new Headers())).toBeNull()
})

it('guesses the lead source of a new webhook source', () => {
    const all = [...LEAD_SOURCES]
    const g = (s: string) => guessLeadSource(s, all)
    expect(['Meta: Refi Dec', 'facebook ads', 'IG'].map(g)).toEqual(['social_media', 'social_media', 'social_media'])
    expect(['Refinance calculator', 'Metal roof form', 'No source given'].map(g)).toEqual(['website_search', 'website_search', 'website_search'])
    expect(g(all.find(s => s.value === 'referral')!.label)).toBe('referral')
    expect(guessLeadSource('Refi form', all.map(s => ({ ...s, active: s.value !== 'website_search' })))).toBe('others')
})

describe('new-lead email', () => {
    const a = { leadId: 'L1', name: '<b>Tan</b>\nBcc: x', mobile: '+6591234567', email: null, sourceName: 'Refi form', kind: 'new' as const, assignedName: null }
    it('never lets a form inject HTML or a header', () => {
        const m = leadAlertContent(a, 'https://hub.test')
        expect(m.subject).toBe('New lead: <b>Tan</b> Bcc: x (Refi form)')
        expect(m.html).not.toContain('<b>Tan')
        expect(m.html).toContain('href="tel:+6591234567"')
        expect(m.text).toContain('https://hub.test/premium/leads?id=L1')
    })
    it('says when it is an existing client', () => {
        expect(leadAlertContent({ ...a, name: null, kind: 'client' }, '').subject).toBe('Existing client enquired again: +6591234567 (Refi form)')
    })
})

it('a zero share is not the same as no share yet', () => {
    expect([isZeroShare({ agent_share: 0 }), isZeroShare({ agent_share: '0' }), isZeroShare({ agent_share: null }), isZeroShare({}), isZeroShare({ agent_share: 0.9 })]).toEqual([true, true, false, false, false])
})
