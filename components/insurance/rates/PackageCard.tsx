'use client'

// The one package card: Rates page, Refinancing / Equity / Decoupling Step 4 and
// Purchase Step 4 all render this, so a package reads the same everywhere.
//
// Collapsed, it answers what an agent compares on: bank, today's rate, what the
// rate does after the fixed years, who qualifies, and the key features. Details
// holds the bank's full wording.

import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, CircleCheck, Crown, RefreshCcw, Lock, Wallet, Building2, LockOpen } from 'lucide-react'
import type { MortgagePackage } from '@/lib/types/rates'
import type { SoraRates } from '@/lib/insurance/sora'
import type { MatchedPromotion } from '@/lib/insurance/promotions'
import { packageStyle, shortLoan, stripBankPrefix } from '@/lib/insurance/rateFilters'
import { featureHighlights, hasSubsidy, headlineRate, lockInChip, propertyScope, rateSegments, type ChipTone } from '@/lib/insurance/packageDisplay'
import { PackageBadges, PackageDetailNotes } from '@/components/insurance/rates/PackageNotices'
import PromoBadge from '@/components/insurance/promotions/PromoBadge'
import PromoDetail from '@/components/insurance/promotions/PromoDetail'

// ── Small pieces (exported so callers' own pills match) ───────────────────

const TONES: Record<ChipTone, string> = {
    neutral: 'bg-slate-50 text-slate-600 border-slate-200',
    good:    'bg-emerald-50 text-emerald-700 border-emerald-200',
    warn:    'bg-amber-50 text-amber-700 border-amber-200',
    sky:     'bg-sky-50 text-[#0277a8] border-[#03a9e7]/30',
    violet:  'bg-violet-50 text-violet-700 border-violet-200',
}

