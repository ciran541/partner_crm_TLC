'use client'

import { Suspense, useCallback, useEffect, useState, type ElementType, type ReactNode } from 'react'
import Link from 'next/link'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import {
    Activity, Building2, Calendar, DollarSign, FileText, FolderOpen, Home, Mail, Package, Pencil, Percent, Phone,
    Plus, RefreshCw, SearchX, StickyNote, Tag, TrendingUp, User, UserCheck,
} from 'lucide-react'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import Skeleton from '@/components/shared/Skeleton'
import { BackLink, CommissionPanel, SectionCard } from '@/components/property/formFields'
import { formatDate } from '@/lib/utils/formatDate'
import { CASE_TYPE_LABELS, COMMISSION_STATUS_CONFIG, STATUS_CONFIG, money } from '@/lib/property/caseDisplay'
import type { PropertyCase, PropertyCaseActivityLog, PropertyCaseDocument } from '@/lib/types/property'

interface CaseDetail extends Omit<PropertyCase, 'banks'> {
    banks?: { id: string; name: string } | null
    documents: PropertyCaseDocument[]
    activity_logs: PropertyCaseActivityLog[]
    has_calendar_sync: boolean
}

/** 'missing' = there is nothing to show; 'failed' = it may well be there, ask again. */
type Problem = { kind: 'missing' | 'failed'; message: string }

