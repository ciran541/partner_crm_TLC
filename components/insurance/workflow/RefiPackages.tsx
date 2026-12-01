'use client'

import PackageCard, { CardChip, CardHighlight } from '@/components/insurance/rates/PackageCard'
import { useMemo, useState } from 'react'
import type { MortgagePackage } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import type { RecommendedPackage } from '@/lib/insurance/rateRecommend'
import { priorityMin, shortLoan, groupByRateTypeColumn, matchesRateType, matchesFeature, RATE_TYPE_OPTIONS, FEATURE_OPTIONS } from '@/lib/insurance/rateFilters'
import { isSoraStale, soraAgeDays } from '@/lib/insurance/rateSchedule'
import type { MatchedPromotion } from '@/lib/insurance/promotions'
import { useRecommendations } from '@/lib/insurance/useRecommendations'
import type { CaseType } from '@/lib/types/insurance'
import Spinner from '@/components/shared/Spinner'
import RateCompareModal from '@/components/insurance/rates/RateCompareModal'
import { Sparkles, AlertTriangle, ChevronDown, TrendingDown, SlidersHorizontal, Columns2, Crown } from 'lucide-react'
import { useOrgSettings } from '@/lib/settings/useOrgSettings'

// Granular Fixed-lock-in + Floating pills (BUC is property-driven, never a manual pill).
const REFINE_RATE_TYPES = RATE_TYPE_OPTIONS.filter(o => o.key !== 'BUC')

function RefinePill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
    return (
        <button type="button" onClick={onClick}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all ${
                active ? 'bg-[#052d4a] text-white border-[#052d4a]'
                       : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-700'}`}>
            {children}
        </button>
    )
}

interface Props {
    loan: number
    tenureYears: number
    propertyType?: 'hdb' | 'private_condo' | 'landed'
    includeBuc?: boolean
    currentRatePct?: number
    clawbackAmount?: number
    priorityBanks?: string[]        // banks where the client holds priority status (lowers min-loan tier)
    currentBank?: string            // client's existing bank — excluded (refinancing moves away)
    selectedId?: string
    caseId?: string                 // enables emailing the comparison to the client
    clientEmail?: string
    clientName?: string
    // Shared by Refinancing, Equity Loan and Decoupling — promotions are filtered
    // on it, since a bank may run one for refinancing but not equity.
    caseType?: CaseType
    onSelect: (rec: RecommendedPackage, sora: SoraRates | null, promos: MatchedPromotion[]) => void
}

const fmt = (n: number) => `$${Math.round(n).toLocaleString()}`

