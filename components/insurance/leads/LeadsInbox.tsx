'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Inbox, Plus, Search, Upload, X } from 'lucide-react'
import EmptyState from '@/components/shared/EmptyState'
import LoadFailed from '@/components/shared/LoadFailed'
import LoadMore from '@/components/shared/LoadMore'
import Skeleton from '@/components/shared/Skeleton'
import { useDebouncedValue } from '@/lib/insurance/usePagedCases'
import { useList } from '@/lib/shared/useList'
import { getJson } from '@/lib/shared/getJson'
import { todaySgt } from '@/lib/insurance/promotions'
import { leadStore, leadsChanged } from '@/lib/leads/leadStore'
import {
    LEAD_VIEWS, PERIODS, SORTS, STATUS_LABELS, viewCount, viewStatuses,
    type LeadListMeta, type LeadRow, type LeadSort, type LeadStatus, type LeadView, type SettableStatus,
} from '@/lib/leads/leads'
import AddLeadModal from './AddLeadModal'
import LeadPanel from './LeadPanel'
import LeadTable from './LeadTable'
import UploadLeadsModal from './UploadLeadsModal'
import { StatusOptions, confirmStatus } from './StatusSelect'

/**
 * Leads: people who enquired and aren't cases yet, as one CRM list. Views across the
 * top say where a lead stands; the filters under them narrow any view; status and
 * person are changed right in the row, or for many rows at once. A real prospect is
 * converted to a case and worked in Cases from then on.
 */

const EMPTY: Record<LeadView, [string, string]> = {
    new: ['No new leads', 'New enquiries appear here as soon as they come in.'],
    progress: ['Nobody in progress', 'Leads that are assigned, contacted or referred.'],
    follow_up: ['Nothing to follow up', 'Open a lead and choose a follow-up date to see it here.'],
    won: ['No deals yet', 'Leads that became a case or were Closed Won.'],
    lost: ['Nothing lost', 'Leads that were Closed Lost.'],
    invalid: ['Nothing here', 'Fake, not qualified, duplicate and similar leads.'],
    all: ['No leads yet', 'Leads arrive here from your forms and ads, or add one by hand.'],
}
const NONE = { source: '', assigned: '', days: '' }
const sel = 'h-11 px-3 text-sm rounded-lg border bg-white text-slate-700 outline-none focus:border-[#03a9e7] max-w-full max-sm:flex-1'
const on = (v: string) => (v ? 'border-[#03a9e7] ring-1 ring-[#03a9e7] font-semibold' : 'border-slate-200')

type Change = { status?: SettableStatus; assigned_to?: string | null }