export function CardChip({ tone = 'neutral', icon: Icon, title, children }: {
    tone?: ChipTone; icon?: React.ElementType; title?: string; children: ReactNode
}) {
    return (
        <span title={title}
            className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-medium whitespace-nowrap ${TONES[tone]}`}>
            {Icon && <Icon size={11} className="shrink-0 opacity-80" />}
            {children}
        </span>
    )
}

/** A ribbon-style pill above the bank name: "Best match", "Save $120/mo". */
export function CardHighlight({ tone = 'sky', icon: Icon, children }: {
    tone?: 'sky' | 'good' | 'warn' | 'violet'; icon?: React.ElementType; children: ReactNode
}) {
    const cls = tone === 'good' ? 'bg-emerald-600 text-white'
        : tone === 'warn' ? 'bg-amber-500 text-white'
        : tone === 'violet' ? 'bg-violet-600 text-white'
        : 'bg-[#03a9e7] text-white'
    return (
        <span className={`inline-flex items-center gap-1 h-5 px-2 rounded-full text-[10.5px] font-semibold tracking-wide ${cls}`}>
            {Icon && <Icon size={11} className="shrink-0" />}
            {children}
        </span>
    )
}

function RatePath({ pkg, sora }: { pkg: MortgagePackage; sora: SoraRates | null }) {
    const segments = rateSegments(pkg.rate_schedule, sora, pkg.lockin_years)
    if (!segments.length) return null
    // Three or more cells are too narrow for "3M SORA + 0.30%": cells show the
    // spread, and one line underneath names the benchmark and today's value.
    const floating = segments.filter(s => s.reference)
    const refs = new Set(floating.map(s => s.reference))
    const compact = segments.length >= 3 && refs.size === 1 && floating.every(s => s.spread)
    const benchmark = floating.find(s => s.benchmark != null)?.benchmark
    return (
        <>
        <div className="mt-3 flex rounded-lg border border-slate-200/80 bg-slate-50/70 overflow-hidden" aria-label="Rate by year">
            {segments.map((s, i) => (
                <div key={i}
                    title={s.inLockin ? 'Within the lock-in' : undefined}
                    className={`relative flex-1 min-w-0 px-2.5 pt-2 pb-1.5 ${i > 0 ? 'border-l border-slate-200/80' : ''} ${s.thereafter ? 'bg-white' : ''}`}>
                    {/* Lock-in years carry a thin accent along the top. */}
                    {s.inLockin && <span className="absolute inset-x-0 top-0 h-[2px] bg-[#03a9e7]/70" />}
                    <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">{s.label}</p>
                    <p className={`text-[13px] font-semibold tabular-nums leading-tight mt-0.5 ${s.thereafter ? 'text-slate-500' : 'text-[#052d4a]'}`}>
                        {s.rate != null ? `${s.rate.toFixed(2)}%` : '—'}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate" title={s.basis}>{compact && s.spread ? s.spread : s.basis}</p>
                </div>
            ))}
        </div>
        {compact && (
            <p className="mt-1.5 text-[10.5px] text-slate-400">
                {[...refs][0]}{benchmark != null && <> today <span className="font-medium text-slate-500 tabular-nums">{benchmark.toFixed(2)}%</span></>} + spread shown
            </p>
        )}
        </>
    )
}

// ── The card ──────────────────────────────────────────────────────────────

export interface PackageCardProps {
    pkg: MortgagePackage
    sora: SoraRates | null
    promos?: MatchedPromotion[]
    /** Step 4 passes the server's projected year-1 rate; else worked out here. */
    headline?: number | null
    /** Under the rate: monthly instalment, "Selected". */
    aside?: ReactNode
    /** Above the bank name: Best match, savings. */
    highlights?: ReactNode
    /** Extra chips at the front of the chip row: Draft, Appeal, Priority. */
    tags?: ReactNode
    /** The client holds Priority at this bank and that lowers this package's minimum. */
    priorityMinActive?: number | null
    /** Other loan-size steps of the same product (Rates page, no loan typed). */
    steps?: { pkg: MortgagePackage; label: string }[]
    onStep?: (id: string) => void
    /** Step 4: tapping the card picks it for the proposal. */
    onSelect?: () => void
    selected?: boolean
    compare: { checked: boolean; disabled: boolean; onToggle: () => void }
    /** Extra lines inside Details (2-yr saving, projection notes). */
    detailsExtra?: ReactNode
    showRemarks?: boolean
    appeal?: boolean
    /** Admin actions, below everything. */
    footer?: ReactNode
}

export default function PackageCard({
    pkg, sora, promos = [], headline, aside, highlights, tags, priorityMinActive,
    steps, onStep, onSelect, selected, compare, detailsExtra, showRemarks, appeal, footer,
}: PackageCardProps) {
    const [open, setOpen] = useState(false)
    const head = headlineRate(pkg.rate_schedule, sora)
    const big = headline != null ? `${headline.toFixed(2)}%` : head.big
    const name = stripBankPrefix(pkg.package_name, pkg.bank)
    const lockin = lockInChip(pkg)
    const scope = propertyScope(pkg.property_type)
    const style = packageStyle(pkg)
    const feats = featureHighlights(pkg)
    const pm = pkg.priority_min_loan != null && Number(pkg.priority_min_loan) < Number(pkg.min_loan_size) ? Number(pkg.priority_min_loan) : null

    const frame = selected
        ? 'border-[#03a9e7] ring-2 ring-[#03a9e7]/25 bg-sky-50/40'
        : compare.checked ? 'border-[#03a9e7] bg-white'
        : appeal ? 'border-amber-200 bg-white'
        : 'border-slate-200 bg-white hover:border-slate-300'

    const body = (
        <>
            {(selected || highlights) && (
                <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                    {selected && <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full text-[10.5px] font-semibold tracking-wide bg-[#052d4a] text-white"><Check size={11} strokeWidth={3} /> Selected</span>}
                    {highlights}
                </div>
            )}

            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <p className="text-[15px] font-bold text-[#052d4a] leading-tight">{pkg.bank}</p>
                    <p className="text-[12.5px] text-slate-500 leading-snug mt-0.5 line-clamp-2" title={pkg.package_name}>{name}</p>
                </div>
                <div className="text-right shrink-0">
                    <p className="text-[22px] font-bold text-[#03a9e7] tabular-nums leading-none tracking-tight">{big}</p>
                    {head.label && <p className="text-[10.5px] font-medium text-slate-400 mt-1 whitespace-nowrap">{head.label}</p>}
                    {aside}
                </div>
            </div>

            <RatePath pkg={pkg} sora={sora} />

            {/* Loan-size steps of this product: pick one to see its terms. */}
            {steps && steps.length > 1 && !onSelect && (
                <div className="mt-3">
                    <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Rate by loan size</p>
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Loan size">
                        {steps.map(s => {
                            const on = s.pkg.id === pkg.id
                            return (
                                <button key={s.pkg.id} type="button" role="radio" aria-checked={on}
                                    onClick={() => onStep?.(s.pkg.id)}
                                    className={`h-8 px-2.5 rounded-md border text-[11.5px] tabular-nums transition-colors ${on
                                        ? 'bg-[#052d4a] border-[#052d4a] text-white'
                                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400'}`}>
                                    <span className="font-semibold">{shortLoan(Number(s.pkg.min_loan_size))}+</span>
                                    <span className={on ? 'text-white/70' : 'text-slate-400'}> · {s.label}</span>
                                </button>
                            )
                        })}
                    </div>
                </div>
            )}

            {/* Who qualifies */}
            <div className="flex flex-wrap items-center gap-1.5 mt-3">
                {tags}
                <CardChip icon={Wallet}>
                    {priorityMinActive != null && priorityMinActive < Number(pkg.min_loan_size)
                        ? <><span className="line-through text-slate-300">{shortLoan(Number(pkg.min_loan_size))}</span><span className="text-violet-700 font-semibold">Min {shortLoan(priorityMinActive)}</span></>
                        : <>Min {shortLoan(Number(pkg.min_loan_size))}</>}
                </CardChip>
                {pm != null && priorityMinActive == null && (
                    <CardChip tone="violet" icon={Crown} title="Lower minimum for this bank's Priority clients">Priority {shortLoan(pm)}</CardChip>
                )}
                {style === 'flexi' && <CardChip tone="sky" icon={RefreshCcw} title="Free conversion before the lock-in ends">Flexi</CardChip>}
                {style === 'traditional' && <CardChip icon={Lock} title="No free conversion before the lock-in ends">Traditional</CardChip>}
                {lockin && <CardChip tone={lockin.tone} icon={lockin.tone === 'good' ? LockOpen : Lock}
                    title={lockin.tone === 'warn' ? 'Still locked in after the fixed rate ends' : undefined}>{lockin.label}</CardChip>}
                {scope && <CardChip icon={Building2}>{scope}</CardChip>}
                <PackageBadges pkg={pkg} showPriorityMin={false} />
                {promos.map(m => <PromoBadge key={m.promo.id} matched={m} compact />)}
            </div>

            {feats.length > 0 && (
                <ul className="mt-3 grid gap-1">
                    {feats.map(f => (
                        <li key={f.label} title={f.detail} className="flex items-center gap-1.5 text-[12px] text-slate-600">
                            <CircleCheck size={13} className="text-emerald-500 shrink-0" />
                            <span className="truncate">{f.label}</span>
                        </li>
                    ))}
                </ul>
            )}
        </>
    )

    return (
        <article className={`rounded-xl border shadow-sm transition-all hover:shadow-md overflow-hidden ${frame}`}>
            {onSelect ? (
                <button type="button" onClick={onSelect} aria-pressed={!!selected} className="block w-full text-left p-4">
                    {body}
                </button>
            ) : (
                <div className="p-4">{body}</div>
            )}

            {/* Actions: 40px tall for iPad fingers */}
            <div className="grid grid-cols-2 border-t border-slate-100 text-[12px] font-medium">
                <button type="button" onClick={compare.onToggle} disabled={compare.disabled && !compare.checked}
                    title={compare.disabled && !compare.checked ? 'Compare up to 3 packages' : undefined}
                    className={`h-10 flex items-center justify-center gap-2 transition-colors ${compare.checked
                        ? 'text-[#0277a8] bg-sky-50'
                        : compare.disabled ? 'text-slate-300 cursor-not-allowed' : 'text-slate-500 hover:text-[#03a9e7] hover:bg-slate-50'}`}>
                    <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${compare.checked ? 'bg-[#03a9e7] border-[#03a9e7]' : 'border-slate-300 bg-white'}`}>
                        {compare.checked && <Check size={11} className="text-white" strokeWidth={3} />}
                    </span>
                    {compare.checked ? 'Comparing' : 'Compare'}
                </button>
                <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
                    className="h-10 flex items-center justify-center gap-1.5 border-l border-slate-100 text-slate-500 hover:text-[#03a9e7] hover:bg-slate-50 transition-colors">
                    {open ? 'Hide details' : 'Details'}
                    <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
            </div>

            {open && (
                <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3.5 space-y-3 text-[12px] text-slate-600">
                    {promos.map(m => <PromoDetail key={m.promo.id} matched={m} />)}

                    {pkg.features.length > 0 && (
                        <div>
                            <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Features</p>
                            <ul className="space-y-1.5">
                                {pkg.features.map((f, i) => (
                                    <li key={i} className="flex gap-2 leading-snug">
                                        <span className="mt-[5px] w-1.5 h-1.5 rounded-full bg-[#03a9e7]/60 shrink-0" />
                                        <span>{f}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {hasSubsidy(pkg.subsidies) && (
                        <p className="text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                            <span className="font-semibold">Subsidy:</span> {pkg.subsidies}
                        </p>
                    )}
                    {pkg.min_loan_note && (
                        <p><span className="font-semibold text-slate-500">Min loan: </span>{pkg.min_loan_note}</p>
                    )}
                    {detailsExtra}
                    {showRemarks && pkg.remarks && (
                        <p className="text-[11px] text-slate-500 italic border-l-2 border-slate-200 pl-2">{pkg.remarks}</p>
                    )}
                    <PackageDetailNotes pkg={pkg} />
                </div>
            )}

            {footer}
        </article>
    )
}
