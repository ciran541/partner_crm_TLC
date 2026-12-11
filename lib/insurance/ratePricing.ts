// Package PRICING: a schedule entry + live SORA → an effective rate, and a
// package → per-year instalments. Plain arithmetic on a package the viewer can
// already see, so it is safe in the browser (Rates page, compare modal,
// calculators).
//
// Deliberately split from rateRecommend.ts: that file holds HUB's ranking and
// suitability rules, which run on the server only (POST /api/insurance/rates/recommend).
// Client code must import pricing from HERE, never from rateRecommend, or the
// ranking rules get bundled into the browser again.

import type { MortgagePackage, RateScheduleEntry } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import { monthlyInstallment } from '@/lib/insurance/loanCalc'

// ── Effective rate of a single schedule entry, given live SORA ──
// Returns { rate, note } where rate is null when it can't be computed (e.g. FD Rate).
export function effectiveRate(entry: RateScheduleEntry, sora: SoraRates | null): { rate: number | null; note?: string } {
    if (entry.type === 'fixed') return { rate: entry.rate ?? null }

    if (entry.spread == null) return { rate: null }
    const ref = (entry.reference || '').toLowerCase()
    const sign = entry.spreadSign === '-' ? -1 : 1

    // Bank-set benchmarks (FHR / FDR / FD / board rates) are NOT published by MAS —
    // each bank sets them. Resolve from admin-maintained bank_benchmarks table if available.
    if (/fhr|fdr|\bfd\b|board|fixed deposit/.test(ref)) {
        if (sora?.benchmarks) {
            // The LONGEST benchmark name found in the reference wins, so "FHR12"
            // is never priced as "FHR1" (or "FHR24" as "FHR2") because of key
            // order (audit 2.3).
            const match = Object.keys(sora.benchmarks)
                .filter(k => k && ref.includes(k.toLowerCase()))
                .sort((a, b) => b.length - a.length)[0]
            if (match != null) {
                const base = sora.benchmarks[match]
                return { rate: base + sign * entry.spread, note: `${match} ${base.toFixed(4)}%` }
            }
        }
        return { rate: null, note: `${entry.reference} — rate not set (update in Rates page)` }
    }
    if (!sora) return { rate: null }

    const has1m = ref.includes('1m')
    const has3m = ref.includes('3m')
    const has6m = ref.includes('6m')

    let base: number | null = null
    let note: string | undefined
    if (has1m && has3m) {
        // "1M/3M SORA" → use the lower benchmark (better for the client estimate)
        const opts = [sora.comp_sora_1m, sora.comp_sora_3m].filter((v): v is number => v != null)
        if (opts.length) { base = Math.min(...opts); note = `1M/3M — used lower (${base === sora.comp_sora_1m ? '1M' : '3M'})` }
    } else if (has1m) base = sora.comp_sora_1m
    else if (has3m) base = sora.comp_sora_3m
    else if (has6m) base = sora.comp_sora_6m
    else if (ref.includes('sora')) base = sora.comp_sora_3m   // bare "SORA" → 3M compounded (common peg)
    else return { rate: null, note: `${entry.reference || 'reference'} — not a SORA benchmark, not auto-priced` }

    if (base == null) return { rate: null }
    return { rate: base + sign * entry.spread, note }
}

export interface YearProjection {
    year: number
    ratePct: number | null
    installment: number | null
}

export interface PackageProjection {
    computable: boolean              // false if any lock-in year couldn't be computed
    lockinYears: number
    perYear: YearProjection[]
    avgRateLockinPct: number | null  // mean effective rate over the lock-in (or year 1 if no lock-in)
    newMonthly: number | null        // representative monthly at the lock-in average rate
    notes: string[]
}

/**
 * Project per-year installments by re-amortising at each year's effective rate
 * (how banks recompute the instalment at every rate step).
 */
export function projectPackage(pkg: MortgagePackage, loan: number, tenureYears: number, sora: SoraRates | null): PackageProjection {
    const notes = new Set<string>()
    const years = (pkg.rate_schedule ?? [])
        .filter(e => !e.thereafter && typeof e.year === 'number')
        .sort((a, b) => (a.year! - b.year!))

    const perYear: YearProjection[] = []
    let balance = loan
    let remaining = tenureYears
    let computable = true

    for (const e of years) {
        const { rate, note } = effectiveRate(e, sora)
        if (note) notes.add(note)
        if (rate == null) {
            perYear.push({ year: e.year!, ratePct: null, installment: null })
            // can't amortise further without a rate
            computable = false
            remaining = Math.max(remaining - 1, 0)
            continue
        }
        const inst = monthlyInstallment(balance, rate, remaining)
        perYear.push({ year: e.year!, ratePct: rate, installment: inst })
        balance = balanceAfter(balance, rate, inst, 12)
        remaining = Math.max(remaining - 1, 0)
    }

    const lockinYears = pkg.lockin_years || 0
    const span = lockinYears > 0 ? lockinYears : 1
    const lockinRates = perYear.slice(0, span).map(p => p.ratePct).filter((r): r is number => r != null)
    const avgRateLockinPct = lockinRates.length ? lockinRates.reduce((a, b) => a + b, 0) / lockinRates.length : null
    const lockinComputable = perYear.slice(0, span).every(p => p.ratePct != null) && perYear.length > 0
    const newMonthly = avgRateLockinPct != null ? monthlyInstallment(loan, avgRateLockinPct, tenureYears) : null

    return {
        computable: computable && lockinComputable,
        lockinYears,
        perYear,
        avgRateLockinPct,
        newMonthly,
        notes: [...notes],
    }
}

/** Outstanding balance after `months` of payments at monthly-equivalent of annualRatePct. */
function balanceAfter(principal: number, annualRatePct: number, monthlyPayment: number, months: number): number {
    const r = (annualRatePct / 100) / 12
    if (r === 0) return Math.max(principal - monthlyPayment * months, 0)
    const f = Math.pow(1 + r, months)
    return Math.max(principal * f - monthlyPayment * (f - 1) / r, 0)
}