export default function LeadsInbox({ openId }: { openId: string | null }) {
    const router = useRouter()
    const [view, setView] = useState<LeadView>('new')
    const [status, setStatus] = useState<LeadStatus | ''>('')
    const [filters, setFilters] = useState(NONE)
    const [sort, setSort] = useState<LeadSort>('recent')
    const [search, setSearch] = useState('')
    const q = useDebouncedValue(search.trim(), 300)
    const [open, setOpen] = useState<string | null>(openId)
    const [adding, setAdding] = useState(false)
    const [uploading, setUploading] = useState(false)
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
    const [busy, setBusy] = useState(false)
    const [toast, setToast] = useState<{ text: string; bad?: boolean; undo?: () => void } | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    // A search looks in every view: the person could be anywhere.
    const shown: LeadView = q ? 'all' : view
    const params = new URLSearchParams(Object.entries({
        view: shown, status: q ? '' : status, search: q, ...filters, sort: shown === 'follow_up' ? 'follow_up' : sort,
    }).filter(([, v]) => v))
    const key = `/api/insurance/leads?${params}`
    const list = useList<LeadRow, LeadListMeta>(leadStore, key)
    // Counts, sources and people come with every first page; keep the last ones while another list loads.
    const [kept, setKept] = useState<LeadListMeta | undefined>(undefined)
    if (list.meta && list.meta !== kept) setKept(list.meta)
    const meta = list.meta ?? kept
    // Ticks belong to the list they were made in.
    const [pickedIn, setPickedIn] = useState(key)
    if (pickedIn !== key) { setPickedIn(key); setPicked(new Set()) }
    const chosen = list.rows.filter(r => picked.has(r.id)).map(r => r.id)

    const say = useCallback((t: { text: string; bad?: boolean; undo?: () => void } | null) => {
        clearTimeout(timer.current)
        setToast(t)
        if (t) timer.current = setTimeout(() => setToast(null), t.bad ? 10_000 : 7_000)
    }, [])
    useEffect(() => () => clearTimeout(timer.current), [])

    /** One lead, straight from its row. Shows at once; put back if it doesn't save. */
    const change = async (l: LeadRow, c: Change) => {
        const patch = (x: Partial<LeadRow>) => leadStore.patch((_k, page) => ({ ...page, rows: (page.rows as LeadRow[]).map(r => (r.id === l.id ? { ...r, ...x } : r)) }))
        const send = (body: object) => getJson(`/api/insurance/leads/${l.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const who = l.name || l.mobile || 'Lead'
        patch(c)
        try {
            await send(c)
            const before = {
                ...(l.status !== 'converted' ? { status: l.status } : {}), assigned_to: l.assigned_to,
                ...(l.follow_up_date && l.follow_up_date >= todaySgt() ? { follow_up_date: l.follow_up_date } : {}),
            }
            say({
                text: c.status ? `${who}: ${STATUS_LABELS[c.status]}` : c.assigned_to ? `${who} given to ${meta?.people.find(p => p.id === c.assigned_to)?.name ?? 'them'}` : `${who} is unassigned`,
                undo: () => { say(null); send(before).then(leadsChanged, () => say({ text: 'Couldn’t undo. Open the lead and change it there.', bad: true })) },
            })
        } catch (e) {
            patch({ status: l.status, assigned_to: l.assigned_to })
            say({ text: e instanceof Error ? e.message : 'Could not save.', bad: true })
        }
        leadsChanged()
    }

    const changeMany = async (c: Change) => {
        if (c.status && !await confirmStatus(c.status)) return
        setBusy(true)
        try {
            const r = await getJson<{ done: number; skipped: number }>('/api/insurance/leads/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chosen.slice(0, 200), ...c }) })
            say({ text: `${r.done} ${r.done === 1 ? 'lead' : 'leads'} changed${r.skipped ? `. ${r.skipped} skipped, already a case` : ''}` })
            setPicked(new Set())
        } catch (e) { say({ text: e instanceof Error ? e.message : 'Could not save.', bad: true }) }
        setBusy(false)
        leadsChanged()
    }

    const close = useCallback(() => {
        setOpen(null)
        if (openId) router.replace('/premium/leads')
    }, [openId, router])

    const sub = q ? undefined : viewStatuses(view)
    const filtered = !!(filters.source || filters.assigned || filters.days)
    const nothing: [string, string] = q ? ['No match', `No lead matches “${q}”.`] : filtered || status ? ['No leads match these filters', 'Clear a filter to see more.'] : EMPTY[view]

    return (
        <div className={chosen.length ? 'pb-24' : ''}>
            <div className="flex items-start justify-between gap-3 mb-5">
                <div>
                    <h1 className="ios-page-title flex items-center gap-2"><Inbox size={22} className="text-[#03a9e7]" /> Leads</h1>
                    <p className="page-subtitle max-sm:hidden">Enquiries from your website and ads. Convert the real ones to cases.</p>
                </div>
                <div className="flex flex-wrap justify-end gap-2 shrink-0">
                    <button type="button" disabled={!meta} onClick={() => setUploading(true)} className="min-h-11 px-4 rounded-lg bg-white border border-slate-200 text-sm font-semibold text-[#0369a1] hover:bg-slate-50 inline-flex items-center gap-2"><Upload size={16} /> Upload</button>
                    <button type="button" disabled={!meta} onClick={() => setAdding(true)} className="btn-primary min-h-11"><Plus size={16} /> Add lead</button>
                </div>
            </div>

            <div className="card overflow-hidden">
                <div role="tablist" aria-label="Leads by status" className="flex overflow-x-auto border-b border-slate-200 px-2">
                    {LEAD_VIEWS.map(v => {
                        const active = shown === v.key
                        return (
                            <button key={v.key} type="button" role="tab" aria-selected={active} onClick={() => { setView(v.key); setStatus(''); setSearch('') }}
                                className={`min-h-12 px-2.5 lg:px-3.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${active ? 'border-[#03a9e7] text-[#052d4a]' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                                {v.label} <span className={`ml-1 text-xs tabular-nums px-1.5 py-0.5 rounded-full ${active ? 'bg-sky-100 text-[#075985]' : 'bg-slate-100 text-slate-500'}`}>{meta ? viewCount(meta.counts, v.key).toLocaleString('en-SG') : '–'}</span>
                                {v.key === 'follow_up' && !!meta?.counts.due && <span className="ml-1 text-xs font-bold text-red-600">{meta.counts.due} due</span>}
                            </button>
                        )
                    })}
                </div>

                <div className="p-3 flex flex-wrap items-center gap-2 border-b border-slate-100">
                    <div className="relative flex-1 min-w-60">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="search" aria-label="Search leads" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, mobile or email"
                            className="w-full h-11 pl-9 pr-3 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7]" />
                    </div>
                    <select aria-label="Source" value={filters.source} onChange={e => setFilters({ ...filters, source: e.target.value })} className={`${sel} ${on(filters.source)}`}>
                        <option value="">All sources</option>
                        {meta?.sources.map(s => <option key={s.name} value={s.name}>{s.name} ({s.count})</option>)}
                    </select>
                    <select aria-label="Assigned to" value={filters.assigned} onChange={e => setFilters({ ...filters, assigned: e.target.value })} className={`${sel} ${on(filters.assigned)}`}>
                        <option value="">Anyone</option>
                        {meta?.people.map(p => <option key={p.id} value={p.id}>{p.id === meta.me ? 'Me' : p.name}</option>)}
                        <option value="none">Unassigned</option>
                    </select>
                    <select aria-label="Enquired" value={filters.days} onChange={e => setFilters({ ...filters, days: e.target.value })} className={`${sel} ${on(filters.days)}`}>
                        <option value="">Any date</option>
                        {Object.entries(PERIODS).map(([d, label]) => <option key={d} value={d}>{label}</option>)}
                    </select>
                    {shown !== 'follow_up' && (
                        <select aria-label="Order" value={sort} onChange={e => setSort(e.target.value as LeadSort)} className={`${sel} border-slate-200`}>
                            {Object.entries(SORTS).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
                        </select>
                    )}
                    {filtered && <button type="button" onClick={() => setFilters(NONE)} className="min-h-11 px-2 text-sm font-semibold text-[#0369a1] inline-flex items-center gap-1"><X size={15} /> Clear</button>}
                </div>

                {sub && sub.length > 1 && (
                    <div role="group" aria-label="Status" className="px-3 py-2 flex gap-2 overflow-x-auto border-b border-slate-100">
                        {(['', ...sub] as const).map(s => (
                            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}
                                className={`min-h-9 px-3 rounded-full text-xs font-semibold whitespace-nowrap border ${status === s ? 'bg-[#052d4a] border-[#052d4a] text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                                {s ? STATUS_LABELS[s].replace('Closed Lost - ', '') : 'All'} <span className="tabular-nums opacity-70">{meta ? (s ? meta.counts.status[s] ?? 0 : viewCount(meta.counts, view)) : '–'}</span>
                            </button>
                        ))}
                    </div>
                )}

                {list.outOfDate && <div className="p-3"><LoadFailed message="Couldn’t refresh. These may be out of date." onRetry={list.retry} /></div>}
                {list.status === 'loading' ? <div className="p-3"><Skeleton height={420} radius={10} /></div>
                    : list.status === 'error' ? <div className="p-3"><LoadFailed message="Couldn’t load your leads." onRetry={list.retry} /></div>
                    : list.status === 'empty' ? <EmptyState icon={Inbox} title={nothing[0]} description={nothing[1]} />
                    : meta && <LeadTable rows={list.rows} people={meta.people} me={meta.me} picked={picked} onPick={setPicked} onOpen={setOpen} onChange={change} />}
            </div>
            <LoadMore hasMore={list.hasMore} loading={list.loadingMore} failed={list.moreError} onLoad={list.loadMore} remaining={list.total != null ? list.total - list.rows.length : null} />

            {chosen.length > 0 && meta && (
                <div role="region" aria-label="Change the chosen leads" className="fixed bottom-4 inset-x-4 z-40 mx-auto max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-[#052d4a] mr-auto">{chosen.length} chosen{chosen.length > 200 ? ' (the first 200 are changed)' : ''}</p>
                    <select aria-label="Set status" disabled={busy} value="" onChange={e => void changeMany({ status: e.target.value as SettableStatus })} className={`${sel} border-slate-200 w-40`}>
                        <option value="" disabled>Set status…</option><StatusOptions />
                    </select>
                    <select aria-label="Assign to" disabled={busy} value="" onChange={e => void changeMany({ assigned_to: e.target.value === 'none' ? null : e.target.value })} className={`${sel} border-slate-200 w-40`}>
                        <option value="" disabled>Assign to…</option>
                        {meta.people.map(p => <option key={p.id} value={p.id}>{p.id === meta.me ? `${p.name} (you)` : p.name}</option>)}
                        <option value="none">Nobody</option>
                    </select>
                    <button type="button" disabled={busy} onClick={() => setPicked(new Set())} className="min-h-11 px-3 text-sm font-semibold text-slate-500">Cancel</button>
                </div>
            )}
            {toast && (
                <div role="status" className={`fixed left-1/2 -translate-x-1/2 z-110 max-w-[calc(100vw-2rem)] rounded-xl shadow-2xl px-4 min-h-11 flex items-center gap-4 text-sm font-semibold text-white ${toast.bad ? 'bg-red-700' : 'bg-[#0f172a]'} ${chosen.length ? 'bottom-28' : 'bottom-5'}`}>
                    <span className="py-2.5">{toast.text}</span>
                    {toast.undo && <button type="button" onClick={toast.undo} className="min-h-11 text-[#7dd3fc]">Undo</button>}
                </div>
            )}

            {adding && meta && <AddLeadModal people={meta.people} me={meta.me} onClose={() => setAdding(false)} onOpen={id => { setAdding(false); setOpen(id) }} />}
            {uploading && meta && <UploadLeadsModal people={meta.people} onClose={() => setUploading(false)} />}
            {open && <LeadPanel id={open} ids={list.rows.map(r => r.id)} onOpen={setOpen} onClose={close} onDone={m => { close(); say({ text: m }) }} />}
        </div>
    )
}
