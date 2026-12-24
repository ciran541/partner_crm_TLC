'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarClock, Inbox, Phone, Plus, Search, Upload, UserCheck } from 'lucide-react'
import EmptyState from '@/components/shared/EmptyState'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import LoadMore from '@/components/shared/LoadMore'
import Skeleton from '@/components/shared/Skeleton'
import { useDebouncedValue } from '@/lib/insurance/usePagedCases'
import { useList } from '@/lib/shared/useList'
import { todaySgt } from '@/lib/insurance/promotions'
import { leadStore } from '@/lib/leads/leadStore'
import { LEAD_TABS, STATUS_LABELS, TAB_LABELS, timeAgo, type LeadListMeta, type LeadRow, type LeadStatus, type LeadTab } from '@/lib/leads/leads'
import AddLeadModal from './AddLeadModal'
import LeadModal from './LeadModal'
import UploadLeadsModal from './UploadLeadsModal'

/**
 * Leads: people who enquired and aren't cases yet. One question per row: call
 * now, later, or never. Shared by everyone with access; a real prospect becomes
 * a case ("Convert to case") and is worked in Cases from then on.
 */

const EMPTY: Record<LeadTab, [string, string]> = {
    new: ['No new leads', 'New enquiries appear here as soon as they come in.'],
    contacted: ['Nobody here', 'Leads you have reached but not decided on yet.'],
    follow_up: ['Nothing to follow up', 'Leads you chose to call again on a later date.'],
    converted: ['No conversions yet', 'Leads that became cases.'],
    closed: ['Nothing closed', 'Leads marked Not interested or Junk.'],
    all: ['No leads yet', 'Leads arrive here from your forms and ads, or add one by hand.'],
}

export const STATUS_TONE: Record<LeadStatus, string> = {
    new: 'bg-sky-50 text-[#0369a1]', contacted: 'bg-violet-50 text-violet-700', follow_up: 'bg-amber-50 text-amber-700',
    converted: 'bg-emerald-50 text-emerald-700', not_interested: 'bg-slate-100 text-slate-600', junk: 'bg-slate-100 text-slate-500',
}

const dmy = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })

