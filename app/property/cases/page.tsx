'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowRight, Briefcase, ChevronDown, Plus, Search } from 'lucide-react'
import FilterPills from '@/components/shared/FilterPills'
import UrgencyBanner from '@/components/shared/UrgencyBanner'
import EmptyState from '@/components/shared/EmptyState'
import LoadMore from '@/components/shared/LoadMore'
import Skeleton from '@/components/shared/Skeleton'
import CasesLoadNotice from '@/components/property/CasesLoadNotice'
import { formatDate } from '@/lib/utils/formatDate'
import { useCases, type PropertyCaseWithRelations } from '@/lib/property/useCases'
import { CASE_TYPE_LABELS, STATUS_CONFIG, matchesSearch, money } from '@/lib/property/caseDisplay'
import type { PropertyCaseStatus, PropertyCaseType } from '@/lib/types/property'

const STATUS_PILLS: { value: '' | PropertyCaseStatus; label: string }[] = [
    { value: '', label: 'All' },
    { value: 'draft', label: 'Draft' },
    { value: 'submitted', label: 'Submitted' },
    { value: 'paid', label: 'Paid' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'opportunity_due', label: 'Opportunity Due' },
]
/** Rows drawn at a time; more as the agent scrolls. */
const STEP = 50
const FIELD = 'h-10 text-sm rounded-lg border border-slate-200 bg-white text-slate-700 outline-none focus:border-[#059669] focus:ring-2 focus:ring-[#059669]/20'

const orDash = (n?: number | null) => (n ? money(n) : '—')

function StatusBadge({ status }: { status: PropertyCaseStatus }) {
    const cfg = STATUS_CONFIG[status]
    return <span className="status-badge shrink-0 whitespace-nowrap" style={{ color: cfg.color, background: cfg.bg }}>{cfg.label}</span>
}

