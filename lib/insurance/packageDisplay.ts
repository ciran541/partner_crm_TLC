// What a package card shows, worked out once for the Rates page and both Step 4
// lists. Pure and browser-safe (no ranking rules here, those stay on the server).

import type { MortgagePackage, RateScheduleEntry } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import { effectiveRate } from '@/lib/insurance/ratePricing'
import { fixedRateYears, restrictedTo } from '@/lib/insurance/rateFilters'
import { productLabel } from '@/lib/insurance/rateLadders'

// ── Rate path ─────────────────────────────────────────────────────────────

/** One stretch of the rate schedule: consecutive years on the same terms. */
export interface RateSegment {
    label: string            // "Yr 1–2", "Yr 3", "Then"
    thereafter: boolean
    rate: number | null      // what the client pays today, % (floating = benchmark + spread)
    basis: string            // "Fixed" or "3M SORA + 1.00%"
    reference: string | null // floating benchmark, "3M SORA"
    spread: string | null    // floating margin alone, "+ 1.00%" (for narrow cells)
    benchmark: number | null // the benchmark's value today, % (rate − spread)
    inLockin: boolean        // starts inside the lock-in
}

function priced(e: RateScheduleEntry, sora: SoraRates | null) {
    const rate = effectiveRate(e, sora).rate
    if (e.type === 'fixed') return { rate, basis: 'Fixed', reference: null, spread: null, benchmark: null }
    const signed = e.spread == null ? null : (e.spreadSign === '-' ? -e.spread : e.spread)
    return {
        rate,
        basis: entryBasis(e),
        reference: e.reference || 'SORA',
        spread: e.spread == null ? null : `${e.spreadSign === '-' ? '−' : '+'} ${e.spread.toFixed(2)}%`,
        benchmark: rate != null && signed != null ? rate - signed : null,
    }
}

const sameTerms = (a: RateScheduleEntry, b: RateScheduleEntry) =>
    a.type === b.type && a.rate === b.rate && a.reference === b.reference
    && a.spread === b.spread && (a.spreadSign ?? '+') === (b.spreadSign ?? '+')

export function entryBasis(e: RateScheduleEntry): string {
    if (e.type === 'fixed') return 'Fixed'
    const ref = e.reference || 'SORA'
    if (e.spread == null) return ref
    return `${ref} ${e.spreadSign === '-' ? '−' : '+'} ${e.spread.toFixed(2)}%`
}

/** The schedule as a short path: identical consecutive years merged, "Then" last. */
export function rateSegments(schedule: RateScheduleEntry[], sora: SoraRates | null, lockinYears = 0): RateSegment[] {
    const out: RateSegment[] = []
    let run: { entry: RateScheduleEntry; from: number; to: number } | null = null
    const flush = () => {
        if (!run) return
        out.push({
            label: run.from === run.to ? `Yr ${run.from}` : `Yr ${run.from}–${run.to}`,
            thereafter: false,
            ...priced(run.entry, sora),
            inLockin: run.from <= lockinYears,
        })
        run = null
    }
    let index = 0
    for (const e of schedule ?? []) {
        if (e.thereafter) {
            flush()
            out.push({ label: 'Then', thereafter: true, ...priced(e, sora), inLockin: false })
            continue
        }
        index++
        const year = typeof e.year === 'number' ? e.year : index
        if (run && sameTerms(run.entry, e) && year === run.to + 1) { run.to = year; continue }
        flush()
        run = { entry: e, from: year, to: year }
    }
    flush()
    return out
}

/** The big number on the card and the few words under it. */
export function headlineRate(schedule: RateScheduleEntry[], sora: SoraRates | null): { big: string; rate: number | null; label: string } {
    const first = schedule?.[0]
    if (!first) return { big: '—', rate: null, label: '' }
    const { rate } = effectiveRate(first, sora)
    if (first.type === 'fixed') {
        const fixed = schedule.filter(e => e.type === 'fixed' && !e.thereafter)
        const uniform = fixed.every(e => e.rate === first.rate)
        // A flat fixed rate needs no words: the column and the rate path say it.
        const label = uniform ? '' : 'Yr 1, then steps up'
        return { big: rate != null ? `${rate.toFixed(2)}%` : '—', rate, label }
    }
    if (rate != null) return { big: `${rate.toFixed(2)}%`, rate, label: 'Yr 1 at today’s rate' }
    // Not priceable here (no SORA yet, or a bank's own benchmark): show the spread.
    return { big: first.spread != null ? `+${first.spread.toFixed(2)}%` : (first.reference || '—'), rate: null, label: first.reference || 'Floating' }
}

