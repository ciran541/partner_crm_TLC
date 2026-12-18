/**
 * Tests for the consolidated financial core — the pure functions that compute
 * regulated, client-facing numbers (BSD/ABSD tiers, IWAA, annuity math).
 *
 * These values change by government decree (IRAS/MAS); when a tier changes,
 * update lib/insurance/stampDuty.ts and these expectations together. The
 * wrapper tests (refiCalc / purchaseCalc / decoupleCalc) pin the per-engine
 * rounding and fallback semantics so a future refactor can't silently change
 * a workflow's computed tenure.
 */

import { describe, it, expect } from 'vitest'
import {
    calculateBSD,
    computeBsdBreakdown,
    absdRate,
    absdForBuyers,
    absdAmount,
    roundDutyDown,
    worstResidency,
} from '@/lib/insurance/stampDuty'
import {
    incomeWeightedAge,
    monthlyInstallment,
    effectiveMonthlyIncome,
    tdsrAvailable,
    TDSR_LIMIT,
    CANCELLATION_FEE_RATE,
    MIN_TENURE,
    DEFAULT_REFERENCE_RATE,
    checkBorrowerAges,
    fundsRequiredForInstalment,
    instalmentFromFunds,
} from '@/lib/insurance/loanCalc'
import { iwaa, averageAge } from '@/lib/insurance/refiCalc'
import { weightedAge, calculateABSD as purchaseABSD } from '@/lib/insurance/purchaseCalc'
import { decoupleWeightedAge, calculateABSD as decoupleABSD } from '@/lib/insurance/decoupleCalc'
import { effectiveRate } from '@/lib/insurance/rateRecommend'
import { isSoraStale, soraAgeDays } from '@/lib/insurance/rateSchedule'
import type { SoraRates } from '@/lib/insurance/sora'

// ── BSD ───────────────────────────────────────────────────────────────────────

describe('calculateBSD', () => {
    it.each([
        [100_000, 1_000],        // 1% band
        [180_000, 1_800],        // top of 1% band
        [360_000, 5_400],        // 1800 + 3600
        [1_000_000, 24_600],     // + 640k @ 3%
        [1_500_000, 44_600],     // + 500k @ 4%
        [2_000_000, 69_600],     // + 500k @ 5%
        [3_000_000, 119_600],    // top of 5% band
        [4_000_000, 179_600],    // + 1M @ 6%
    ])('price %d → BSD %d', (price, expected) => {
        expect(calculateBSD(price)).toBeCloseTo(expected, 6)
    })

    it('returns 0 for zero and negative prices', () => {
        expect(calculateBSD(0)).toBe(0)
        expect(calculateBSD(-500_000)).toBe(0)
    })

    it('breakdown tiers sum to the total before rounding down to the dollar', () => {
        const { total, tiers } = computeBsdBreakdown(2_345_678)
        const sum = tiers.reduce((s, t) => s + t.amount, 0)
        expect(sum).toBeCloseTo(86_883.9, 6)
        expect(total).toBe(86_883)
        expect(calculateBSD(2_345_678)).toBe(86_883)
    })

    // IRAS rounds stamp duty DOWN to the whole dollar (audit 2.6).
    it('rounds BSD down to the dollar, never up', () => {
        expect(calculateBSD(1_000_001)).toBe(24_600)    // 24,600.03
        expect(calculateBSD(1_000_019)).toBe(24_600)    // 24,600.57: rounding would give 24,601
        expect(Number.isInteger(calculateBSD(1_234_567))).toBe(true)
    })
})

describe('roundDutyDown / absdAmount', () => {
    it('rounds down, but float noise just under a whole dollar stays whole', () => {
        expect(roundDutyDown(1234.99)).toBe(1234)
        expect(roundDutyDown(29_999.9999999)).toBe(30_000)
        expect(roundDutyDown(0)).toBe(0)
        expect(roundDutyDown(-5)).toBe(0)
    })

    it('ABSD amount is price × rate rounded down', () => {
        expect(absdAmount(1_234_567, 0.2)).toBe(246_913)   // 246,913.4
        expect(absdAmount(1_000_003, 0.05)).toBe(50_000)   // 50,000.15
        expect(absdAmount(1_500_000, 0.6)).toBe(900_000)
        expect(absdAmount(1_000_000, 0)).toBe(0)
        expect(absdAmount(0, 0.6)).toBe(0)
    })
})

// ── ABSD ──────────────────────────────────────────────────────────────────────

