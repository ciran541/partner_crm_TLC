'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, ChevronDown, ChevronUp, MessageCircle, Pencil, Phone, UserCheck } from 'lucide-react'
import Modal from '@/components/shared/Modal'
import Skeleton from '@/components/shared/Skeleton'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import LoadFailed from '@/components/shared/LoadFailed'
import NewCaseModal from '@/components/insurance/cases/NewCaseModal'
import { getJson } from '@/lib/shared/getJson'
import { todaySgt } from '@/lib/insurance/promotions'
import { addDays } from '@/lib/insurance/followUps'
import { stageLabel } from '@/lib/insurance/stages'
import { leadsChanged } from '@/lib/leads/leadStore'
import { eventText, internationalMobile, isOpen, showMobile, type LeadDetail } from '@/lib/leads/leads'
import StatusSelect from './StatusSelect'

const when = (iso: string) => new Date(iso).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const inp = 'h-11 px-3 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7]'
const action = 'min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] hover:bg-slate-50 inline-flex items-center gap-2'

const fact = 'block text-xs font-semibold text-slate-500 mb-1.5'

/** One lead, beside the list. The arrows go through the list without closing it. */
export default function LeadPanel(p: { id: string; ids: string[]; onOpen: (id: string) => void; onClose: () => void; onDone: (message: string) => void }) {
    // The list can change under an open lead (its status moved it away): keep the order it was opened in.
    const [ids, setIds] = useState(p.ids)
    if (!ids.includes(p.id) && p.ids.includes(p.id)) setIds(p.ids)
    const at = ids.indexOf(p.id)
    // Leaving with a note typed but not added would lose it.
    const draft = useRef('')
    const leave = async (go: () => void) => {
        if (draft.current.trim() && !await askConfirm({ title: 'Leave without adding your note?', message: 'The note you typed is not saved yet.', confirmLabel: 'Leave', tone: 'warn' })) return
        draft.current = ''
        go()
    }
    const step = (to: number, label: string, Icon: typeof ChevronUp) => (
        <button type="button" aria-label={label} disabled={at < 0 || !ids[to]} onClick={() => void leave(() => p.onOpen(ids[to]))} className="w-11 h-11 rounded-lg border border-slate-200 bg-white text-slate-600 inline-flex items-center justify-center disabled:opacity-30"><Icon size={18} /></button>
    )
    return <Lead key={p.id} id={p.id} draft={draft} onClose={() => void leave(p.onClose)} onDone={p.onDone} nav={<div className="flex gap-1.5">{step(at - 1, 'Previous lead', ChevronUp)}{step(at + 1, 'Next lead', ChevronDown)}</div>} />
}

