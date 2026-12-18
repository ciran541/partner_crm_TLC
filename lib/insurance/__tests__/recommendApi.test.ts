import { describe, it, expect } from 'vitest'
import type { MortgagePackage, RateScheduleEntry } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import type { BankPromotion } from '@/lib/types/promotions'
import { recommendPackages } from '@/lib/insurance/rateRecommend'
import { recommendPurchasePackages } from '@/lib/insurance/purchaseRecommend'
import { matchesRateType, matchesFeature, workflowPropType, RATE_TYPE_OPTIONS, FEATURE_OPTIONS } from '@/lib/insurance/rateFilters'
import { parseRecommendRequest } from '@/lib/insurance/recommendApi'
import { forAgent } from '@/lib/insurance/promotions'

// Step 4 moved its ranking to the server (POST /api/insurance/rates/recommend)
// and applies the rate-type / feature pills in the browser AFTER ranking. That
// is only safe if "rank, then filter" gives exactly the list the old in-browser
// code produced with "rank with the pills". These tests pin that.

// Small deterministic PRNG so the fixture is varied but stable.
function rng(seed: number) {
    return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
}

const BANKS = ['DBS', 'OCBC', 'UOB', 'HSBC', 'Maybank', 'Standard Chartered']
const FEATURES = ['Free conversion after 1 year', 'Partial repayment allowed', 'Waiver of penalty upon sale after 2 years', 'Legal subsidy']

function fixture(): MortgagePackage[] {
    const r = rng(42)
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]
    const out: MortgagePackage[] = []
    for (let i = 0; i < 80; i++) {
        const category = pick(['Fixed', 'Fixed', 'Floating (Completed)', 'BUC'] as const)
        const lockin = category === 'Fixed' ? pick([1, 2, 3, 5]) : pick([0, 2, 3])
        // Rates on a coarse grid so equal year-1 rates (tie-break paths) are common.
        const base = 1.3 + Math.floor(r() * 6) * 0.1
        const schedule: RateScheduleEntry[] = []
        for (let y = 1; y <= Math.max(lockin, 1) + 1; y++) {
            schedule.push(category === 'Fixed' && y <= lockin
                ? { year: y, type: 'fixed', rate: base }
                : { year: y, type: 'floating', reference: pick(['3M SORA', '1M SORA', '1M/3M SORA', 'FHR6']), spread: Math.round(r() * 10) / 10 })
        }
        schedule.push({ thereafter: true, type: 'floating', reference: '3M SORA', spread: pick([0.5, 0.8, 1.0]) })
        const bank = pick(BANKS)
        out.push({
            id: `p${i}`,
            bank,
            property_type: pick(['HDB', 'Private', 'HDB / Private']),
            category,
            min_loan_size: pick([100000, 300000, 500000, 1000000]),
            package_name: `${bank} pkg ${i}`,
            lockin_years: lockin,
            rate_schedule: schedule,
            first_year_rate: base,
            features: FEATURES.filter(() => r() < 0.4),
            subsidies: r() < 0.3 ? 'Legal subsidy $2,000' : null,
            remarks: null,
            min_loan_note: null,
            status: 'published',
            last_updated: '2026-11-20',
            priority_min_loan: r() < 0.2 ? 150000 : null,
        })
    }
    return out
}

const SORA: SoraRates = {
    value_date: '2026-11-28', sora: 1.2, sora_index: null,
    comp_sora_1m: 1.25, comp_sora_3m: 1.3, comp_sora_6m: 1.4, published_date: '2026-11-28',
    benchmarks: { FHR6: 0.9 },
}

// Every pill combination the agent can tap: each rate type alone and in pairs,
// each feature alone, and a mixed set.
const rateKeys = RATE_TYPE_OPTIONS.map(o => o.key)
const featureKeys = FEATURE_OPTIONS.map(o => o.key)
const PILLS: { rateTypes: Set<string>; features: Set<string> }[] = [
    { rateTypes: new Set(), features: new Set() },
    ...rateKeys.map(k => ({ rateTypes: new Set([k]), features: new Set<string>() })),
    ...rateKeys.slice(1).map((k, i) => ({ rateTypes: new Set([rateKeys[i], k]), features: new Set<string>() })),
    ...featureKeys.map(k => ({ rateTypes: new Set<string>(), features: new Set([k]) })),
    { rateTypes: new Set(rateKeys.slice(0, 3)), features: new Set(featureKeys.slice(0, 2)) },
]

const ids = (list: { pkg: MortgagePackage }[]) => list.map(r => r.pkg.id)
const pillFilter = (pills: (typeof PILLS)[number]) => (r: { pkg: MortgagePackage }) =>
    matchesRateType(r.pkg, pills.rateTypes) && matchesFeature(r.pkg, pills.features)