describe('absdRate', () => {
    it('foreigner pays 60% regardless of count', () => {
        expect(absdRate('foreigner', 1)).toBe(0.60)
        expect(absdRate('foreigner', 3)).toBe(0.60)
    })
    it('PR ladder: 5% / 30% / 35%', () => {
        expect(absdRate('pr', 1)).toBe(0.05)
        expect(absdRate('pr', 2)).toBe(0.30)
        expect(absdRate('pr', 3)).toBe(0.35)
    })
    it('citizen ladder: 0% / 20% / 30%', () => {
        expect(absdRate('singaporean', 1)).toBe(0)
        expect(absdRate('singaporean', 2)).toBe(0.20)
        expect(absdRate('singaporean', 3)).toBe(0.30)
    })
})

describe('worstResidency', () => {
    it('foreigner > pr > citizen', () => {
        expect(worstResidency(['singaporean', 'foreigner'])).toBe('foreigner')
        expect(worstResidency(['singaporean', 'pr'])).toBe('pr')
        expect(worstResidency(['singaporean', undefined])).toBe('singaporean')
        expect(worstResidency([])).toBe('singaporean')
    })
})

// Joint buyers: highest rate among them; the married-couple remission (at least
// one citizen) lowers it to the citizen rate on the FIRST home only.
describe('absdForBuyers (joint-buyer rules)', () => {
    type R = 'singaporean' | 'pr' | 'foreigner'
    const SC: R = 'singaporean', PR: R = 'pr', F: R = 'foreigner'

    it.each([
        // buyers,  married, home, rate,  remission
        [[SC, F],   true,    1,    0,     true],    // remission: citizen rate
        [[SC, F],   true,    2,    0.60,  false],   // 2nd home: no remission
        [[SC, F],   true,    3,    0.60,  false],
        [[SC, F],   false,   1,    0.60,  false],   // unmarried: highest rate
        [[SC, F],   false,   2,    0.60,  false],
        [[SC, PR],  true,    1,    0,     true],
        [[SC, PR],  true,    2,    0.30,  false],
        [[SC, PR],  true,    3,    0.35,  false],
        [[SC, PR],  false,   1,    0.05,  false],
        [[SC, PR],  false,   2,    0.30,  false],
        [[SC, SC],  true,    1,    0,     false],   // citizens anyway: no remission needed
        [[SC, SC],  true,    2,    0.20,  false],
        [[PR, F],   true,    1,    0.60,  false],   // no citizen: no remission
        [[PR, PR],  true,    1,    0.05,  false],
    ] as [R[], boolean, 1 | 2 | 3, number, boolean][])(
        '%j married=%s home %d → %d (remission %s)',
        (residencies, married, propertyCount, rate, remission) => {
            const r = absdForBuyers({ residencies, married, propertyCount })
            expect(r.rate).toBe(rate)
            expect(r.remission).toBe(remission)
        },
    )

    it('a single buyer pays their own rate; "married" changes nothing', () => {
        expect(absdForBuyers({ residencies: [F], married: true, propertyCount: 1 }).rate).toBe(0.60)
        expect(absdForBuyers({ residencies: [PR], propertyCount: 2 }).rate).toBe(0.30)
    })

    it('a buyer with no residency picked counts as a citizen (as the screens show)', () => {
        const r = absdForBuyers({ residencies: [undefined, F], married: true, propertyCount: 1 })
        expect(r).toEqual({ rate: 0, residency: 'singaporean', remission: true })
        expect(absdForBuyers({ residencies: [undefined, F], married: true, propertyCount: 2 }).rate).toBe(0.60)
    })
})

// The Purchase workflow's figure: before the fix it gave a married citizen +
// foreigner couple 20% on a 2nd home ($300k on $1.5m) instead of 60% ($900k).
describe('purchaseCalc.calculateABSD (Purchase workflow)', () => {
    const base = { price: 1_500_000, outstanding: '0' as const }

    it('married citizen + foreigner: 0% on the 1st home, 60% on the 2nd', () => {
        expect(purchaseABSD({ ...base, residencies: ['singaporean', 'foreigner'], married: true, residentialPropertiesOwned: '1' }))
            .toEqual({ amount: 0, ratePct: 0, residency: 'singaporean', remission: true })
        expect(purchaseABSD({ ...base, residencies: ['singaporean', 'foreigner'], married: true, residentialPropertiesOwned: '2' }))
            .toEqual({ amount: 900_000, ratePct: 60, residency: 'foreigner', remission: false })
    })

    it('married citizen + PR: 30% on the 2nd home, 35% on the 3rd', () => {
        expect(purchaseABSD({ ...base, residencies: ['singaporean', 'pr'], married: true, residentialPropertiesOwned: '2' }).amount).toBe(450_000)
        expect(purchaseABSD({ ...base, residencies: ['singaporean', 'pr'], married: true, residentialPropertiesOwned: '3plus' }).amount).toBe(525_000)
    })

    it('falls back to the number of housing loans when properties owned is not set', () => {
        expect(purchaseABSD({ price: 1_500_000, outstanding: '1', residencies: ['singaporean', 'foreigner'], married: true }).ratePct).toBe(60)
        expect(purchaseABSD({ price: 1_500_000, outstanding: '0', residencies: ['singaporean', 'foreigner'], married: true }).ratePct).toBe(0)
    })
})