export default function RefiPackages({
    loan, tenureYears, propertyType, includeBuc, currentRatePct, clawbackAmount, priorityBanks, currentBank, selectedId, caseId, clientEmail, clientName, caseType = 'Refinancing', onSelect,
}: Props) {
    const settings = useOrgSettings()
        // Each column shows only the top few by default; expand per-column to see the rest.
    const COLUMN_LIMIT = 3
    const [expandedCols, setExpandedCols] = useState<Set<string>>(new Set())
    const toggleCol = (key: string) => setExpandedCols(prev => {
        const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n
    })
    // Compare — pick up to 3 packages to view side-by-side (ephemeral, separate from the proposal pick).
    const MAX_COMPARE = 3
    const [compareIds, setCompareIds] = useState<string[]>([])
    const [compareOpen, setCompareOpen] = useState(false)
    const toggleCompare = (id: string) => setCompareIds(prev =>
        prev.includes(id) ? prev.filter(x => x !== id) : prev.length < MAX_COMPARE ? [...prev, id] : prev)

    // Rates-page refine pills (ephemeral). Granular rate type only applies to a
    // completed property; for a BUC/uncompleted one only BUC packages exist, so the
    // rate-type row is hidden. Start empty — the list stays hidden until the agent
    // picks at least one filter (rate type or feature).
    const showRateTypePills = !includeBuc
    const [rateTypes, setRateTypes] = useState<Set<string>>(new Set())
    const [features, setFeatures] = useState<Set<string>>(() => new Set())
    const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string) => {
        const n = new Set(set); n.has(key) ? n.delete(key) : n.add(key); setter(n)
    }

    // Ranked on the server (POST /api/insurance/rates/recommend): HUB's ranking
    // rules and the full package table stay there. The pills below only narrow
    // the ranked list, so they stay instant.
    const { data, loading, updating, error, refreshFailed } = useRecommendations<RecommendedPackage>({
        kind: 'refi',
        loan,
        tenureYears,
        propertyType,
        includeBuc,
        currentRatePct,
        clawbackAmount,
        priorityBanks,
        currentBank,
        caseType,
    })
    const sora = data?.sora ?? null

    const ranked = useMemo(
        () => (data?.items ?? []).filter(r => matchesRateType(r.pkg, rateTypes) && matchesFeature(r.pkg, features)),
        [data, rateTypes, features],
    )

    // Promotions that apply to THIS case, keyed by bank. The tier is resolved
    // against this loan on the server, so a card shows the client's actual
    // figure ("$1,200") rather than the promotion's whole range — and a bank
    // whose promo excludes this loan size gets nothing.
    const promosByBank = data?.promos ?? {}

    if (loading) return (
        <div className="rounded-xl border border-slate-200 bg-white p-6 flex items-center justify-center">
            <Spinner size="sm" color="#03a9e7" label="Finding the best packages…" />
        </div>
    )
    if (error) return (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Couldn&apos;t load packages: {error}.</div>
    )
    // Don't surface any package until the agent has narrowed with at least one
    // filter. BUC has no rate-type pills to pick, so it shows immediately.
    const needsFilter = showRateTypePills && rateTypes.size === 0 && features.size === 0
    // Group the ranked list into rate-type columns (1Y / 2Y / 3Y / 5Y Fixed,
    // Floating, BUC) — same buckets as the Rates browse tab.
    const columns = groupByRateTypeColumn(ranked)
    const comparePkgs = compareIds
        .map(id => ranked.find(r => r.pkg.id === id)?.pkg)
        .filter((p): p is MortgagePackage => !!p)

    const card = (rec: RecommendedPackage, best: boolean) => {
        const promos = promosByBank[rec.pkg.bank] ?? []
        const isSelected = rec.pkg.id === selectedId
        const inCompare = compareIds.includes(rec.pkg.id)
        const monthly = rec.projection.newMonthly
        const saving = rec.savings?.monthlySaving ?? null
        const showBest = best && !rec.appeal
        const showSaving = saving != null && saving > 0
        return (
            <PackageCard
                key={rec.pkg.id}
                pkg={rec.pkg}
                sora={sora}
                promos={promos}
                headline={rec.projection.perYear[0]?.ratePct ?? null}
                appeal={rec.appeal}
                priorityMinActive={priorityBanks?.includes(rec.pkg.bank) ? priorityMin(rec.pkg) : null}
                selected={isSelected}
                onSelect={() => onSelect(rec, sora, promos)}
                compare={{ checked: inCompare, disabled: !inCompare && compareIds.length >= MAX_COMPARE, onToggle: () => toggleCompare(rec.pkg.id) }}
                highlights={(showBest || showSaving) ? <>
                    {showBest && <CardHighlight icon={Sparkles}>Best match</CardHighlight>}
                    {showSaving && <CardHighlight tone="good" icon={TrendingDown}>Save {fmt(saving!)}/mo</CardHighlight>}
                </> : undefined}
                aside={<>
                    {monthly != null
                        ? <p className="text-[12px] font-semibold text-slate-600 tabular-nums mt-1.5">{fmt(monthly)}<span className="font-normal text-slate-400">/mo</span></p>
                        : <p className="text-[11px] text-slate-400 mt-1.5">not auto-priced</p>}
                </>}
                tags={<>
                    {rec.priority && <CardChip tone="violet" icon={Crown}>Priority</CardChip>}
                    {rec.appeal && <CardChip tone="warn">Appeal · needs {shortLoan(rec.pkg.min_loan_size)}</CardChip>}
                </>}
                detailsExtra={<>
                    {rec.savings?.netSaving2yr != null && <p><span className="font-semibold text-slate-500">2-yr net saving: </span>{fmt(rec.savings.netSaving2yr)}</p>}
                    {rec.projection.notes.length > 0 && <p className="text-[11px] text-amber-600">{rec.projection.notes.join(' · ')}</p>}
                </>}
            />
        )
    }

    return (
        <>
        <div className="rounded-xl border border-[#03a9e7]/30 bg-gradient-to-b from-sky-50/60 to-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#03a9e7]/15"><Sparkles size={15} className="text-[#03a9e7]" /></span>
                <div>
                    <p className="text-sm font-bold text-[#052d4a]">Recommended packages</p>
                    <p className="text-[11px] text-slate-400">
                        Priced for {fmt(loan)} over {tenureYears} yrs · {sora?.value_date
                            ? <>floating from SORA as of <span className="font-medium">{sora.published_date ?? sora.value_date}</span></>
                            : 'live SORA unavailable'}
                    </p>
                </div>
            </div>

            {!sora && (
                <div className="mx-4 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-800 flex items-start gap-1.5">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    No live SORA yet — floating rates can&apos;t be priced. Ask an admin to hit &ldquo;Refresh SORA&rdquo; on the Rates page. Fixed packages still compute.
                </div>
            )}
            {sora && isSoraStale(sora.value_date, settings.soraStaleAfterDays) && (
                <div className="mx-4 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-800 flex items-start gap-1.5">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    Stored SORA is {soraAgeDays(sora.value_date)} days old — the daily refresh may be failing, so floating rates below use a stale benchmark. Ask an admin to hit &ldquo;Refresh SORA&rdquo; on the Rates page.
                </div>
            )}

            {refreshFailed && (
                <div className="mx-4 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-800 flex items-start gap-1.5">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    Couldn&apos;t update the packages for the latest figures. The list below is from before your last change, so check your connection before using it.
                </div>
            )}

            {/* Refine — granular rate type + features (Rates-page parity) */}
            <div className="px-4 pt-3 space-y-2">
                {showRateTypePills && (
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wide">
                            <SlidersHorizontal size={11} /> Rate type
                        </span>
                        {REFINE_RATE_TYPES.map(o => (
                            <RefinePill key={o.key} active={rateTypes.has(o.key)} onClick={() => toggle(rateTypes, setRateTypes, o.key)}>
                                {o.label}
                            </RefinePill>
                        ))}
                    </div>
                )}
                <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wide">Features</span>
                    {FEATURE_OPTIONS.map(o => (
                        <RefinePill key={o.key} active={features.has(o.key)} onClick={() => toggle(features, setFeatures, o.key)}>
                            {o.label}
                        </RefinePill>
                    ))}
                </div>
            </div>

            {needsFilter ? (
                <div className="px-4 py-8 text-center text-sm text-slate-500">
                    Select a <span className="font-medium text-slate-600">rate type</span> or feature above to see recommended packages.
                </div>
            ) : !ranked.length ? (
                <div className="px-4 py-6 text-sm text-slate-500">
                    No packages match these filters. Try removing one.
                </div>
            ) : (
                /* Grouped into rate-type columns, side-by-side like the Rates browse tab. */
                <div className={`overflow-x-auto p-3 transition-opacity ${updating ? 'opacity-60' : ''}`} aria-busy={updating}>
                    <div className="flex gap-3 items-start" style={{ minWidth: `${columns.length * 288 + Math.max(0, columns.length - 1) * 12}px` }}>
                        {columns.map(({ col, items }) => {
                            const colExpanded = expandedCols.has(col.key)
                            const shown = colExpanded ? items : items.slice(0, COLUMN_LIMIT)
                            return (
                                <div key={col.key} className="w-[288px] flex-shrink-0">
                                    <div className="mb-2 px-0.5">
                                        <div className="flex items-center justify-between mb-1.5">
                                            <span className="font-bold text-[12px] text-[#052d4a] tracking-tight">{col.label}</span>
                                            <span className="text-[11px] font-medium text-slate-400 tabular-nums">{items.length}</span>
                                        </div>
                                        <div className="h-[2px] rounded-full" style={{ background: col.accentHex }} />
                                    </div>
                                    <div className="space-y-3">
                                        {shown.map((r, i) => card(r, i === 0))}
                                    </div>
                                    {items.length > COLUMN_LIMIT && (
                                        <button type="button" onClick={() => toggleCol(col.key)}
                                            className="w-full mt-2 flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium text-slate-400 hover:text-[#03a9e7] rounded-md border border-slate-100">
                                            {colExpanded ? 'Show fewer' : `Show all ${items.length}`} <ChevronDown size={12} className={colExpanded ? 'rotate-180' : ''} />
                                        </button>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}

            {compareIds.length > 0 && (
                <div className="px-4 py-2.5 border-t border-slate-100 bg-sky-50/50 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500">{compareIds.length}/{MAX_COMPARE} selected to compare</span>
                    <div className="flex items-center gap-3">
                        <button type="button" onClick={() => setCompareIds([])} className="text-[11px] text-slate-400 hover:text-slate-700 underline">Clear</button>
                        <button type="button" disabled={compareIds.length < 2} onClick={() => setCompareOpen(true)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#03a9e7] text-white hover:bg-[#0290c5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                            <Columns2 size={12} /> Compare
                        </button>
                    </div>
                </div>
            )}
        </div>

        {compareOpen && comparePkgs.length >= 2 && (
            <RateCompareModal
                packages={comparePkgs}
                sora={sora}
                initialLoan={loan}
                initialTenure={tenureYears}
                caseId={caseId}
                clientEmail={clientEmail}
                clientName={clientName}
                onRemove={id => {
                    const next = compareIds.filter(x => x !== id)
                    setCompareIds(next)
                    if (next.length < 2) setCompareOpen(false)
                }}
                onClose={() => setCompareOpen(false)}
            />
        )}
        </>
    )
}