const formatAction = (action: string) => action.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
const years = (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`

function Info({ label, value, icon: Icon }: { label: string; value?: string | null; icon: ElementType }) {
    return (
        <div className="flex items-start gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-slate-50 flex items-center justify-center shrink-0"><Icon size={15} className="text-slate-500" /></span>
            <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="text-sm font-semibold text-slate-900 wrap-anywhere">{value || '—'}</p>
            </div>
        </div>
    )
}

const InfoGrid = ({ children }: { children: ReactNode }) => <div className="grid sm:grid-cols-2 gap-5">{children}</div>
const SubHeading = ({ children }: { children: ReactNode }) => <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5">{children}</p>

function CaseDetailContent() {
    const caseId = useParams().id as string
    const pathname = usePathname()
    const searchParams = useSearchParams()

    const [data, setData] = useState<CaseDetail | null>(null)
    const [problem, setProblem] = useState<Problem | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [syncing, setSyncing] = useState(false)
    const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null)

    useEffect(() => {
        let active = true
        fetch(`/api/property/cases/${caseId}`)
            .then(async r => {
                if (!active) return
                if (r.status === 403) return setProblem({ kind: 'missing', message: 'You don’t have access to this case.' })
                if (r.status === 404) return setProblem({ kind: 'missing', message: 'This case can’t be found.' })
                if (!r.ok) throw new Error()
                const json = await r.json()
                if (active) setData(json.data)
            })
            .catch(() => { if (active) setProblem({ kind: 'failed', message: 'Couldn’t load this case.' }) })
        return () => { active = false }
    }, [caseId, attempt])

    // Takes "submitted" out of the address, so a refresh doesn't say it again.
    const clearNotice = useCallback(() => window.history.replaceState(null, '', pathname), [pathname])

    async function syncCalendar() {
        setSyncing(true)
        setSyncMessage(null)
        try {
            const res = await fetch(`/api/property/cases/${caseId}/sync-calendar`, { method: 'POST' })
            const json = await res.json().catch(() => null)
            if (!res.ok) throw new Error(json?.error)
            setSyncMessage({ ok: true, text: 'Synced to Google Calendar.' })
            setData(prev => prev && { ...prev, has_calendar_sync: true })
        } catch (e) {
            setSyncMessage({ ok: false, text: (e instanceof Error && e.message) || 'Sync failed. Please try again.' })
        } finally {
            setSyncing(false)
        }
    }

    if (problem) {
        return (
            <div className="max-w-3xl mx-auto flex flex-col gap-4">
                <div><BackLink href="/property/cases">Cases</BackLink></div>
                {problem.kind === 'failed'
                    ? <LoadFailed message={problem.message} onRetry={() => { setProblem(null); setAttempt(n => n + 1) }} />
                    : (
                        <div className="card p-10 flex flex-col items-center text-center gap-3">
                            <SearchX size={28} className="text-slate-400" />
                            <h1 className="text-base font-semibold text-slate-800">{problem.message}</h1>
                            <Link href="/property/cases" className="btn-outline">Back to Cases</Link>
                        </div>
                    )}
            </div>
        )
    }
    if (!data) return <CaseSkeleton />

    const c = data
    const status = STATUS_CONFIG[c.status]
    const commission = COMMISSION_STATUS_CONFIG[c.commission_status ?? 'pending']
    const editable = c.status === 'draft' || c.status === 'submitted'
    const documentMissing = searchParams.get('document') === 'missing' && c.documents.length === 0
    const hasPackage = !!(c.case_category || c.banker_name || c.property_type || c.package_type || c.year_rates?.length)

    return (
        <div className="max-w-3xl mx-auto flex flex-col gap-5">
            <div>
                <BackLink href="/property/cases">Cases</BackLink>
                <div className="flex items-start justify-between flex-wrap gap-3 mt-1">
                    <div className="min-w-0">
                        <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5">
                            <h1 className="ios-page-title wrap-anywhere">{c.client_name}</h1>
                            <span className="status-badge" style={{ color: status.color, background: status.bg }}>{status.label}</span>
                        </div>
                        <p className="page-subtitle">{CASE_TYPE_LABELS[c.case_type]} · Submitted {formatDate(c.created_at)}</p>
                    </div>
                    {editable && <Link href={`/property/cases/${caseId}/edit`} className="btn-outline shrink-0"><Pencil size={14} /> Edit</Link>}
                </div>
            </div>

            {(searchParams.get('submitted') === 'true' || searchParams.get('updated') === 'true') && (
                <div className="-mb-4"><InlineAlert type="success" onDismiss={documentMissing ? undefined : clearNotice}
                    message={searchParams.get('updated') === 'true' ? 'Case updated.' : 'Case submitted. Our team will review it shortly.'} /></div>
            )}
            {documentMissing && (
                <div className="-mb-4"><InlineAlert type="warning" message="Your document didn’t attach. The case itself is saved. Please send the document to the TLC team." /></div>
            )}

            {c.status === 'opportunity_due' && (
                <div className="card p-5 sm:p-6 text-white flex items-start gap-4" style={{ background: 'linear-gradient(135deg, #c2410c 0%, #9a3412 100%)' }}>
                    <span className="w-11 h-11 rounded-xl bg-white/20 flex items-center justify-center shrink-0"><TrendingUp size={22} /></span>
                    <div className="flex-1 min-w-0">
                        <h2 className="text-base font-bold">Refinance Opportunity</h2>
                        <p className="text-sm text-orange-100 mt-1">{c.client_name}’s lock-in period is expiring in 90 days. Reach out to start the refinancing conversation.</p>
                        {c.projected_agent_income != null && (
                            <div className="mt-4">
                                <p className="text-xs text-orange-100 mb-1">Your projected commission</p>
                                <p className="text-[28px] font-extrabold tracking-tight leading-none">{money(c.projected_agent_income)}</p>
                            </div>
                        )}
                        <Link href="/property/cases/new" className="pressable mt-4 inline-flex items-center gap-2 min-h-11 px-4 rounded-lg bg-white text-sm font-bold text-[#c2410c]"><Plus size={15} /> Submit Refinancing Case</Link>
                    </div>
                </div>
            )}

            {c.gross_commission_amount != null && (
                <CommissionPanel title="Commission" agent={c.agent_commission_amount ?? 0} gross={c.gross_commission_amount} tlc={c.tlc_commission_amount ?? 0}>
                    <span className="inline-flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ background: commission.dot }} />Commission status: <strong className="text-white">{commission.label}</strong>
                    </span>
                </CommissionPanel>
            )}

            <SectionCard title="Client Information" icon={User}>
                <InfoGrid>
                    <Info icon={User} label="Full Name" value={c.client_name} />
                    <Info icon={Phone} label="Mobile" value={c.client_mobile} />
                    {c.client_email && <Info icon={Mail} label="Email" value={c.client_email} />}
                    {c.property_address && <Info icon={Home} label="Property Address" value={c.property_address} />}
                </InfoGrid>
            </SectionCard>

            <SectionCard title="Mortgage Details" icon={Building2}>
                <InfoGrid>
                    <Info icon={Building2} label="Bank" value={c.banks?.name} />
                    <Info icon={Percent} label="Interest Rate" value={c.interest_rate != null ? `${c.interest_rate}%` : null} />
                    <Info icon={Calendar} label="Balance Tenure" value={c.balance_tenure_months != null ? years(Math.round(c.balance_tenure_months / 12)) : null} />
                    <Info icon={DollarSign} label="Outstanding Loan" value={c.outstanding_loan_amount ? money(c.outstanding_loan_amount) : null} />
                    {c.subsidy_amount != null && <Info icon={DollarSign} label="Subsidy Amount" value={money(c.subsidy_amount)} />}
                </InfoGrid>
            </SectionCard>

            {hasPackage && (
                <SectionCard title="Package Details" icon={Package}>
                    <InfoGrid>
                        {c.case_category && <Info icon={Tag} label="Category" value={c.case_category === 'residential' ? 'Residential' : 'Commercial'} />}
                        {c.banker_name && <Info icon={UserCheck} label="Banker" value={c.banker_name} />}
                        {c.property_type && <Info icon={Home} label="Property Type" value={c.property_type} />}
                        {c.package_type && <Info icon={Percent} label="Package Type" value={c.package_type === 'fixed' ? `Fixed${c.fixed_years ? ` (${c.fixed_years}yr fixed)` : ''}` : 'Floating'} />}
                        {c.lock_in_period != null && <Info icon={Calendar} label="Lock-in Period" value={years(c.lock_in_period)} />}
                        {c.free_conversion != null && <Info icon={RefreshCw} label="Free Conversion" value={years(c.free_conversion)} />}
                        {c.letter_of_offer_date && <Info icon={FileText} label="Letter of Offer Date" value={formatDate(c.letter_of_offer_date)} />}
                    </InfoGrid>
                    {!!c.year_rates?.length && (
                        <div className="mt-5 pt-5 border-t border-slate-100">
                            <SubHeading>Interest Rates by Year</SubHeading>
                            <ul className="flex flex-col gap-2">
                                {c.year_rates.map((rate, i) => {
                                    const fixed = i < (c.fixed_years ?? 0)
                                    return (
                                        <li key={i} className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border ${fixed ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                                            <span className="text-sm font-semibold text-slate-600">Year {i + 1}</span>
                                            <span className="flex items-center gap-2.5">
                                                <span className="text-sm font-bold text-slate-900">{rate}%</span>
                                                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${fixed ? 'text-emerald-700 bg-emerald-100' : 'text-blue-700 bg-blue-50'}`}>{fixed ? 'Fixed' : c.floating_rate_type ?? 'Floating'}</span>
                                            </span>
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    )}
                </SectionCard>
            )}

            <SectionCard title="Follow-up & Projection" icon={Calendar}>
                <InfoGrid>
                    <Info icon={Calendar} label="Follow-up Date" value={c.follow_up_date ? formatDate(c.follow_up_date) : null} />
                    {c.followup_preference && <Info icon={UserCheck} label="Follow-up Handled By" value={c.followup_preference === 'self' ? 'Me (90% / 10% TLC)' : 'TLC (30% / 70% TLC)'} />}
                </InfoGrid>
                {c.follow_up_date && !c.followup_completed_at && !c.has_calendar_sync && (
                    <button type="button" onClick={syncCalendar} disabled={syncing} className="btn-outline mt-4 disabled:opacity-60">
                        <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'Syncing…' : 'Sync to Calendar'}
                    </button>
                )}
                {syncMessage && <p role="status" className={`mt-2 text-xs font-medium ${syncMessage.ok ? 'text-emerald-700' : 'text-red-600'}`}>{syncMessage.text}</p>}
                {c.projected_gross_commission != null && (
                    <div className="mt-5 pt-5 border-t border-slate-100">
                        <SubHeading><TrendingUp size={12} /> Projected at Lock-in Maturity{c.lock_in_period ? ` (${c.lock_in_period}yr lock-in)` : ''}</SubHeading>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                            {([
                                ['Remaining Balance', c.projected_remaining_balance],
                                ['Gross Commission', c.projected_gross_commission],
                                ['Your Income', c.projected_agent_income],
                                ['TLC Income', c.projected_tlc_income],
                            ] as const).map(([label, value]) => (
                                <div key={label} className="rounded-lg bg-slate-50 p-3.5">
                                    <p className="text-xs text-slate-500 mb-1">{label}</p>
                                    <p className="text-sm font-bold text-slate-900">{value != null ? money(value) : '—'}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </SectionCard>

            {c.notes && <SectionCard title="Notes" icon={StickyNote}><p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap wrap-anywhere">{c.notes}</p></SectionCard>}

            <SectionCard title="Documents" icon={FolderOpen}>
                {c.documents.length === 0 ? <p className="text-sm text-slate-500">No documents attached.</p> : (
                    <div className="flex flex-col gap-2">
                        {c.documents.map(doc => (
                            <a key={doc.id} href={doc.file_url} target="_blank" rel="noopener noreferrer"
                                className="pressable flex items-center gap-3 min-h-14 px-3.5 py-2.5 rounded-lg border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50 transition-colors">
                                <FileText size={16} className="text-slate-400 shrink-0" />
                                <span className="min-w-0">
                                    <span className="block text-sm font-semibold text-slate-700 truncate">{doc.file_name}</span>
                                    <span className="block text-xs text-slate-500">{formatDate(doc.created_at)}</span>
                                </span>
                            </a>
                        ))}
                    </div>
                )}
            </SectionCard>

            <SectionCard title="Activity Log" icon={Activity}>
                {c.activity_logs.length === 0 ? <p className="text-sm text-slate-500">No activity recorded.</p> : (
                    <ol className="flex flex-col">
                        {c.activity_logs.map((log, i) => (
                            <li key={log.id} className="flex gap-3">
                                <span className="flex flex-col items-center">
                                    <span className="w-7 h-7 rounded-full bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center shrink-0"><Activity size={12} className="text-[#059669]" /></span>
                                    {i < c.activity_logs.length - 1 && <span className="w-0.5 flex-1 bg-slate-200 mt-1" />}
                                </span>
                                <span className="pb-5 min-w-0">
                                    <span className="block text-sm font-semibold text-slate-700">{formatAction(log.action)}</span>
                                    <span className="block text-xs text-slate-500 mt-0.5">{formatDate(log.created_at)}</span>
                                </span>
                            </li>
                        ))}
                    </ol>
                )}
            </SectionCard>
        </div>
    )
}

function CaseSkeleton() {
    return (
        <div className="max-w-3xl mx-auto flex flex-col gap-5" aria-busy="true" aria-label="Loading this case">
            <Skeleton height={18} width={90} radius={6} />
            <Skeleton height={34} width={240} radius={8} />
            <Skeleton height={130} radius={14} />
            <Skeleton height={150} radius={14} />
            <Skeleton height={220} radius={14} />
        </div>
    )
}

export default function CaseDetailPage() {
    return <Suspense fallback={<CaseSkeleton />}><CaseDetailContent /></Suspense>
}
