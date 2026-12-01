import { describe, it, expect } from 'vitest'
import type { MortgagePackage } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import { rateSegments, headlineRate, lockInChip, propertyScope, featureHighlights, hasSubsidy, groupLadders } from '@/lib/insurance/packageDisplay'

const sora = { comp_sora_1m: 1.2, comp_sora_3m: 1.39, comp_sora_6m: 1.5 } as unknown as SoraRates

const pkg = (over: Partial<MortgagePackage> = {}): MortgagePackage => ({
    id: 'p1', bank: 'UOB', property_type: 'HDB / Private', category: 'Fixed', min_loan_size: 200_000,
    package_name: 'UOB 2 Years Fixed Rates', lockin_years: 2,
    rate_schedule: [
        { year: 1, type: 'fixed', rate: 1.6 },
        { year: 2, type: 'fixed', rate: 1.6 },
        { thereafter: true, type: 'floating', reference: '3M SORA', spread: 1 },
    ],
    first_year_rate: 1.6, features: [], subsidies: null, remarks: null, min_loan_note: null,
    status: 'published', last_updated: '2026-11-01',
    ...over,
})

describe('rateSegments', () => {
    it('merges identical years and prices the thereafter rate from SORA', () => {
        const s = rateSegments(pkg().rate_schedule, sora, 2)
        expect(s).toHaveLength(2)
        expect(s[0]).toMatchObject({ label: 'Yr 1–2', rate: 1.6, basis: 'Fixed', inLockin: true, thereafter: false })
        expect(s[1]).toMatchObject({ label: 'Then', basis: '3M SORA + 1.00%', reference: '3M SORA', spread: '+ 1.00%', thereafter: true, inLockin: false })
        expect(s[1].rate).toBeCloseTo(2.39)
        expect(s[1].benchmark).toBeCloseTo(1.39)
    })

    it('keeps stepping floating years apart', () => {
        const s = rateSegments([
            { year: 1, type: 'floating', reference: '3M SORA', spread: 0.3 },
            { year: 2, type: 'floating', reference: '3M SORA', spread: 0.3 },
            { year: 3, type: 'floating', reference: '3M SORA', spread: 0.5 },
            { thereafter: true, type: 'floating', reference: '3M SORA', spread: 0.8 },
        ], sora, 2)
        expect(s.map(x => x.label)).toEqual(['Yr 1–2', 'Yr 3', 'Then'])
        expect(s.map(x => x.inLockin)).toEqual([true, false, false])
    })

    it('leaves an unpriceable benchmark without a rate', () => {
        const s = rateSegments([{ year: 1, type: 'floating', reference: 'FHR6', spread: 0.5 }], null)
        expect(s[0]).toMatchObject({ rate: null, basis: 'FHR6 + 0.50%' })
    })
})

describe('headlineRate', () => {
    it('labels uniform and stepped fixed rates', () => {
        expect(headlineRate(pkg().rate_schedule, sora)).toMatchObject({ big: '1.60%', label: '' })
        expect(headlineRate([{ year: 1, type: 'fixed', rate: 1.5 }, { year: 2, type: 'fixed', rate: 1.8 }], sora).label).toBe('Yr 1, then steps up')
    })
    it('prices floating from SORA, else shows the spread', () => {
        const sched = [{ year: 1, type: 'floating' as const, reference: '3M SORA', spread: 0.3 }]
        expect(headlineRate(sched, sora).big).toBe('1.69%')
        expect(headlineRate(sched, null)).toMatchObject({ big: '+0.30%', rate: null })
    })
})

describe('lockInChip', () => {
    it('is hidden when the column already says it', () => {
        expect(lockInChip(pkg())).toBeNull()
    })
    it('warns when the lock-in outlasts the fixed rate', () => {
        expect(lockInChip(pkg({ lockin_years: 3 }))).toEqual({ label: '3Y lock-in', tone: 'warn' })
    })
    it('calls out no lock-in as a plus', () => {
        expect(lockInChip(pkg({ lockin_years: 0, category: 'Floating (Completed)' }))).toEqual({ label: 'No lock-in', tone: 'good' })
    })
    it('shows a floating package’s lock-in plainly', () => {
        expect(lockInChip(pkg({ category: 'Floating (Completed)' }))).toEqual({ label: '2Y lock-in', tone: 'neutral' })
    })
})

describe('propertyScope', () => {
    it('says nothing when the package is for everyone', () => {
        expect(propertyScope('HDB / Private')).toBeNull()
        expect(propertyScope('HDB')).toBe('HDB only')
        expect(propertyScope('Executive Condominium')).toBe('EC only')
    })
})

describe('featureHighlights', () => {
    it('shortens the features agents compare on', () => {
        const f = featureHighlights(pkg({
            features: [
                'One free conversion after 24 months',
                '50% Waiver due to sale, other 50% refunded if new mortgage taken with UOB within 6 months.',
                'Partial repayment allowed with no penalty',
            ],
            subsidies: 'Legal subsidy $2,000',
        })).map(x => x.label)
        expect(f).toEqual(['Free conversion after 24m', 'Waiver on sale', 'Partial repayment', 'Subsidy'])
    })
    it('never turns a "no conversion" line into a feature', () => {
        expect(featureHighlights(pkg({ features: ['No free conversion during lock-in'] }))).toEqual([])
    })
    it('ignores placeholder subsidies', () => {
        for (const s of ['No', 'Nil', 'none', '-', 'N/A']) expect(hasSubsidy(s)).toBe(false)
        expect(hasSubsidy('Nominal legal subsidy')).toBe(true)
    })
})

describe('groupLadders', () => {
    it('puts loan-size steps of one product on one card, smallest loan first', () => {
        const a = pkg({ id: 'a', min_loan_size: 1_500_000, package_name: 'UOB 2 Years Fixed Flex Rates' })
        const b = pkg({ id: 'b', min_loan_size: 2_000_000, package_name: 'UOB 2 Years Fixed Flex Rates' })
        const c = pkg({ id: 'c', min_loan_size: 200_000 })                 // not Flex: another product
        const d = pkg({ id: 'd', min_loan_size: 500_000, property_type: 'HDB' })  // another buyer
        const groups = groupLadders([b, c, a, d].map(p => ({ pkg: p })))
        expect(groups.map(g => g.map(i => i.pkg.id))).toEqual([['a', 'b'], ['c'], ['d']])
    })
})