function Lead({ id, nav, draft, onClose, onDone }: { id: string; nav: ReactNode; draft: RefObject<string>; onClose: () => void; onDone: (message: string) => void }) {
    const router = useRouter()
    const url = `/api/insurance/leads/${id}`
    const [d, setD] = useState<LeadDetail | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [note, setNote] = useState('')
    useEffect(() => { draft.current = note }, [draft, note])
    const [date, setDate] = useState<string | null>(null)      // typed but not saved yet
    const [edit, setEdit] = useState<{ name: string; mobile: string; email: string } | null>(null)
    const [converting, setConverting] = useState(false)

    const load = useCallback(async () => {
        try { setD(await getJson<LeadDetail>(url)); setLoadError(null) }
        catch (e) { setLoadError(e instanceof Error ? e.message : 'Couldn’t load this lead.') }
    }, [url])
    useEffect(() => {
        let live = true
        getJson<LeadDetail>(url).then(x => { if (live) { setD(x); if (x.lead.unread) leadsChanged() } })
            .catch(e => { if (live) setLoadError(e instanceof Error ? e.message : 'Couldn’t load this lead.') })
        return () => { live = false }
    }, [url])

    /** Save, then re-read. Returns whether it worked, so typed text is only cleared once it is safe. */
    const save = async (body: Record<string, unknown>) => {
        setBusy(true); setError(null)
        try {
            await getJson(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            leadsChanged(); await load()
            return true
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); return false }
        finally { setBusy(false) }
    }

    if (converting && d) {
        return (
            <NewCaseModal onClose={() => setConverting(false)} onCreated={() => {}}
                preset={{
                    title: 'Convert to case', submitUrl: `${url}/convert`, values: d.prefill,
                    note: 'Filled in from the enquiry. Check it with the client before saving.',
                    onSaved: r => {
                        leadsChanged()
                        if (r.mine) router.push(`/premium/cases/${r.id}`)
                        else onDone(`Case created for ${r.ownerName ?? 'the assigned person'}. It’s in their Cases.`)
                    },
                }} />
        )
    }

    const l = d?.lead
    const wa = internationalMobile(l?.mobile)
    /** A follow-up day, saved at once. */
    const follow = async (day: string | null) => { if (day !== (l?.follow_up_date ?? null)) await save({ follow_up_date: day }); setDate(null) }
    const nameOf = (uid: string) => d?.people.find(p => p.id === uid)?.name ?? 'someone who no longer has access'
    return (
        <Modal title={l ? l.name || 'No name given' : 'Lead'} onClose={onClose} size="lg" side="right" actions={nav}>
            {!d || !l ? (loadError ? <LoadFailed message={loadError} onRetry={() => { setLoadError(null); void load() }} /> : <Skeleton height={360} radius={12} />) : (
                <div className="space-y-5">
                    {/* Reach them */}
                    <div>
                        {edit ? (
                            <form className="grid sm:grid-cols-3 gap-2" onSubmit={async e => { e.preventDefault(); if (await save(edit)) setEdit(null) }}>
                                <input aria-label="Name" className={inp} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Name" />
                                <input aria-label="Mobile" type="tel" className={inp} value={edit.mobile} onChange={e => setEdit({ ...edit, mobile: e.target.value })} placeholder="Mobile" />
                                <input aria-label="Email" type="email" className={inp} value={edit.email} onChange={e => setEdit({ ...edit, email: e.target.value })} placeholder="Email" />
                                <div className="sm:col-span-3 flex gap-2 justify-end">
                                    <button type="button" className="min-h-11 px-4 text-sm font-semibold text-slate-500" onClick={() => setEdit(null)}>Cancel</button>
                                    <button type="submit" className="btn-primary min-h-11" disabled={busy || !edit.name.trim()}>Save details</button>
                                </div>
                            </form>
                        ) : (
                            <div className="flex flex-wrap items-center gap-2">
                                {l.mobile && <a href={`tel:${l.mobile}`} className={action}><Phone size={16} /> {showMobile(l.mobile)}</a>}
                                {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className={action}><MessageCircle size={16} /> WhatsApp</a>}
                                {l.email && <a href={`mailto:${l.email}`} className="text-sm text-slate-600 break-all px-1">{l.email}</a>}
                                {!l.mobile && !l.email && <p className="text-sm text-slate-500">They left no contact details.</p>}
                                <button type="button" onClick={() => setEdit({ name: l.name ?? '', mobile: l.mobile ?? '', email: l.email ?? '' })} className="ml-auto min-h-11 px-3 text-sm font-semibold text-slate-500 inline-flex items-center gap-1.5"><Pencil size={14} /> Edit</button>
                            </div>
                        )}
                    </div>

                    {d.matches.length > 0 && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                            <p className="font-bold flex items-center gap-1.5"><UserCheck size={16} /> Already a client in HUB</p>
                            <ul className="mt-1 space-y-0.5">
                                {d.matches.map(m => (
                                    <li key={m.id}>{m.client_name || 'Unnamed'}, with {m.owner === d.me ? 'you' : m.agent || 'an agent'} ({m.plan === 'premium' ? stageLabel(m.status) : 'Basic / Starter case'})
                                        {m.owner === d.me && m.plan === 'premium' && <> · <Link href={`/premium/cases/${m.id}`} className="font-bold underline">Open</Link></>}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Decide */}
                    <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                        {l.case_id ? (
                            <p className="text-sm text-slate-700">Converted to a case{l.assigned_to ? ` for ${nameOf(l.assigned_to)}` : ''}.
                                {l.assigned_to === d.me && <> <Link href={`/premium/cases/${l.case_id}`} className="font-bold text-[#0369a1] inline-flex items-center gap-1">Open the case <ArrowRight size={14} /></Link></>}</p>
                        ) : (<>
                            {l.status === 'converted' && <p className="text-sm text-amber-800">Its case was deleted. Convert it again, or set a status.</p>}
                            <div className="grid sm:grid-cols-2 gap-4">
                                <div className="min-w-0"><span className={fact}>Status</span><StatusSelect large status={l.status} name={l.name || 'this lead'} disabled={busy} onChange={s => void save({ status: s })} /></div>
                                <label className="block"><span className={fact}>Assigned to</span>
                                    <select className={`${inp} w-full`} disabled={busy} value={l.assigned_to ?? ''} onChange={e => void save({ assigned_to: e.target.value || null })}>
                                        <option value="">Nobody</option>
                                        {l.assigned_to && !d.people.some(p => p.id === l.assigned_to) && <option value={l.assigned_to}>Someone without access</option>}
                                        {d.people.map(p => <option key={p.id} value={p.id}>{p.id === d.me ? `${p.name} (you)` : p.name}</option>)}
                                    </select>
                                </label>
                            </div>
                            {isOpen(l.status) && (
                                <div><span className={fact}>Follow up on</span>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <input type="date" aria-label="Follow up on" className={inp} disabled={busy} min={todaySgt()} value={date ?? l.follow_up_date ?? ''} onChange={e => setDate(e.target.value)} />
                                        {date !== null && date !== (l.follow_up_date ?? '')
                                            ? <button type="button" className="btn-primary min-h-11" disabled={busy || !date} onClick={() => void follow(date)}>Save date</button>
                                            : ([['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]] as const).map(([label, n]) => <button key={n} type="button" disabled={busy} onClick={() => void follow(addDays(todaySgt(), n))} className="min-h-11 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50">{label}</button>)}
                                        {l.follow_up_date && <button type="button" disabled={busy} onClick={() => void follow(null)} className="min-h-11 px-2 text-sm font-semibold text-slate-500">Clear</button>}
                                    </div>
                                </div>
                            )}
                            <button type="button" className="btn-primary min-h-11 w-full justify-center" disabled={busy} onClick={() => setConverting(true)}>Convert to case <ArrowRight size={16} /></button>
                        </>)}
                        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                    </div>

                    {/* Notes and history */}
                    <section>
                        <h4 className="text-sm font-bold text-[#052d4a] mb-2">Notes and history</h4>
                        <form className="flex gap-2 mb-3" onSubmit={async e => { e.preventDefault(); if (note.trim() && await save({ note })) setNote('') }}>
                            <input aria-label="Add a note" className={`${inp} flex-1 min-w-0`} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} placeholder="e.g. No answer, try after 6pm" />
                            <button type="submit" className="btn-primary min-h-11" disabled={busy || !note.trim()}>Add note</button>
                        </form>
                        {d.events.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
                            <ul className="space-y-2">
                                {d.events.map(e => (
                                    <li key={e.id} className="text-sm">
                                        <span className={`whitespace-pre-wrap wrap-anywhere ${e.kind === 'note' ? 'text-slate-800' : 'text-slate-600'}`}>{eventText(e, nameOf)}</span>
                                        <span className="block text-xs text-slate-400">{[e.by_name, when(e.created_at)].filter(Boolean).join(', ')}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    {/* What they told us */}
                    <section>
                        <h4 className="text-sm font-bold text-[#052d4a] mb-2">{d.enquiries.length === 1 ? 'Enquiry' : `${d.enquiries.length} enquiries`}</h4>
                        <ul className="space-y-3">
                            {d.enquiries.map(e => {
                                const differs = [e.contact.name !== l.name && e.contact.name, e.contact.mobile && internationalMobile(e.contact.mobile) !== wa && e.contact.mobile, e.contact.email !== l.email && e.contact.email].filter(Boolean)
                                return (
                                    <li key={e.id} className="rounded-lg bg-slate-50 border border-slate-100 px-4 py-3">
                                        <p className="text-sm font-semibold text-slate-700">{e.source_name} <span className="font-normal text-slate-500">· {when(e.received_at)}</span></p>
                                        {differs.length > 0 && <p className="text-xs text-slate-500 mt-1">Gave these details this time: {differs.join(', ')}</p>}
                                        {e.answers.length > 0 ? (
                                            <dl className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                                                {e.answers.map((a, i) => <div key={i} className="flex justify-between gap-3 min-w-0"><dt className="text-slate-500">{a.label}</dt><dd className="font-medium text-slate-800 text-right wrap-anywhere">{/^https?:\/\/\S+$/i.test(a.value) ? <a href={a.value} target="_blank" rel="noopener noreferrer" className="text-[#0369a1] underline">{a.value}</a> : a.value}</dd></div>)}
                                            </dl>
                                        ) : <p className="text-xs text-slate-500 mt-1">No other answers.</p>}
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                </div>
            )}
        </Modal>
    )
}