// ── Chips ─────────────────────────────────────────────────────────────────

export type ChipTone = 'neutral' | 'good' | 'warn' | 'sky' | 'violet'

/** Lock-in, only where it tells the agent something the column doesn't. */
export function lockInChip(pkg: Pick<MortgagePackage, 'lockin_years' | 'category' | 'rate_schedule'>): { label: string; tone: ChipTone } | null {
    if (!pkg.lockin_years) return { label: 'No lock-in', tone: 'good' }
    if (pkg.category === 'Fixed') {
        const fixed = fixedRateYears(pkg as MortgagePackage)
        if (pkg.lockin_years === fixed) return null           // the "2 Year Fixed" column already says it
        if (pkg.lockin_years > fixed) return { label: `${pkg.lockin_years}Y lock-in`, tone: 'warn' }  // locked after the fixed rate ends
    }
    return { label: `${pkg.lockin_years}Y lock-in`, tone: 'neutral' }
}

/** Who the package is for, only when it isn't everyone. */
export function propertyScope(propertyType: string): string | null {
    if (propertyType === 'HDB / Private') return null
    if (propertyType === 'HDB') return 'HDB only'
    if (propertyType === 'Private') return 'Private only'
    if (/executive/i.test(propertyType)) return 'EC only'
    return propertyType || null
}

/** Short labels for the features agents compare on. Full wording stays in Details. */
export function featureHighlights(pkg: Pick<MortgagePackage, 'features' | 'subsidies'>): { label: string; detail: string }[] {
    const out: { label: string; detail: string }[] = []
    const find = (test: (f: string) => boolean) => pkg.features.find(f => test(f))

    const conv = find(f => /conver/i.test(f) && !/\b(no|not)\b[^.]*conver/i.test(f))
    if (conv) {
        const m = conv.match(/conver\D*?(\d+)\s*months?/i)
        out.push({ label: m ? `Free conversion after ${m[1]}m` : 'Free conversion', detail: conv })
    }
    const waiver = find(f => /waive/i.test(f) && /\b(sale|sold|sell|selling)\b/i.test(f))
    if (waiver) out.push({ label: 'Waiver on sale', detail: waiver })
    const partial = find(f => /partial/i.test(f) && !/\b(no|not)\b[^.]*partial|partial[^.]*not allowed/i.test(f))
    if (partial) out.push({ label: 'Partial repayment', detail: partial })
    if (hasSubsidy(pkg.subsidies)) out.push({ label: 'Subsidy', detail: pkg.subsidies! })
    return out
}

/** A subsidy worth mentioning: banks often fill the field with "No" / "Nil" / "-". */
export const hasSubsidy = (s: string | null | undefined) =>
    !!s && !!s.trim() && !/^\s*(no\b|none\b|nil\b|n\/a|-|—)/i.test(s)

// ── Loan-size ladders on the Rates page ───────────────────────────────────

/** Packages that are one product at different loan sizes: everything but the
 *  minimum loan (and so the rate) is the same, so one card can show them all. */
export function ladderKey(p: MortgagePackage): string {
    const conv = p.features.find(f => /conver/i.test(f))?.match(/conver\D*?(\d+)\s*months?/i)?.[1] ?? (p.features.some(f => /conver/i.test(f)) ? 'any' : 'none')
    return [
        p.bank, p.category, productLabel(p), p.lockin_years, fixedRateYears(p),
        p.property_type, restrictedTo(p) ?? '', conv, p.status,
    ].join('|')
}

/** Group into ladders, steps smallest loan first, keeping the input order of the groups. */
export function groupLadders<T extends { pkg: MortgagePackage }>(items: T[]): T[][] {
    const groups = new Map<string, T[]>()
    for (const it of items) {
        const k = ladderKey(it.pkg)
        const g = groups.get(k)
        if (g) g.push(it)
        else groups.set(k, [it])
    }
    return [...groups.values()].map(g => g.sort((a, b) => Number(a.pkg.min_loan_size) - Number(b.pkg.min_loan_size)))
}