/** Who follows up (the agent or TLC), and when. */
function FollowUp({ c }: { c: PropertyCaseWithRelations }) {
    const me = c.followup_preference === 'self'
    return (
        <span className="inline-flex items-center gap-1.5">
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${me ? 'text-[#059669] bg-emerald-50' : 'text-[#0369a1] bg-sky-50'}`}>{me ? 'Me' : 'TLC'}</span>
            {c.follow_up_date && <span className="text-xs text-slate-500 whitespace-nowrap">{formatDate(c.follow_up_date)}</span>}
        </span>
    )
}

function PropertyCasesContent() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const { cases: all, isAdmin, loading, complete, error, outOfDate, refresh } = useCases()
    const [status, setStatus] = useState(searchParams.get('status') ?? '')
    const [type, setType] = useState('')
    const [search, setSearch] = useState('')
    const [shown, setShown] = useState(STEP)

    // Every case is in memory, so filters and search are instant.
    const matching = all.filter(c => (!status || c.status === status) && (!type || c.case_type === type) && matchesSearch(c, search))
    const rows = matching.slice(0, shown)
    const hasFilters = !!(status || type || search.trim())
    const opportunityDue = complete ? all.filter(c => c.status === 'opportunity_due').length : 0

    const change = (fn: () => void) => { fn(); setShown(STEP) }
    const clear = () => change(() => { setStatus(''); setType(''); setSearch('') })
    const open = (id: string) => router.push(`/property/cases/${id}`)

    return (
        <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="ios-page-title flex items-center gap-2"><Briefcase size={22} className="text-[#34d399]" /> Cases</h1>
                        {complete && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{matching.length}</span>}
                    </div>
                    <p className="page-subtitle">Track mortgage opportunities through to commission.</p>
                </div>
                <button type="button" onClick={() => router.push('/property/cases/new')} className="btn-emerald btn-lg shrink-0">
                    <Plus size={16} /> New Case
                </button>
            </div>

            <div className="flex flex-col gap-2.5">
                <FilterPills options={STATUS_PILLS} value={status} onChange={v => change(() => setStatus(v))} accentColor="#059669" scrollable />
                <div className="flex items-center gap-2.5 flex-wrap">
                    <label className="relative flex-1 min-w-55 sm:max-w-90">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                        <input type="search" value={search} maxLength={80} onChange={e => change(() => setSearch(e.target.value))}
                            placeholder="Client name, mobile, email or address" aria-label="Search cases" className={`${FIELD} w-full pl-9 pr-3`} />
                    </label>
                    <span className="relative">
                        <select value={type} onChange={e => change(() => setType(e.target.value))} aria-label="Case type" className={`${FIELD} appearance-none pl-3 pr-8 cursor-pointer`}>
                            <option value="">All types</option>
                            {(Object.entries(CASE_TYPE_LABELS) as [PropertyCaseType, string][]).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                        </select>
                        <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    </span>
                    {hasFilters && <button type="button" onClick={clear} className="min-h-10 px-1 text-xs font-semibold on-navy-muted hover:underline">Clear filters</button>}
                </div>
            </div>

            <CasesLoadNotice error={error} outOfDate={outOfDate} complete={complete} onRetry={refresh} />

            {!hasFilters && opportunityDue > 0 && (
                <div className="-mb-5"><UrgencyBanner count={opportunityDue} onAction={() => change(() => setStatus('opportunity_due'))} actionLabel="Show them" /></div>
            )}

            {loading && <ListSkeleton />}

            {!loading && !error && matching.length === 0 && (complete ? (
                <EmptyState icon={Briefcase} iconColor="#059669"
                    title={hasFilters ? 'No cases match' : 'No cases yet'}
                    description={hasFilters ? 'Try another search, or clear the filters.' : 'Submit your first mortgage opportunity to start tracking commission.'}
                    action={hasFilters ? { label: 'Clear filters', onClick: clear } : { label: 'Submit a Case', onClick: () => router.push('/property/cases/new') }} />
            ) : !outOfDate && <ListSkeleton />)}

            {rows.length > 0 && (
                <div className="flex flex-col gap-2.5">
                    {/* Table: iPad and desktop */}
                    <div className="hidden md:block card overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse max-lg:[&_td]:px-2! max-lg:[&_th]:px-2!">
                                <thead>
                                    <tr className="bg-slate-50 border-b border-slate-100">
                                        {isAdmin && <th className="table-th">Agent</th>}
                                        <th className="table-th">Client</th>
                                        <th className="table-th">Type / Bank</th>
                                        <th className="table-th">Status</th>
                                        <th className="table-th" style={{ textAlign: 'right' }}>Loan</th>
                                        <th className="table-th" style={{ textAlign: 'right' }}>Commission</th>
                                        <th className="table-th">Dates</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(c => (
                                        <tr key={c.id} onClick={() => open(c.id)} className="cursor-pointer hover:bg-slate-50 transition-colors"
                                            style={{ borderLeft: `3px solid ${c.status === 'opportunity_due' ? '#f97316' : 'transparent'}` }}>
                                            {isAdmin && <td className="table-td" style={{ color: '#475569' }}>{c.agent_name ?? '—'}</td>}
                                            <td className="table-td min-w-30 lg:min-w-36">
                                                <p className="font-semibold">{c.client_name}</p>
                                                <p className="text-xs text-slate-500 mt-0.5">{c.client_mobile}</p>
                                            </td>
                                            <td className="table-td">
                                                <p className="text-slate-600">{CASE_TYPE_LABELS[c.case_type]}</p>
                                                {c.banks?.name && <p className="text-xs text-slate-500 mt-0.5">{c.banks.name}</p>}
                                            </td>
                                            <td className="table-td"><StatusBadge status={c.status} /></td>
                                            <td className="table-td" style={{ textAlign: 'right', fontWeight: 600 }}>{orDash(c.outstanding_loan_amount)}</td>
                                            <td className="table-td" style={{ textAlign: 'right', fontWeight: 700, color: '#059669' }}>{orDash(c.agent_commission_amount)}</td>
                                            <td className="table-td whitespace-nowrap">
                                                <p className="text-xs text-slate-600">In: {formatDate(c.created_at)}</p>
                                                {c.followup_preference && <div className="mt-1"><FollowUp c={c} /></div>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Cards: phone */}
                    <ul className="md:hidden flex flex-col gap-2.5">
                        {rows.map(c => (
                            <li key={c.id} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 120px' }}>
                                <button type="button" onClick={() => open(c.id)} className="card w-full p-4 text-left"
                                    style={c.status === 'opportunity_due' ? { borderLeft: '3px solid #f97316' } : undefined}>
                                    <span className="flex items-start justify-between gap-2">
                                        <span className="font-bold text-[15px] text-slate-800 truncate">{c.client_name}</span>
                                        <StatusBadge status={c.status} />
                                    </span>
                                    <span className="block text-[13px] text-slate-500 mt-1">
                                        {[CASE_TYPE_LABELS[c.case_type], c.banks?.name, isAdmin && c.agent_name].filter(Boolean).join(' · ')}
                                    </span>
                                    <span className="mt-2.5 flex items-end justify-between gap-2">
                                        {c.followup_preference ? <FollowUp c={c} /> : <span className="text-xs text-slate-500">{formatDate(c.created_at)}</span>}
                                        <span className="flex items-center gap-2">
                                            <span className={`font-extrabold leading-none ${c.agent_commission_amount ? 'text-base text-[#059669]' : 'text-sm text-slate-600'}`}>
                                                {orDash(c.agent_commission_amount || c.outstanding_loan_amount)}
                                            </span>
                                            <ArrowRight size={14} className="text-slate-300" />
                                        </span>
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>

                    <p className="text-xs on-navy-muted px-1">
                        {complete ? `Showing ${rows.length} of ${matching.length} case${matching.length === 1 ? '' : 's'}` : outOfDate ? 'Not all your cases could be loaded.' : 'Loading the rest of your cases…'}
                    </p>
                    <LoadMore hasMore={rows.length < matching.length} loading={false} onLoad={() => setShown(n => n + STEP)} remaining={matching.length - rows.length} />
                </div>
            )}
        </div>
    )
}

function ListSkeleton() {
    return (
        <div className="card p-4 flex flex-col gap-3" aria-busy="true" aria-label="Loading your cases">
            {[0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={48} radius={10} />)}
        </div>
    )
}

export default function PropertyCasesPage() {
    return <Suspense fallback={<ListSkeleton />}><PropertyCasesContent /></Suspense>
}
