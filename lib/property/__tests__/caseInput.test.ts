import { describe, it, expect } from 'vitest'
import { createPropertyCaseSchema, updatePropertyCaseSchema, isOwnDocumentPath } from '@/lib/property/caseInput'

// Audit 7.1 / 7.2: Basic & Starter case writes compute commission on the server
// from these inputs, and sign document paths with the service role.

const valid = {
    case_type: 'refinance',
    client_name: 'Tan Wei Ming',
    client_mobile: '91234567',
    client_email: '',
    outstanding_loan_amount: 750000,
    balance_tenure_months: 300,
    subsidy_amount: 2000,
    lock_in_period: 2,
    fixed_years: 2,
    free_conversion: 1,
    case_category: 'residential',
    package_type: 'fixed',
    floating_rate_type: '1MSORA',
    year_rates: ['2.35', '2.45'],
    letter_of_offer_date: '2026-11-30',
    followup_preference: 'self',
    notes: 'Client prefers fixed.',
}

describe('createPropertyCaseSchema', () => {
    it('accepts what the New Case form sends', () => {
        const r = createPropertyCaseSchema.safeParse(valid)
        expect(r.success).toBe(true)
        expect(r.data?.outstanding_loan_amount).toBe(750000)
    })

    it('accepts the minimum (type, name, mobile)', () => {
        expect(createPropertyCaseSchema.safeParse({ case_type: 'equity', client_name: 'A', client_mobile: '9' }).success).toBe(true)
    })

    it.each([
        ['negative loan', { outstanding_loan_amount: -500000 }],
        ['loan as words', { outstanding_loan_amount: 'lots' }],
        ['absurd loan', { outstanding_loan_amount: 5e12 }],
        ['unknown case type', { case_type: 'mortgage' }],
        ['blank name', { client_name: '   ' }],
        ['name not text', { client_name: 12345 }],
        ['impossible date', { letter_of_offer_date: '2026-02-31' }],
        ['garbage date', { letter_of_offer_date: 'next tuesday' }],
        ['fractional lock-in', { lock_in_period: 1.5 }],
        ['huge note', { notes: 'x'.repeat(5001) }],
        ['year_rates not a list', { year_rates: 'all of them' }],
        ['unknown package type', { package_type: 'hybrid' }],
    ])('refuses %s', (_label, patch) => {
        expect(createPropertyCaseSchema.safeParse({ ...valid, ...patch }).success).toBe(false)
    })

    it('turns numeric strings into numbers and blanks into null', () => {
        const r = createPropertyCaseSchema.parse({ ...valid, outstanding_loan_amount: '1,200,000', subsidy_amount: '' })
        expect(r.outstanding_loan_amount).toBe(1_200_000)
        expect(r.subsidy_amount).toBeNull()
    })
})

describe('updatePropertyCaseSchema', () => {
    it('allows a partial edit and clearing a figure', () => {
        expect(updatePropertyCaseSchema.parse({ outstanding_loan_amount: '' })).toEqual({ outstanding_loan_amount: null })
        expect(updatePropertyCaseSchema.parse({ notes: 'x' })).toEqual({ notes: 'x' })
    })
    it('refuses NaN-producing and negative figures', () => {
        expect(updatePropertyCaseSchema.safeParse({ outstanding_loan_amount: 'abc' }).success).toBe(false)
        expect(updatePropertyCaseSchema.safeParse({ interest_rate: -1 }).success).toBe(false)
        expect(updatePropertyCaseSchema.safeParse({ client_name: '' }).success).toBe(false)
    })
})

describe('isOwnDocumentPath', () => {
    const owner = 'aaaaaaaa-0000-0000-0000-000000000001'
    it('accepts files in the owner’s own folders', () => {
        expect(isOwnDocumentPath(`${owner}/precase/1733-ab12cd.pdf`, owner)).toBe(true)
        expect(isOwnDocumentPath(`${owner}/case-id/1733.pdf`, owner)).toBe(true)
    })
    it('refuses another agent’s file and tricks', () => {
        expect(isOwnDocumentPath('bbbbbbbb-0000-0000-0000-000000000002/case/lo.pdf', owner)).toBe(false)
        expect(isOwnDocumentPath(`${owner}/../other/lo.pdf`, owner)).toBe(false)
        expect(isOwnDocumentPath(`/${owner}/lo.pdf`, owner)).toBe(false)
        expect(isOwnDocumentPath(`${owner}`, owner)).toBe(false)
        expect(isOwnDocumentPath(`${owner}x/lo.pdf`, owner)).toBe(false)
        expect(isOwnDocumentPath(42, owner)).toBe(false)
    })
})
