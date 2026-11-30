'use client'

import { useList } from '@/lib/shared/useList'
import { ownCasesStore } from '@/lib/insurance/ownCasesStore'
import { CLOSED_MONTHS_API } from '@/lib/insurance/ownCases'
import LoadFailed from '@/components/shared/LoadFailed'
import { useMemo, useState } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'
import MonthPicker, { compact } from '@/components/insurance/shared/MonthPicker'
import { formatCurrency } from '@/lib/utils/formatCurrency'
import { useOrgSettings } from '@/lib/settings/useOrgSettings'

/**
 * Closed Won tab header — closed revenue AND loans closed, by month.
 *
 *   ‹ [2026 ▾] ›                       [ 2026 total  ]  [ All time   ]
 *                                      [ $6.4k       ]  [ $75k       ]
 *                                      [ $4.3m closed]  [ $50m closed]
 *   ┌ Jan ┐┌ Feb ┐┌ Mar ┐┌ Apr ┐┌ May ┐┌ Jun ┐      ← 6 across on iPad/phone,
 *   │$1.2k││  —  ││$3.4k││ …   ││     ││     │        12 across on a laptop;
 *   │$0.8m││     ││$2.3m││     ││     ││     │        never scrolls sideways
 *   └─────┘└─────┘└─────┘└─────┘└─────┘└─────┘
 *   November 2026   $1,800 closed revenue   $1,200,000 loans closed · 1 case
 *
 * Pick a year (arrows or dropdown) → its whole year is listed; tap a month →
 * that month; "All time" → every closed case. In 2029, Nov 2026 is three taps.
 * Tiles are shaded by revenue within the year on screen.
 *
 * `scope` is 'YYYY-MM' | 'YYYY' | 'all'; the page sends it to the list query
 * (search_cases p_closed_month; 'all' = no filter) and passes that query's totals
 * back in, so the headline and the rows below can't disagree. A case counts in
 * the month it was marked Closed Won, Singapore time. Revenue = each case's loan
 * × the commission rate it closed on (closed_won_by_month's `gross`), so a later
 * change to the company's rate never repaints past months.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

interface MonthTotal { month: string; cases: number; loan_volume: number; gross?: number }

const money = (n: number) => (n > 0 ? formatCurrency(Math.round(n)) : '$0')
function prevMonth(ym: string): string {
    const [y, m] = ym.split('-').map(Number)
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

export default function ClosedWonMonthly({ scope, currentMonth, onScope, loanVolume, cases, loading, failed, agent }: {
    scope: string
    currentMonth: string
    onScope: (scope: string) => void
    loanVolume: number
    cases: number
    loading: boolean
    /** The list query failed: its totals are unknown, not zero. */
    failed?: boolean
    agent?: string
}) {
    const { commissionRate } = useOrgSettings()
    const thisYear = Number(currentMonth.slice(0, 4))
    // scope: 'YYYY-MM' (a month) | 'YYYY' (whole year) | 'all' (every year combined)
    const allTime = scope === 'all'
    const wholeYear = scope.length === 4

    // One small row per month that has a closing; fetched once.
    const months = useList<never, { months: MonthTotal[] }>(ownCasesStore, `${CLOSED_MONTHS_API}${agent ? `?agent=${agent}` : ''}`)
    const totals = useMemo(() => months.meta?.months ?? [], [months.meta])
    const known = !!months.meta
    const listKnown = !loading && !failed

    // `gross` comes from SQL (each case at its own rate); the current company
    // rate is only a fallback while that column isn't migrated yet.
    const revenue = useMemo(() => {
        const map = new Map<string, number>()
        for (const t of totals) map.set(t.month, t.gross ?? t.loan_volume * commissionRate)
        return map
    }, [totals, commissionRate])
    const loans = useMemo(() => new Map(totals.map(t => [t.month, t.loan_volume])), [totals])
    const rev = (key: string) => revenue.get(key) ?? 0
    const yearRev = (y: number) => MONTHS.reduce((s, _, i) => s + rev(`${y}-${String(i + 1).padStart(2, '0')}`), 0)
    // Loan amount closed (what agents quote: "I closed $50m this year").
    const loan = (key: string) => loans.get(key) ?? 0
    const yearLoan = (y: number) => MONTHS.reduce((s, _, i) => s + loan(`${y}-${String(i + 1).padStart(2, '0')}`), 0)

    // Every year from the first closing to now, newest first (the year picker).
    const years = useMemo(() => {
        const first = totals.length ? Math.min(...totals.map(t => Number(t.month.slice(0, 4)))) : thisYear
        return Array.from({ length: thisYear - Math.min(first, thisYear) + 1 }, (_, i) => thisYear - i)
    }, [totals, thisYear])

    // One year on screen at a time. Picking a year lists the whole year; then a
    // month narrows it. Stays one row however many years of history there are.
    // The year on screen; "All time" keeps showing the last year picked.
    const [lastYear, setLastYear] = useState(() => (allTime ? Number(currentMonth.slice(0, 4)) : Number(scope.slice(0, 4))))
    const viewYear = allTime ? lastYear : Number(scope.slice(0, 4))
    const go = (next: string) => {
        if (next !== 'all') setLastYear(Number(next.slice(0, 4)))
        onScope(next)
    }
    const lifetimeRev = totals.reduce((sum, t) => sum + (revenue.get(t.month) ?? 0), 0)
    const lifetimeLoan = totals.reduce((sum, t) => sum + t.loan_volume, 0)

    // Headline comparison: vs previous month, or vs previous year.
    // Revenue for the scope on screen, from the same per-month figures as the tiles.
    const current = known
        ? (allTime ? lifetimeRev : wholeYear ? yearRev(Number(scope)) : rev(scope))
        : loanVolume * commissionRate
    const compareKey = allTime ? '' : wholeYear ? String(Number(scope) - 1) : prevMonth(scope)
    const compareRev = allTime ? 0 : wholeYear ? yearRev(Number(scope) - 1) : rev(compareKey)
    const delta = current - compareRev
    const compareLabel = allTime ? '' : wholeYear
        ? compareKey
        : new Date(Number(compareKey.slice(0, 4)), Number(compareKey.slice(5)) - 1, 1).toLocaleDateString('en-SG', { month: 'long' })
    const scopeLabel = allTime ? 'All time' : wholeYear
        ? `All of ${scope}`
        : new Date(Number(scope.slice(0, 4)), Number(scope.slice(5)) - 1, 1).toLocaleDateString('en-SG', { month: 'long', year: 'numeric' })

    return (
        <div className="card p-4 sm:p-5 space-y-4">
            {(months.status === 'error' || months.outOfDate) && <LoadFailed message="Couldn’t load the monthly figures." onRetry={months.retry} />}
            {/* Shared picker (same as Earnings): year · whole year · all time · month tiles */}
            <MonthPicker
                scope={scope}
                currentMonth={currentMonth}
                years={years}
                onScope={go}
                tile={m => {
                    if (!known) return { weight: 0, main: '…' }
                    const v = rev(m)
                    return { weight: v, main: compact(v), sub: `${compact(loan(m))} closed` }
                }}
                yearSummary={known ? <Totals revenue={yearRev(viewYear)} loans={yearLoan(viewYear)} /> : '…'}
                allTimeSummary={known ? <Totals revenue={lifetimeRev} loans={lifetimeLoan} /> : '…'}
            />

            {/* ── What the list below shows ───────────────────────────────────── */}
            <div className={`flex items-end justify-between gap-4 flex-wrap pt-4 border-t border-slate-100 ${loading ? 'opacity-50' : ''}`}>
                <div>
                    <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{scopeLabel}</p>
                    <div className="flex gap-8 flex-wrap mt-1">
                        <div>
                            <p className="text-3xl font-extrabold text-emerald-600 leading-tight">{listKnown ? money(current) : '–'}</p>
                            <p className="text-xs text-slate-500">Closed revenue</p>
                        </div>
                        <div>
                            <p className="text-3xl font-extrabold text-[#052d4a] leading-tight">{listKnown ? money(loanVolume) : '–'}</p>
                            <p className="text-xs text-slate-500">Loans closed{listKnown && ` · ${cases} case${cases === 1 ? '' : 's'}`}</p>
                        </div>
                    </div>
                </div>
                {known && listKnown && !allTime && (current > 0 || compareRev > 0) && delta !== 0 && (
                    <p className={`text-sm font-semibold flex items-center gap-1 ${delta > 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                        {delta > 0 ? <TrendingUp size={15} /> : <TrendingDown size={15} />}
                        {delta > 0 ? '+' : '−'}{money(Math.abs(delta))} vs {compareLabel}
                    </p>
                )}
            </div>
        </div>
    )
}

/** Figures inside the picker's Year / All-time buttons. */
function Totals({ revenue, loans }: { revenue: number; loans: number }) {
    return (
        <>
            <span className="block text-lg font-extrabold leading-tight text-[#052d4a]">{revenue > 0 ? compact(revenue) : '$0'}</span>
            <span className="block text-[11px] font-semibold text-slate-500">{compact(loans)} closed</span>
        </>
    )
}