describe('Step 4: rank on server, filter pills on client = old behaviour', () => {
    const pkgs = fixture()

    const refiCases = [
        { loan: 450000, tenure: 22, propertyType: 'hdb' as const, includeBuc: false, currentRatePct: 3.1, clawbackAmount: 1500, priorityBanks: [], currentBank: 'DBS' },
        { loan: 1200000, tenure: 28, propertyType: 'private_condo' as const, includeBuc: false, currentRatePct: 2.4, clawbackAmount: 0, priorityBanks: ['UOB'], currentBank: undefined },
        { loan: 280000, tenure: 15, propertyType: 'landed' as const, includeBuc: true, currentRatePct: undefined, clawbackAmount: undefined, priorityBanks: ['OCBC', 'HSBC'], currentBank: 'Maybank' },
    ]

    it.each(refiCases)('refinancing $loan', c => {
        const criteria = {
            outstandingLoan: c.loan, remainingTenureYears: c.tenure, currentRatePct: c.currentRatePct,
            clawbackAmount: c.clawbackAmount, propType: workflowPropType(c.propertyType, c.includeBuc),
            priorityBanks: c.priorityBanks, currentBank: c.currentBank, preference: 'either' as const, includeBuc: c.includeBuc,
        }
        const serverList = recommendPackages(pkgs, SORA, criteria)
        expect(serverList.length).toBeGreaterThan(5)
        for (const pills of PILLS) {
            const old = recommendPackages(pkgs, SORA, { ...criteria, rateTypes: pills.rateTypes, features: pills.features })
            const now = serverList.filter(pillFilter(pills))
            expect(ids(now)).toEqual(ids(old))
            expect(now).toEqual(old)
        }
    })

    const purchaseCases = [
        { loan: 600000, tenure: 25, propertyType: 'hdb' as const, bucOnly: false, priorityBanks: [] },
        { loan: 1500000, tenure: 30, propertyType: 'ec' as const, bucOnly: true, priorityBanks: ['DBS'] },
        { loan: 900000, tenure: 30, propertyType: 'private_condo' as const, bucOnly: false, priorityBanks: ['Standard Chartered'] },
    ]

    it.each(purchaseCases)('purchase $loan', c => {
        const criteria = {
            loan: c.loan, tenureYears: c.tenure, propType: workflowPropType(c.propertyType, c.bucOnly),
            bucOnly: c.bucOnly, preference: 'either' as const, priorityBanks: c.priorityBanks,
        }
        const serverList = recommendPurchasePackages(pkgs, SORA, criteria)
        expect(serverList.length).toBeGreaterThan(3)
        for (const pills of PILLS) {
            const old = recommendPurchasePackages(pkgs, SORA, { ...criteria, rateTypes: pills.rateTypes, features: pills.features })
            const now = serverList.filter(pillFilter(pills))
            expect(now).toEqual(old)
        }
    })

    it('excludes the current bank however its name is written (audit 2.7)', () => {
        const base = { outstandingLoan: 500000, remainingTenureYears: 25, currentRatePct: 3, propType: 'hdb' as const }
        const banksIn = (currentBank: string) => new Set(recommendPackages(pkgs, SORA, { ...base, currentBank }).map(r => r.pkg.bank))
        expect(new Set(recommendPackages(pkgs, SORA, base).map(r => r.pkg.bank)).has('DBS')).toBe(true)
        for (const name of ['DBS', 'DBS Bank', 'dbs bank ltd', 'POSB']) expect(banksIn(name).has('DBS'), name).toBe(false)
        expect(banksIn('SCB').has('Standard Chartered')).toBe(false)
        expect(banksIn('SCB').has('DBS')).toBe(true)
    })

    it('survives the JSON round trip the API adds', () => {
        const list = recommendPackages(pkgs, SORA, { outstandingLoan: 500000, remainingTenureYears: 25, currentRatePct: 3, propType: 'hdb' })
        expect(JSON.parse(JSON.stringify(list))).toEqual(list)
    })
})

describe('parseRecommendRequest', () => {
    it('accepts what RefiPackages / PurchasePackages send', () => {
        expect(parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, propertyType: 'hdb', includeBuc: false, currentRatePct: 3, priorityBanks: ['DBS'], currentBank: 'OCBC', caseType: 'Equity Loan' }))
            .toMatchObject({ kind: 'refi', loan: 500000, caseType: 'Equity Loan', currentBank: 'OCBC' })
        expect(parseRecommendRequest({ kind: 'purchase', loan: 800000, tenureYears: 30, propertyType: 'ec', bucOnly: true }))
            .toMatchObject({ kind: 'purchase', propertyType: 'ec', bucOnly: true })
        // JSON turns undefined props into missing keys and NaN into null — both mean "not given".
        expect(parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, currentRatePct: null }))
            .toMatchObject({ kind: 'refi', currentRatePct: undefined })
    })

    it('rejects malformed input', () => {
        expect(typeof parseRecommendRequest(null)).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'all' })).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'refi', loan: 'lots', tenureYears: 25 })).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, propertyType: 'castle' })).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, propertyType: 'ec' })).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, priorityBanks: 'DBS' })).toBe('string')
        expect(typeof parseRecommendRequest({ kind: 'refi', loan: 500000, tenureYears: 25, caseType: 'Anything' })).toBe('string')
    })
})

describe('forAgent', () => {
    it("removes the bank's original message and admin notes, nothing else", () => {
        const promo = {
            id: 'x', bank: 'SCB', title: 'Rebate', audience: 'client', benefit_type: 'cash_rebate',
            benefit_tiers: [], applies_to: [], window_basis: 'submission', starts_on: null, ends_on: null,
            conditions: ['Min loan $1m'], clawback_years: 3, affects_ltv: false,
            source_text: 'Hi partners, SCB National Day...', notes: 'Confirmed with RM', status: 'published',
            created_at: '', updated_at: '',
        } as unknown as BankPromotion
        const out = forAgent(promo)
        expect(out.source_text).toBeNull()
        expect(out.notes).toBeNull()
        expect({ ...out, source_text: promo.source_text, notes: promo.notes }).toEqual(promo)
    })
})
