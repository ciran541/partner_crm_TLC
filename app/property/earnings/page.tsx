'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { DollarSign } from 'lucide-react'
import Skeleton from '@/components/shared/Skeleton'
import EmptyState from '@/components/shared/EmptyState'
import FilterPills from '@/components/shared/FilterPills'
import LoadMore from '@/components/shared/LoadMore'
import CommissionHero from '@/components/property/CommissionHero'
import CasesLoadNotice from '@/components/property/CasesLoadNotice'
import { formatDate } from '@/lib/utils/formatDate'
import { useCases } from '@/lib/property/useCases'
import { CASE_TYPE_LABELS, COMMISSION_STATUS_CONFIG, earningsOf, money } from '@/lib/property/caseDisplay'
import type { PropertyCommissionStatus } from '@/lib/types/property'

type Tab = 'all' | PropertyCommissionStatus
const TABS: { value: Tab; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'pending', label: 'Pending' },
    { value: 'confirmed', label: 'Confirmed' },
    { value: 'paid', label: 'Paid' },
]
/** Rows drawn at a time; more as the agent scrolls. */
const STEP = 50

const orDash = (n?: number | null) => (n ? money(n) : '—')

export default function PropertyEarningsPage() {
    const router = useRouter()
    const { cases, loading, complete, error, outOfDate, refresh } = useCases()
    const [tab, setTab] = useState<Tab>('all')
    const [shown, setShown] = useState(STEP)

    const earning = cases.filter(c => c.agent_commission_amount != null)
    const inTab = (t: Tab) => (t === 'all' ? earning : earning.filter(c => c.commission_status === t))
    const filtered = inTab(tab)
    const rows = filtered.slice(0, shown)

    return (
        <div className="flex flex-col gap-5">
            <div>
                <h1 className="ios-page-title flex items-center gap-2"><DollarSign size={22} className="text-[#34d399]" /> Earnings</h1>
                <p className="page-subtitle">Your commission across all submitted cases.</p>
            </div>

            <CasesLoadNotice error={error} outOfDate={outOfDate} complete={complete} onRetry={refresh} />

            {loading && (
                <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your earnings">
                    <Skeleton height={210} radius={14} />
                    <Skeleton height={320} radius={14} />
                </div>
            )}

            {!loading && !error && (
                <>
                    <CommissionHero earnings={complete ? earningsOf(earning) : null}
                        note={complete ? `${earning.length} case${earning.length === 1 ? '' : 's'} with commission` : undefined} />

                    {earning.length === 0 && complete ? (
                        <EmptyState icon={DollarSign} iconColor="#059669" title="No commission yet"
                            description="Submit a case with a loan amount to see its commission here."
                            action={{ label: 'Submit a Case', onClick: () => router.push('/property/cases/new') }} />
                    ) : (
                        <>
                            <FilterPills scrollable value={tab} accentColor="#059669"
                                onChange={v => { setTab(v as Tab); setShown(STEP) }}
                                options={TABS.map(t => ({ ...t, count: complete ? inTab(t.value).length : undefined }))} />

                            {filtered.length === 0 ? (
                                <div className="card p-8 text-center text-sm text-slate-500">
                                    {complete ? `No ${tab === 'all' ? '' : `${tab} `}commission.` : 'Still loading…'}
                                </div>
                            ) : (
                                <div className="flex flex-col gap-2.5">
                                    {/* Table: iPad and desktop */}
                                    <div className="hidden md:block card overflow-hidden">
                                        <div className="overflow-x-auto">
                                            <table className="w-full border-collapse">
                                                <thead>
                                                    <tr className="bg-slate-50 border-b border-slate-100">
                                                        <th className="table-th">Client</th>
                                                        <th className="table-th">Type</th>
                                                        <th className="table-th" style={{ textAlign: 'right' }}>Loan Amount</th>
                                                        <th className="table-th" style={{ textAlign: 'right' }}>Gross</th>
                                                        <th className="table-th" style={{ textAlign: 'right' }}>Your Share</th>
                                                        <th className="table-th">Status</th>
                                                        <th className="table-th">Submitted</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {rows.map(c => {
                                                        const cfg = COMMISSION_STATUS_CONFIG[c.commission_status]
                                                        return (
                                                            <tr key={c.id} onClick={() => router.push(`/property/cases/${c.id}`)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                                                                <td className="table-td font-semibold">{c.client_name}</td>
                                                                <td className="table-td" style={{ color: '#475569' }}>{CASE_TYPE_LABELS[c.case_type]}</td>
                                                                <td className="table-td" style={{ textAlign: 'right', color: '#475569' }}>{orDash(c.outstanding_loan_amount)}</td>
                                                                <td className="table-td" style={{ textAlign: 'right', color: '#475569' }}>{orDash(c.gross_commission_amount)}</td>
                                                                <td className="table-td" style={{ textAlign: 'right', fontWeight: 700, color: '#059669' }}>{money(c.agent_commission_amount!)}</td>
                                                                <td className="table-td"><span className="status-badge" style={{ color: cfg.color, background: cfg.bg }}>{cfg.label}</span></td>
                                                                <td className="table-td whitespace-nowrap" style={{ fontSize: 12, color: '#64748b' }}>{formatDate(c.created_at)}</td>
                                                            </tr>
                                                        )
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>

                                    {/* Cards: phone */}
                                    <ul className="md:hidden flex flex-col gap-2.5">
                                        {rows.map(c => {
                                            const cfg = COMMISSION_STATUS_CONFIG[c.commission_status]
                                            return (
                                                <li key={c.id}>
                                                    <button type="button" onClick={() => router.push(`/property/cases/${c.id}`)} className="card w-full p-4 text-left">
                                                        <span className="flex items-start justify-between gap-2">
                                                            <span className="font-bold text-[15px] text-slate-800 truncate">{c.client_name}</span>
                                                            <span className="status-badge shrink-0" style={{ color: cfg.color, background: cfg.bg }}>{cfg.label}</span>
                                                        </span>
                                                        <span className="mt-2 flex items-end justify-between gap-2">
                                                            <span className="text-xs text-slate-500">{CASE_TYPE_LABELS[c.case_type]} · {formatDate(c.created_at)}</span>
                                                            <span className="text-lg font-extrabold text-[#059669] leading-none">{money(c.agent_commission_amount!)}</span>
                                                        </span>
                                                    </button>
                                                </li>
                                            )
                                        })}
                                    </ul>

                                    <div className="card px-4 py-3 flex items-center justify-between gap-3">
                                        <p className="text-xs text-slate-500">
                                            {complete ? `Showing ${rows.length} of ${filtered.length} case${filtered.length === 1 ? '' : 's'}` : 'Loading the rest…'}
                                        </p>
                                        <p className="text-sm font-extrabold text-[#059669]">{complete ? money(earningsOf(filtered).total) : '–'} total</p>
                                    </div>
                                    <LoadMore hasMore={rows.length < filtered.length} loading={false} onLoad={() => setShown(n => n + STEP)} remaining={filtered.length - rows.length} />
                                </div>
                            )}
                        </>
                    )}
                </>
            )}
        </div>
    )
}