describe('decoupleCalc.calculateABSD (buyer takes over as first property)', () => {
    it('matches the shared first-property ladder', () => {
        expect(decoupleABSD(1_000_000, 'pr')).toEqual({ amount: 50_000, ratePct: 5 })
        expect(decoupleABSD(1_000_000, 'foreigner')).toEqual({ amount: 600_000, ratePct: 60 })
        expect(decoupleABSD(1_000_000, 'singaporean')).toEqual({ amount: 0, ratePct: 0 })
        expect(decoupleABSD(1_000_000, undefined)).toEqual({ amount: 0, ratePct: 0 })
    })
})

// ── IWAA (shared engine + per-engine wrapper semantics) ───────────────────────

describe('incomeWeightedAge', () => {
    it('weights ages by income', () => {
        // 40yo @ 8k, 30yo @ 2k → (40·8000 + 30·2000) / 10000 = 38
        expect(incomeWeightedAge([
            { age: 40, monthlyIncome: 8_000 },
            { age: 30, monthlyIncome: 2_000 },
        ])).toBeCloseTo(38, 10)
    })

    it('excludes borrowers without an age (income does NOT drag the average down)', () => {
        // Regression: the TDSR calculator's local copy counted an ageless
        // borrower as age 0, halving the IWAA.
        expect(incomeWeightedAge([
            { age: 40, monthlyIncome: 5_000 },
            { age: undefined, monthlyIncome: 5_000 },
        ])).toBeCloseTo(40, 10)
    })

    it('returns null when nobody has an age', () => {
        expect(incomeWeightedAge([{ monthlyIncome: 5_000 }])).toBeNull()
        expect(incomeWeightedAge([])).toBeNull()
    })

    it('zeroIncomeFallback: null vs simple-average', () => {
        const entries = [
            { age: 40, monthlyIncome: 0 },
            { age: 31, monthlyIncome: 0 },
        ]
        expect(incomeWeightedAge(entries, { zeroIncomeFallback: 'null' })).toBeNull()
        expect(incomeWeightedAge(entries, { zeroIncomeFallback: 'simple-average' })).toBeCloseTo(35.5, 10)
        expect(incomeWeightedAge(entries, { zeroIncomeFallback: 'simple-average', roundUp: true })).toBe(36)
    })

    it('roundUp ceils the weighted result', () => {
        const entries = [
            { age: 40, monthlyIncome: 6_000 },
            { age: 30, monthlyIncome: 4_000 },
        ]
        // raw = 36
        expect(incomeWeightedAge(entries, { roundUp: true })).toBe(36)
        const entries2 = [
            { age: 41, monthlyIncome: 6_000 },
            { age: 30, monthlyIncome: 4_000 },
        ]
        // raw = 36.6 → 37
        expect(incomeWeightedAge(entries2, { roundUp: true })).toBe(37)
    })
})

describe('per-engine IWAA wrappers keep their semantics', () => {
    const twoBorrowers = [
        { age: 40, employment: 'employed' as const, basicSalary: 8_000, annualVariable: 0 },
        { age: 30, employment: 'employed' as const, basicSalary: 2_000, annualVariable: 0 },
    ]

    it('refiCalc.iwaa: raw value, null on zero income', () => {
        expect(iwaa(twoBorrowers)).toBeCloseTo(38, 10)
        expect(iwaa([{ age: 40 }, { age: 31 }])).toBeNull()           // no income → null
        expect(averageAge([40, 31])).toBeCloseTo(35.5, 10)            // caller-level fallback
    })

    it('purchaseCalc.weightedAge: ceiled, simple-average fallback', () => {
        expect(weightedAge([
            { age: 41, employment: 'employed', basicSalary: 6_000 },
            { age: 30, employment: 'employed', basicSalary: 4_000 },
        ])).toBe(37)                                                   // 36.6 → 37
        expect(weightedAge([{ age: 40 }, { age: 31 }])).toBe(36)       // no income → ceil(35.5)
        expect(weightedAge([{ age: 40 }])).toBe(40)                    // single borrower
    })

    it('decoupleCalc.decoupleWeightedAge: same semantics as purchase (snake_case input)', () => {
        expect(decoupleWeightedAge([
            { age: 41, employment: 'employed', basic_salary: 6_000 },
            { age: 30, employment: 'employed', basic_salary: 4_000 },
        ])).toBe(37)
        expect(decoupleWeightedAge([{ age: 40 }, { age: 31 }])).toBe(36)
    })
})

