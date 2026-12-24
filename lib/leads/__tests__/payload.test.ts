import { describe, expect, it } from 'vitest'
import { parseLead, parseTime, pretty } from '@/lib/leads/payload'
import { eventText, internationalMobile, leadMobileKey, timeAgo } from '@/lib/leads/leads'

const NOW = Date.parse('2026-12-23T12:00:00+08:00')
const parse = (b: unknown) => parseLead(b, NOW)

describe('reading a form', () => {
    it('finds name, mobile and email and keeps every other answer with its label', () => {
        expect(parse({ your_name: 'Tan Wei Ming', phone_number: '+65 9123 4567', Email: 'Tan@Mail.com', loan_amount: 750000, 'Current bank': 'DBS', is_hdb: true, blank: '' })).toEqual({
            name: 'Tan Wei Ming', mobile: '+6591234567', mobileKey: '91234567', email: 'tan@mail.com', source: null, externalId: null, receivedAt: null,
            answers: [{ label: 'Loan amount', value: '750000' }, { label: 'Current bank', value: 'DBS' }, { label: 'Is hdb', value: 'Yes' }],
        })
    })
    it('joins first and last name', () => {
        expect(parse({ firstName: 'Mary', last_name: 'Lim', mobile: '81234567' })!.name).toBe('Mary Lim')
    })
    it("reads Meta's own shape and its sheet export", () => {
        const api = parse({ created_time: '2026-12-23T03:00:00+0000', field_data: [{ name: 'full_name', values: ['Ahmad'] }, { name: 'phone_number', values: ['+6581112222'] }, { name: 'what_loan?', values: ['Refi', 'Equity'] }] })!
        expect(api).toMatchObject({ name: 'Ahmad', mobileKey: '81112222', receivedAt: '2026-12-23T03:00:00.000Z', answers: [{ label: 'What loan?', value: 'Refi, Equity' }] })
        expect(parse({ full_name: 'A', phone_number: 'p:+6581112222' })!.mobileKey).toBe('81112222')
    })
    it('reads nested answers', () => {
        expect(parse({ name: 'A', mobile: '91234567', answers: { 'Property type': 'Condo' } })!.answers).toEqual([{ label: 'Property type', value: 'Condo' }])
    })
    it('never loses what it cannot use', () => {
        const l = parse({ name: 'A', phone: 'call after 6', email: 'not-an-email', submitted_at: 'yesterday' })!
        expect(l.mobile).toBeNull()
        expect(l.email).toBeNull()
        expect(l.answers.map(a => a.value)).toEqual(['call after 6', 'not-an-email', 'yesterday'])
    })
    it('says which form sent it, and never takes that for an answer', () => {
        expect(parse({ source: '  Refinance   calculator ', name: 'A', form_name: 'F1', utm_source: 'google' })).toMatchObject({
            source: 'Refinance calculator', answers: [{ label: 'Form name', value: 'F1' }, { label: 'Utm source', value: 'google' }],
        })
        expect(parse({ name: 'A', form_name: 'Refi Dec' })).toMatchObject({ source: 'Refi Dec', answers: [] })
        expect(parse({ name: 'A', source: 'x'.repeat(200) })!.source).toHaveLength(80)
        expect(parse({ source: 'Contact form' })).toBeNull()   // a source alone is not a lead
    })
    it('a fixed form id is not taken for a submission id', () => {
        expect(parse({ name: 'A', id: 7, submission_id: 'S1' })).toMatchObject({ externalId: 'S1', answers: [{ label: 'Id', value: '7' }] })
    })
    it('drops form plumbing, and refuses an empty form', () => {
        expect(parse({ action: 'send', _wpnonce: 'x', 'g-recaptcha-response': 'y' })).toBeNull()
        expect(parse('hello')).toBeNull()
        expect(parse([])).toBeNull()
        expect(parse(null)).toBeNull()
    })
})

describe('times', () => {
    it('no zone means Singapore time', () => {
        expect(parseTime('2026-12-23 09:30:00', NOW)).toBe('2026-12-23T01:30:00.000Z')
        expect(parseTime('23/12/2026 09:30', NOW)).toBe('2026-12-23T01:30:00.000Z')
        expect(parseTime(1782000000, NOW)).toBe(new Date(1782000000000).toISOString())
    })
    it('a wrong clock is ignored', () => {
        expect(parseTime('2031-01-01', NOW)).toBeNull()
        expect(parseTime('1970-01-01', NOW)).toBeNull()
    })
})

describe('mobiles', () => {
    it('one Singapore number, however typed', () => {
        for (const m of ['91234567', '+65 9123 4567', '6591234567', '9123-4567', '006591234567']) expect(leadMobileKey(m)).toBe('91234567')
    })
    it('foreign numbers that end alike stay two people', () => {
        expect(leadMobileKey('+60 12 9123 4567')).not.toBe(leadMobileKey('91234567'))
    })
    it('junk is no number', () => { for (const m of ['', '1234', null, 'abc']) expect(leadMobileKey(m)).toBeNull() })
    it('WhatsApp needs the country code', () => { expect(internationalMobile('9123 4567')).toBe('6591234567'); expect(internationalMobile('+60129123456')).toBe('60129123456') })
})

it('labels', () => {
    expect(pretty('loanAmount')).toBe('Loan amount')
    expect(pretty('Loan Amount (SGD)')).toBe('Loan Amount (SGD)')
})
it('time ago', () => {
    const ago = (min: number) => timeAgo(new Date(NOW - min * 60_000).toISOString(), NOW)
    expect([ago(0), ago(5), ago(125), ago(1500), ago(3000)]).toEqual(['just now', '5 min ago', '2 h ago', '1 day ago', '2 days ago'])
})
it('history reads in plain words', () => {
    const n = () => 'Dexter'
    expect(eventText({ kind: 'status', detail: { to: 'follow_up', follow_up_date: '2027-01-05' } }, n)).toBe('Status changed to Follow up later, follow up 05/01/2027')
    expect(eventText({ kind: 'status', detail: { to: 'lost_reprice' } }, n)).toBe('Status changed to Closed Lost - Reprice')
    expect(eventText({ kind: 'follow_up', detail: { from: '2027-01-05', to: null } }, n)).toBe('Follow-up date removed')
    expect(eventText({ kind: 'assigned', detail: { to: null } }, n)).toBe('Assigned to nobody')
    expect(eventText({ kind: 'converted', detail: { to: 'x' } }, n)).toBe('Converted to a case for Dexter')
})
