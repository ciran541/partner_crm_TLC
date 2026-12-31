'use client'

import { useRouter } from 'next/navigation'
import { Activity, ArrowRight, BadgeCheck, Briefcase, Clock, LayoutDashboard, Plus } from 'lucide-react'
import StatsCard from '@/components/shared/StatsCard'
import UrgencyBanner from '@/components/shared/UrgencyBanner'
import Skeleton from '@/components/shared/Skeleton'
import EmptyState from '@/components/shared/EmptyState'
import CommissionHero from '@/components/property/CommissionHero'
import CasesLoadNotice from '@/components/property/CasesLoadNotice'
import { formatDate } from '@/lib/utils/formatDate'
import { daysFromTodaySgt, todaySgt } from '@/lib/shared/dates'
import { useCases } from '@/lib/property/useCases'
import { CASE_TYPE_LABELS, STATUS_CONFIG, caseCounts, earningsOf, money } from '@/lib/property/caseDisplay'

export default function PropertyDashboardPage() {
    const router = useRouter()
    const { cases, loading, complete, error, outOfDate, refresh } = useCases()

    // Totals only once every case is in; until then a dash.
    const counts = complete ? caseCounts(cases, todaySgt(), daysFromTodaySgt(90)) : null
    const show = (n?: number) => n ?? '–'

    return (
        <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h1 className="ios-page-title flex items-center gap-2"><LayoutDashboard size={22} className="text-[#34d399]" /> Dashboard</h1>
                    <p className="page-subtitle">Your cases and earnings at a glance.</p>
                </div>
                <button type="button" onClick={() => router.push('/property/cases/new')} className="btn-emerald btn-lg shrink-0">
                    <Plus size={16} /> New Case
                </button>
            </div>

            <CasesLoadNotice error={error} outOfDate={outOfDate} complete={complete} onRetry={refresh} />

            {loading && (
                <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your dashboard">
                    <Skeleton height={210} radius={14} />
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                        {[0, 1, 2, 3].map(i => <Skeleton key={i} height={140} radius={14} />)}
                    </div>
                    <Skeleton height={300} radius={14} />
                </div>
            )}

            {!loading && !error && (
                <>
                    <CommissionHero
                        earnings={complete ? earningsOf(cases) : null}
                        action={
                            <button type="button" onClick={() => router.push('/property/earnings')}
                                className="min-h-10 inline-flex items-center gap-1.5 text-sm font-bold text-[#059669]">
                                View Earnings <ArrowRight size={14} />
                            </button>
                        }
                    />

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                        <StatsCard title="Active Cases" value={show(counts?.active)} icon={Activity} color="#059669" onClick={() => router.push('/property/cases')} />
                        <StatsCard title="Submitted" value={show(counts?.submitted)} icon={BadgeCheck} color="#3b82f6" onClick={() => router.push('/property/cases?status=submitted')} />
                        <StatsCard title="Lock-ins Expiring" value={show(counts?.expiring)} icon={Clock} color="#f59e0b" subtitle="within 90 days" variant="alert" />
                        <StatsCard title="Total Cases" value={show(counts?.total)} icon={Briefcase} color="#64748b" onClick={() => router.push('/property/cases')} />
                    </div>

                    {!!counts?.opportunityDue && (
                        <div className="-mb-5">
                            <UrgencyBanner count={counts.opportunityDue} actionLabel="View Cases"
                                onAction={() => router.push('/property/cases?status=opportunity_due')} />
                        </div>
                    )}

                    {cases.length === 0 ? (
                        <EmptyState icon={Briefcase} iconColor="#059669" title="No cases yet"
                            description="Submit your first mortgage case to start tracking your commission."
                            action={{ label: 'Submit First Case', onClick: () => router.push('/property/cases/new') }} />
                    ) : (
                        <section className="card p-4 sm:p-5">
                            <div className="flex items-center justify-between gap-3 mb-2">
                                <h2 className="text-base font-bold text-[#052d4a]">Recent cases</h2>
                                <button type="button" onClick={() => router.push('/property/cases')}
                                    className="min-h-10 inline-flex items-center gap-1.5 text-sm font-bold text-[#059669]">
                                    View all <ArrowRight size={14} />
                                </button>
                            </div>
                            <ul className="divide-y divide-slate-100">
                                {cases.slice(0, 5).map(c => {
                                    const badge = STATUS_CONFIG[c.status]
                                    return (
                                        <li key={c.id}>
                                            <button type="button" onClick={() => router.push(`/property/cases/${c.id}`)}
                                                className="pressable w-full min-h-15 py-2.5 px-2 -mx-2 rounded-lg flex items-center gap-3 text-left hover:bg-slate-50" style={{ width: 'calc(100% + 16px)' }}>
                                                <span className="flex-1 min-w-0">
                                                    <span className="block text-sm font-semibold text-slate-800 truncate">{c.client_name}</span>
                                                    <span className="block text-xs text-slate-500 mt-0.5 truncate">{CASE_TYPE_LABELS[c.case_type]} · {formatDate(c.created_at)}</span>
                                                </span>
                                                {c.agent_commission_amount ? (
                                                    <span className="hidden sm:block text-sm font-bold text-[#059669] shrink-0">{money(c.agent_commission_amount)}</span>
                                                ) : null}
                                                <span className="status-badge shrink-0" style={{ color: badge.color, background: badge.bg }}>{badge.label}</span>
                                                <ArrowRight size={14} className="text-slate-300 shrink-0" />
                                            </button>
                                        </li>
                                    )
                                })}
                            </ul>
                        </section>
                    )}
                </>
            )}
        </div>
    )
}