// ── Core loan math ────────────────────────────────────────────────────────────

describe('monthlyInstallment', () => {
    it('standard annuity: $500k @ 2.5% over 25y ≈ $2,243.08/mo', () => {
        expect(monthlyInstallment(500_000, 2.5, 25)).toBeCloseTo(2_243.08, 1)
    })
    it('zero rate degrades to straight-line', () => {
        expect(monthlyInstallment(120_000, 0, 10)).toBeCloseTo(1_000, 6)
    })
})

describe('effectiveMonthlyIncome / tdsrAvailable', () => {
    it('haircuts variable income to 70%', () => {
        expect(effectiveMonthlyIncome({ basicMonthlySalary: 5_000, annualVariableIncome: 12_000 }))
            .toBeCloseTo(5_000 + 700, 6)
    })
    it('self-employed income is all-variable', () => {
        expect(effectiveMonthlyIncome({ basicMonthlySalary: 5_000, annualVariableIncome: 120_000, isSelfEmployed: true }))
            .toBeCloseTo(7_000, 6)
    })
    it('TDSR: 55% of gross minus debts, floored at 0', () => {
        expect(tdsrAvailable(10_000, 2_000)).toBeCloseTo(10_000 * TDSR_LIMIT - 2_000, 6)
        expect(tdsrAvailable(1_000, 5_000)).toBe(0)
    })
})

describe('shared constants exist once', () => {
    it('values', () => {
        expect(CANCELLATION_FEE_RATE).toBe(0.0075)
        expect(MIN_TENURE).toBe(5)
        expect(DEFAULT_REFERENCE_RATE).toBe(2.5)
    })
})

// ── Borrower age vs. year of purchase ─────────────────────────────────────────

describe('checkBorrowerAges', () => {
    const Y = 2026
    it('bought 2018 → min age 28 (21 + 8 − 1 for whole-year rounding)', () => {
        const r = checkBorrowerAges([25], 2018, { currentYear: Y })
        expect(r.minAge).toBe(28)
        expect(r.invalid).toEqual([0])
        expect(r.error).toMatch(/at least 28/)
    })
    it('28 is accepted (Dec-birthday edge case), 27 is not', () => {
        expect(checkBorrowerAges([28], 2018, { currentYear: Y }).error).toBeNull()
        expect(checkBorrowerAges([27], 2018, { currentYear: Y }).error).not.toBeNull()
    })
    it('bought this year or last year → min 21', () => {
        expect(checkBorrowerAges([21], 2026, { currentYear: Y }).minAge).toBe(21)
        expect(checkBorrowerAges([21], 2025, { currentYear: Y }).minAge).toBe(21)
    })
    it('skips blank / 0 borrowers and flags only the bad ones', () => {
        const r = checkBorrowerAges([40, 0, undefined, 22], 2018, { currentYear: Y })
        expect(r.invalid).toEqual([3])
        expect(r.error).toMatch(/Borrower 4 \(age 22\)/)
    })
    it('no year yet → nothing to check', () => {
        expect(checkBorrowerAges([18], undefined, { currentYear: Y }).error).toBeNull()
    })
    it('rejects a future or implausibly old year', () => {
        expect(checkBorrowerAges([40], 2027, { currentYear: Y }).yearError).toMatch(/future/)
        expect(checkBorrowerAges([40], 1900, { currentYear: Y }).yearError).not.toBeNull()
    })
    it('uses custom labels', () => {
        expect(checkBorrowerAges([20], 2018, { currentYear: Y, labels: ['Buyer'] }).error).toMatch(/^Buyer \(age 20\)/)
    })
})

// ── Step 4 effective rate ─────────────────────────────────────────────────────