export default function LeadsInbox({ openId }: { openId: string | null }) {
    const router = useRouter()
    const [tab, setTab] = useState<LeadTab>('new')
    const [assigned, setAssigned] = useState('')
    const [search, setSearch] = useState('')
    const q = useDebouncedValue(search.trim(), 300)
    const [open, setOpen] = useState<string | null>(openId)
    const [adding, setAdding] = useState(false)
    const [uploading, setUploading] = useState(false)
    const [note, setNote] = useState<string | null>(null)

    // A search looks everywhere: the person could be in any tab.
    const params = new URLSearchParams({ tab: q ? 'all' : tab, ...(q ? { search: q } : {}), ...(assigned ? { assigned } : {}) })
    const list = useList<LeadRow, LeadListMeta>(leadStore, `/api/insurance/leads?${params}`)
    // Counts and people come with every first page; keep the last ones while another tab loads.
    const [kept, setKept] = useState<LeadListMeta | undefined>(undefined)
    if (list.meta && list.meta !== kept) setKept(list.meta)
    const meta = list.meta ?? kept
    const nameOf = (id: string | null) => meta?.people.find(p => p.id === id)?.name

    const close = useCallback(() => {
        setOpen(null)
        if (openId) router.replace('/premium/leads')
    }, [openId, router])

    return (
        <div>
            <div className="flex items-start justify-between gap-3 mb-5">
                <div>
                    <h1 className="ios-page-title flex items-center gap-2"><Inbox size={22} className="text-[#03a9e7]" /> Leads</h1>
                    <p className="page-subtitle">Enquiries from your website and ads. Convert the real ones to cases.</p>
                </div>
                <div className="flex flex-wrap justify-end gap-2 shrink-0">
                    <button type="button" onClick={() => setUploading(true)} className="min-h-11 px-4 rounded-lg bg-white border border-slate-200 text-sm font-semibold text-[#0369a1] hover:bg-slate-50 inline-flex items-center gap-2"><Upload size={16} /> Upload</button>
                    <button type="button" onClick={() => setAdding(true)} className="btn-primary min-h-11"><Plus size={16} /> Add lead</button>
                </div>
            </div>
            {note && <InlineAlert type="success" message={note} onDismiss={() => setNote(null)} />}

            <div className="flex flex-wrap gap-2 mb-3">
                <div className="relative flex-1 min-w-55">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" aria-label="Search leads" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search all leads by name, mobile or email"
                        className="w-full h-11 pl-9 pr-3 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7]" />
                </div>
                <select aria-label="Assigned to" value={assigned} onChange={e => setAssigned(e.target.value)} className="h-11 px-3 text-sm rounded-lg border border-slate-200 bg-white text-slate-700">
                    <option value="">Everyone’s leads</option>
                    {meta?.people.map(p => <option key={p.id} value={p.id}>{p.id === meta.me ? 'My leads' : p.name}</option>)}
                    <option value="none">Unassigned</option>
                </select>
            </div>

            {!q && (
                <div role="tablist" aria-label="Leads by status" className="flex gap-1 p-1 mb-4 rounded-xl bg-slate-100 overflow-x-auto">
                    {LEAD_TABS.map(t => (
                        <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                            className={`min-h-11 px-4 rounded-lg text-sm font-semibold whitespace-nowrap ${tab === t ? 'bg-white text-[#052d4a] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            {TAB_LABELS[t]} <span className="ml-1 text-xs text-slate-400 tabular-nums">{meta ? meta.counts[t] : '–'}</span>
                            {t === 'follow_up' && !!meta?.counts.due && <span className="ml-1.5 text-xs font-bold text-red-600">{meta.counts.due} due</span>}
                        </button>
                    ))}
                </div>
            )}

            {list.outOfDate && <div className="mb-3"><LoadFailed message="Couldn’t refresh. These may be out of date." onRetry={list.retry} /></div>}
            {list.status === 'loading' ? <Skeleton height={320} radius={14} />
                : list.status === 'error' ? <LoadFailed message="Couldn’t load your leads." onRetry={list.retry} />
                : list.status === 'empty' ? <EmptyState icon={Inbox} title={q ? 'No match' : EMPTY[tab][0]} description={q ? `No lead matches “${q}”.` : assigned ? 'Nothing here for this person.' : EMPTY[tab][1]} />
                : (
                    <>
                        <ul className="card divide-y divide-slate-100 overflow-hidden">
                            {list.rows.map(l => <Row key={l.id} lead={l} assignee={l.assigned_to ? nameOf(l.assigned_to) ?? 'Someone without access' : null} showStatus={!!q || tab === 'all' || tab === 'closed' || l.status === 'converted'} onOpen={() => setOpen(l.id)} />)}
                        </ul>
                        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} failed={list.moreError} onLoad={list.loadMore} remaining={list.total != null ? list.total - list.rows.length : null} />
                    </>
                )}

            {adding && meta && <AddLeadModal people={meta.people} me={meta.me} onClose={() => setAdding(false)} onOpen={id => { setAdding(false); setOpen(id) }} />}
            {uploading && meta && <UploadLeadsModal people={meta.people} onClose={() => setUploading(false)} />}
            {open && <LeadModal key={open} id={open} onClose={close} onDone={m => { close(); setNote(m) }} />}
        </div>
    )
}

function Row({ lead: l, assignee, showStatus, onOpen }: { lead: LeadRow; assignee: string | null; showStatus: boolean; onOpen: () => void }) {
    const due = l.follow_up_date && l.follow_up_date <= todaySgt()
    return (
        <li className="flex items-stretch hover:bg-slate-50">
            <button type="button" onClick={onOpen} className="flex-1 min-w-0 text-left px-4 py-3 flex items-start gap-3">
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${l.unread ? 'bg-[#03a9e7]' : 'bg-transparent'}`} aria-label={l.unread ? 'Not opened yet' : undefined} />
                <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 flex-wrap">
                        <span className={`text-sm text-[#052d4a] truncate ${l.unread ? 'font-bold' : 'font-semibold'}`}>{l.name || 'No name given'}</span>
                        {showStatus && <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_TONE[l.status]}`}>{STATUS_LABELS[l.status]}</span>}
                        {l.is_client && <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800"><UserCheck size={12} /> Existing client</span>}
                        {l.enquiry_count > 1 && <span className="text-xs text-slate-500">{l.enquiry_count} enquiries</span>}
                    </span>
                    <span className="block text-xs text-slate-500 mt-1">{[l.mobile ?? l.email ?? 'No contact details', l.source_name, assignee ?? 'Unassigned'].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-right shrink-0 text-xs text-slate-500">
                    {l.follow_up_date
                        ? <span className={`inline-flex items-center gap-1 font-semibold ${due ? 'text-red-600' : 'text-slate-600'}`}><CalendarClock size={13} /> {dmy(l.follow_up_date)}</span>
                        : timeAgo(l.last_enquiry_at)}
                </span>
            </button>
            {l.mobile && (
                <a href={`tel:${l.mobile}`} aria-label={`Call ${l.name || l.mobile}`} className="w-14 shrink-0 flex items-center justify-center text-[#0369a1] hover:bg-sky-50 border-l border-slate-100"><Phone size={18} /></a>
            )}
        </li>
    )
}