const sora: SoraRates = {
    value_date: '2026-07-01',
    sora: 1.5,
    sora_index: null,
    comp_sora_1m: 1.6,
    comp_sora_3m: 1.8,
    comp_sora_6m: 2.0,
    published_date: '2026-07-02',
    benchmarks: { FHR6: 0.8 },
}

describe('effectiveRate', () => {
    it('fixed → its own rate', () => {
        expect(effectiveRate({ year: 1, type: 'fixed', rate: 2.35 }, sora).rate).toBe(2.35)
    })
    it('3M SORA + spread', () => {
        expect(effectiveRate({ year: 1, type: 'floating', reference: '3M SORA', spread: 0.5 }, sora).rate)
            .toBeCloseTo(2.3, 10)
    })
    it('1M/3M SORA uses the LOWER benchmark', () => {
        expect(effectiveRate({ year: 1, type: 'floating', reference: '1M/3M SORA', spread: 0.5 }, sora).rate)
            .toBeCloseTo(1.6 + 0.5, 10)
    })
    it('bank benchmark (FHR6) resolves from admin-set values', () => {
        expect(effectiveRate({ year: 1, type: 'floating', reference: 'FHR6', spread: 1.0 }, sora).rate)
            .toBeCloseTo(1.8, 10)
    })
    it('picks the longest matching benchmark, whatever the key order (audit 2.3)', () => {
        // FHR1 listed first used to price an FHR12 package on FHR1.
        const s = { ...sora, benchmarks: { FHR1: 0.5, FHR12: 1.2, FHR2: 0.7, FHR24: 1.4 } }
        expect(effectiveRate({ year: 1, type: 'floating', reference: 'FHR12', spread: 0.3 }, s).rate).toBeCloseTo(1.5, 10)
        expect(effectiveRate({ year: 1, type: 'floating', reference: 'FHR24', spread: 0.3 }, s).rate).toBeCloseTo(1.7, 10)
        expect(effectiveRate({ year: 1, type: 'floating', reference: 'FHR1', spread: 0.3 }, s).rate).toBeCloseTo(0.8, 10)
    })
    it('unknown benchmark → not auto-priced (null), never a guess', () => {
        expect(effectiveRate({ year: 1, type: 'floating', reference: 'FD Rate', spread: 1.0 }, { ...sora, benchmarks: {} }).rate)
            .toBeNull()
        expect(effectiveRate({ year: 1, type: 'floating', reference: '3M SORA', spread: 0.5 }, null).rate)
            .toBeNull()
    })
})

// ── SORA freshness ────────────────────────────────────────────────────────────

describe('SORA staleness', () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

    it('fresh within 5 days, stale after', () => {
        expect(isSoraStale(daysAgo(1))).toBe(false)
        expect(isSoraStale(daysAgo(4))).toBe(false)
        expect(isSoraStale(daysAgo(8))).toBe(true)
    })
    it('absent/garbage dates are not flagged (the "no SORA" banner covers that)', () => {
        expect(isSoraStale(null)).toBe(false)
        expect(isSoraStale('not-a-date')).toBe(false)
        expect(soraAgeDays(undefined)).toBeNull()
    })
})

// ── Pledge / show funds (figures from the TLC spreadsheet) ───────────────────

describe('fundsRequiredForInstalment', () => {
    it('matches the spreadsheet for a $5,160 shortfall', () => {
        const tdsr = fundsRequiredForInstalment(5160, 'tdsr')
        expect(tdsr.pledge).toBeCloseTo(450_327.27, 2)
        expect(tdsr.show).toBeCloseTo(1_501_090.91, 2)
        const msr = fundsRequiredForInstalment(5160, 'msr')
        expect(msr.pledge).toBeCloseTo(825_600, 2)
        expect(msr.show).toBeCloseTo(2_752_000, 2)
    })
    it('returns zero for no shortfall', () => {
        expect(fundsRequiredForInstalment(0, 'tdsr')).toEqual({ pledge: 0, show: 0 })
    })
})

describe('instalmentFromFunds', () => {
    it('matches the spreadsheet for $200,000 of spare cash', () => {
        const tdsr = instalmentFromFunds(200_000, 'tdsr')
        expect(Math.round(tdsr.pledge)).toBe(2292)
        expect(Math.round(tdsr.show)).toBe(688)
        const msr = instalmentFromFunds(200_000, 'msr')
        expect(msr.pledge).toBeCloseTo(1250, 6)
        expect(msr.show).toBeCloseTo(375, 6)
    })
})
