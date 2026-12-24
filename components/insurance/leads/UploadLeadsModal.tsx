'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, FileSpreadsheet, Loader2, Undo2 } from 'lucide-react'
import Modal from '@/components/shared/Modal'
import LoadFailed from '@/components/shared/LoadFailed'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { getJson } from '@/lib/shared/getJson'
import { leadsChanged } from '@/lib/leads/leadStore'
import { STATUS_LABELS, type LeadPerson } from '@/lib/leads/leads'
import {
    CHUNK, MAX_LEAD_ROWS, MAX_STATUS_WORDS, ROLES, ROLE_LABELS, UPLOAD_STATUSES, buildRows, guessRoles, guessStatus,
    roleProblems, sheetDateOrder, statusWords, suggestSource, type Built, type LeadCell, type Role, type UploadStatus,
} from '@/lib/leads/upload'
import type { DateOrder } from '@/lib/leads/when'

/**
 * Upload old leads, one sheet at a time:
 *   1. choose the file   2. check what HUB read   3. see the numbers and save
 * Rows are saved in small groups that are safe to send again, so a lost connection
 * halfway is fixed by pressing Save again.
 */

interface Sheet { headers: string[]; rows: LeadCell[][]; rowNumbers: number[]; tab: string | null; tabs: string[] }
interface Past { id: string; source_name: string; file_name: string; added: number; merged: number; created_at: string; undone_at: string | null; by_name: string | null }
interface Counts { added: number; merged: number; skipped: number }

const URL_ = '/api/insurance/leads/upload'
const post = <T,>(body: unknown) => getJson<T>(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const sel = 'h-11 px-3 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7]'
const plain = 'min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40'
const dmy = (iso: string) => new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric' })
const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString('en-SG')} ${x === 1 ? one : many}`
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.')

export default function UploadLeadsModal({ people, onClose }: { people: LeadPerson[]; onClose: () => void }) {
    const [past, setPast] = useState<{ sources: string[]; uploads: Past[] } | null>(null)
    const [pastError, setPastError] = useState(false)
    const [file, setFile] = useState<File | null>(null)
    const [sheet, setSheet] = useState<Sheet | null>(null)
    const [step, setStep] = useState<'file' | 'columns' | 'save' | 'done'>('file')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const [source, setSource] = useState('')
    const [assignedTo, setAssignedTo] = useState('')
    const [roles, setRoles] = useState<Role[]>([])
    const [order, setOrder] = useState<DateOrder | null>(null)       // only used when the sheet can't tell us
    const [picked, setPicked] = useState<Record<string, UploadStatus>>({})
    const [noStatus, setNoStatus] = useState<UploadStatus>('contacted')

    const [known, setKnown] = useState<number | null>(null)
    const uploadId = useRef<string | null>(null)
    const nextRow = useRef(0)
    const [done, setDone] = useState(0)
    const [counts, setCounts] = useState<Counts>({ added: 0, merged: 0, skipped: 0 })
    const input = useRef<HTMLInputElement>(null)

    const loadPast = () => { getJson<{ sources: string[]; uploads: Past[] }>(URL_).then(d => { setPast(d); setPastError(false) }).catch(() => setPastError(true)) }
    useEffect(loadPast, [])

    const words = useMemo(() => (sheet ? statusWords(sheet.rows, roles) : []), [sheet, roles])
    const tooManyWords = words.length > MAX_STATUS_WORDS
    const sheetOrder = useMemo(() => (sheet ? sheetDateOrder(sheet.rows, roles) : 'none'), [sheet, roles])
    const statuses = useMemo(() => {
        const out: Record<string, UploadStatus> = {}
        if (!tooManyWords) for (const w of words) { const s = picked[w.key] ?? guessStatus(w.word); if (s) out[w.key] = s }
        return out
    }, [words, tooManyWords, picked])
    const problems = roleProblems(roles)
    const needOrder = sheetOrder === null
    const built = useMemo<Built | null>(() => {
        if (!sheet || step === 'file' || roleProblems(roles).length) return null
        return buildRows(sheet.headers, sheet.rows, sheet.rowNumbers, roles, { order: sheetOrder === 'dmy' || sheetOrder === 'mdy' ? sheetOrder : order ?? 'dmy', statuses, noStatus })
    }, [sheet, step, roles, sheetOrder, order, statuses, noStatus])

    const read = async (f: File, tab?: string) => {
        setBusy(true); setError(null)
        try {
            const body = new FormData()
            body.append('file', f)
            if (tab) body.append('tab', tab)
            const s = await getJson<Sheet>(`${URL_}/read`, { method: 'POST', body })
            setFile(f); setSheet(s); setRoles(guessRoles(s.headers, s.rows)); setPicked({}); setOrder(null)
            if (!tab) setSource(suggestSource(f.name, s.tab ?? undefined))
            else if (sheet && source === suggestSource(f.name, sheet.tab ?? undefined)) setSource(suggestSource(f.name, tab))
            setStep('columns')
        } catch (e) { setError(msg(e)) }
        finally { setBusy(false); if (input.current) input.current.value = '' }
    }

    const review = async () => {
        if (!built) return
        setBusy(true); setError(null)
        try {
            setKnown((await post<{ known: number }>({ action: 'check', people: built.people })).known)
            uploadId.current = null; nextRow.current = 0
            setDone(0); setCounts({ added: 0, merged: 0, skipped: 0 }); setStep('save')
        } catch (e) { setError(msg(e)) } finally { setBusy(false) }
    }

    const save = async () => {
        if (!built || !file) return
        setBusy(true); setError(null)
        try {
            uploadId.current ??= (await post<{ id: string }>({ action: 'start', source, fileName: file.name.slice(0, 200), assignedTo: assignedTo || null })).id
            while (nextRow.current < built.rows.length) {
                const rows = built.rows.slice(nextRow.current, nextRow.current + CHUNK)
                const r = await post<Counts>({ action: 'rows', id: uploadId.current, rows })
                nextRow.current += rows.length
                setDone(nextRow.current)
                setCounts(c => ({ added: c.added + r.added, merged: c.merged + r.merged, skipped: c.skipped + r.skipped }))
            }
            setStep('done')
        } catch (e) { setError(`${msg(e)} ${nextRow.current ? 'The rest is not saved yet: press Save again to continue.' : ''}`) }
        finally { setBusy(false); if (nextRow.current) leadsChanged() }
    }

    const undo = async (u: Pick<Past, 'id' | 'source_name'>) => {
        if (!await askConfirm({ title: `Undo the ${u.source_name} upload?`, tone: 'danger', confirmLabel: 'Undo upload', message: 'Its leads are removed from HUB. Leads somebody has already worked on, or that became a case, stay.' })) return
        setBusy(true); setError(null)
        try { await post({ action: 'undo', id: u.id }); leadsChanged(); loadPast(); if (step === 'done') setStep('file') }
        catch (e) { setError(msg(e)) } finally { setBusy(false) }
    }

    const alert = error && <p role="alert" className="text-sm text-red-600">{error}</p>
    const roleAt = (i: number, r: Role) => setRoles(rs => rs.map((x, j) => (j === i ? r : r !== 'answer' && r !== 'skip' && x === r ? 'answer' : x)))
    const newest = built?.rows[0]

    return (
        <Modal title="Upload old leads" onClose={() => { if (!busy) onClose() }} size="lg">
            {step === 'file' && (
                <div className="space-y-5">
                    <p className="text-sm text-slate-600">One sheet at a time, with any columns. In Google Sheets: File → Download → Microsoft Excel or CSV.</p>
                    <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" aria-label="Lead sheet" onChange={e => { const f = e.target.files?.[0]; if (f) void read(f) }} />
                    <button type="button" disabled={busy} onClick={() => input.current?.click()} className="w-full min-h-32 rounded-xl border-2 border-dashed border-slate-300 hover:border-[#03a9e7] flex flex-col items-center justify-center gap-2 text-sm font-semibold text-[#0369a1]">
                        {busy ? <Loader2 size={24} className="animate-spin" /> : <FileSpreadsheet size={24} />}{busy ? 'Reading the file…' : 'Choose a file'}
                        <span className="text-xs font-normal text-slate-500">Excel (.xlsx) or CSV, up to {MAX_LEAD_ROWS.toLocaleString('en-SG')} rows</span>
                    </button>
                    {alert}
                    {pastError ? <LoadFailed message="Couldn’t load earlier uploads." onRetry={loadPast} /> : !!past?.uploads.length && (
                        <section>
                            <h4 className="text-sm font-bold text-[#052d4a] mb-2">Earlier uploads</h4>
                            <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                                {past.uploads.map(u => (
                                    <li key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                                        <div className="flex-1 min-w-0">
                                            <p className={`text-sm font-semibold wrap-anywhere ${u.undone_at ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{u.source_name}</p>
                                            <p className="text-xs text-slate-500 wrap-anywhere">{[n(u.added, 'new lead'), u.merged ? `${n(u.merged, 'enquiry', 'enquiries')} added to leads you had` : '', dmy(u.created_at), u.by_name, u.file_name].filter(Boolean).join(' · ')}</p>
                                        </div>
                                        {u.undone_at ? <span className="text-xs text-slate-500">Undone</span>
                                            : <button type="button" disabled={busy} onClick={() => void undo(u)} className="min-h-11 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5"><Undo2 size={15} /> Undo</button>}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            )}

            {step === 'columns' && sheet && file && (
                <div className="space-y-6">
                    <div className="grid sm:grid-cols-2 gap-4">
                        <label className="block text-sm font-semibold text-slate-700">Source
                            <input className={`${sel} w-full mt-1.5 font-normal`} list="lead-upload-sources" maxLength={80} value={source} onChange={e => setSource(e.target.value)} />
                            <datalist id="lead-upload-sources">{past?.sources.map(s => <option key={s} value={s} />)}</datalist>
                            <span className="block text-xs font-normal text-slate-500 mt-1">Use the same name the form sends to the webhook.</span>
                        </label>
                        <label className="block text-sm font-semibold text-slate-700">Assign new leads to
                            <select className={`${sel} w-full mt-1.5 font-normal`} value={assignedTo} onChange={e => setAssignedTo(e.target.value)}>
                                <option value="">Nobody</option>
                                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        </label>
                        {sheet.tabs.length > 1 && (
                            <label className="block text-sm font-semibold text-slate-700">Tab in this file
                                <select className={`${sel} w-full mt-1.5 font-normal`} disabled={busy} value={sheet.tab ?? ''} onChange={e => void read(file, e.target.value)}>
                                    {sheet.tabs.map(t => <option key={t}>{t}</option>)}
                                </select>
                            </label>
                        )}
                    </div>

                    <section>
                        <h4 className="text-sm font-bold text-[#052d4a]">Columns</h4>
                        <p className="text-xs text-slate-500 mt-0.5 mb-2">HUB needs the mobile or the email. Everything else is kept with the lead under its own heading.</p>
                        <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                            {sheet.headers.map((h, i) => {
                                const sample = sheet.rows.find(r => r[i] != null)?.[i]
                                if (sample == null) return null
                                const main = roles[i] !== 'answer' && roles[i] !== 'skip'
                                return (
                                    <li key={i} className={`flex items-center gap-3 px-4 py-2 ${main ? 'bg-sky-50/60' : ''}`}>
                                        <div className="flex-1 min-w-0"><p className={`text-sm font-semibold truncate ${roles[i] === 'skip' ? 'text-slate-400' : 'text-slate-800'}`}>{h}</p><p className="text-xs text-slate-500 truncate">e.g. {String(sample)}</p></div>
                                        <select aria-label={`What is ${h}?`} className={`${sel} w-44 shrink-0`} value={roles[i]} onChange={e => roleAt(i, e.target.value as Role)}>
                                            {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                                        </select>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>

                    {needOrder && (
                        <fieldset className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                            <legend className="sr-only">How dates are written</legend>
                            <p className="text-sm font-semibold text-amber-900">How are the dates written in this sheet?</p>
                            <div className="flex flex-wrap gap-x-6">
                                {([['dmy', 'Day first (31/12/2025)'], ['mdy', 'Month first (12/31/2025)']] as const).map(([v, label]) => (
                                    <label key={v} className="min-h-11 flex items-center gap-2 text-sm text-amber-900"><input type="radio" name="date-order" className="w-5 h-5" checked={order === v} onChange={() => setOrder(v)} /> {label}</label>
                                ))}
                            </div>
                        </fieldset>
                    )}

                    <section>
                        <h4 className="text-sm font-bold text-[#052d4a] mb-2">Status</h4>
                        {tooManyWords ? <p className="text-sm text-slate-600">The status column has {words.length} different texts, so HUB keeps them as notes and gives every lead the status below.</p>
                            : words.length > 0 && (
                                <ul className="mb-3 space-y-2">
                                    {words.map(w => (
                                        <li key={w.key} className="flex items-center gap-3">
                                            <span className="flex-1 min-w-0 text-sm text-slate-700 wrap-anywhere">“{w.word}” <span className="text-xs text-slate-500">{n(w.count, 'row')}</span></span>
                                            <Statuses label={`“${w.word}” means`} value={statuses[w.key] ?? noStatus} onChange={v => setPicked(p => ({ ...p, [w.key]: v }))} />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        <div className="flex items-center gap-3">
                            <span className="flex-1 text-sm text-slate-700">{words.length ? 'Rows without a status' : 'All these leads'}</span>
                            <Statuses label="Rows without a status" value={noStatus} onChange={setNoStatus} />
                        </div>
                        <p className="text-xs text-slate-500 mt-2">Only choose New for people you still want to call: they join your fresh leads.</p>
                    </section>

                    {problems.map(p => <p key={p} className="text-sm text-red-600">{p}</p>)}
                    {alert}
                    <div className="flex justify-between gap-3">
                        <button type="button" className={plain} disabled={busy} onClick={() => { setError(null); setStep('file') }}>Back</button>
                        <button type="button" className="btn-primary min-h-11 disabled:opacity-40" disabled={busy || !built || !built.rows.length || !source.trim() || (needOrder && !order)} onClick={() => void review()}>
                            {busy && <Loader2 size={16} className="animate-spin" />} Next <ArrowRight size={16} />
                        </button>
                    </div>
                    {built && !built.rows.length && <p className="text-sm text-red-600">No row has a mobile or email HUB can read. Check those two columns.</p>}
                </div>
            )}

            {step === 'save' && built && known != null && (
                <div className="space-y-5">
                    <dl className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm">
                        <Line label="New leads" value={built.people.length - known} strong />
                        <Line label="Already in your leads" value={known} note="They keep their status and gain this enquiry" />
                        <Line label="Rows to save" value={built.rows.length} note={built.rows.length > built.people.length ? 'Some people enquired more than once' : undefined} />
                        {built.noContact.length > 0 && <Line label="Rows left out" value={built.noContact.length} note={`No usable mobile or email. Row ${built.noContact.slice(0, 15).join(', ')}${built.noContact.length > 15 ? '…' : ''}`} />}
                        {built.noDate > 0 && <Line label="Rows without a readable date" value={built.noDate} note={built.noDate < built.rows.length ? 'They get the oldest date in the sheet' : 'They get today’s date'} />}
                    </dl>
                    {newest && (
                        <div>
                            <p className="text-sm font-bold text-[#052d4a] mb-2">The newest one, as HUB reads it</p>
                            <div className="rounded-lg bg-slate-50 border border-slate-100 px-4 py-3 text-sm">
                                <p className="font-semibold text-slate-800">{newest.name ?? 'No name given'} <span className="font-normal text-slate-500">· {source}, {dmy(newest.received_at)} · {STATUS_LABELS[newest.status]}</span></p>
                                <p className="text-slate-600 wrap-anywhere">{[newest.mobile, newest.email].filter(Boolean).join(' · ')}</p>
                                <p className="text-xs text-slate-500 mt-1 line-clamp-3 wrap-anywhere">{newest.answers.map(a => `${a.label}: ${a.value}`).join(' · ')}</p>
                            </div>
                        </div>
                    )}
                    <p className="text-xs text-slate-500">No emails are sent. Rows HUB already has are skipped, and you can undo the upload afterwards.</p>
                    {alert}
                    {(busy || done > 0) && <div><progress aria-label="Saving" className="w-full accent-[#03a9e7]" max={built.rows.length} value={done} /><p className="text-xs text-slate-500">{done.toLocaleString('en-SG')} of {n(built.rows.length, 'row')} saved</p></div>}
                    <div className="flex justify-between gap-3">
                        <button type="button" className={plain} disabled={busy || done > 0} onClick={() => { setError(null); setStep('columns') }}>Back</button>
                        <button type="button" className="btn-primary min-h-11 disabled:opacity-40" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save leads'}</button>
                    </div>
                </div>
            )}

            {step === 'done' && (
                <div className="space-y-5 text-center py-4">
                    <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
                    <div>
                        <p className="text-lg font-bold text-[#052d4a]">{n(counts.added, 'new lead')} added</p>
                        <p className="text-sm text-slate-600 mt-1">{[counts.merged ? `${n(counts.merged, 'enquiry', 'enquiries')} added to leads you had` : '', counts.skipped ? `${n(counts.skipped, 'row')} skipped, already in HUB` : ''].filter(Boolean).join(' · ')}</p>
                    </div>
                    {alert}
                    <div className="flex flex-wrap justify-center gap-3">
                        {uploadId.current && counts.added + counts.merged > 0 && <button type="button" className={plain} disabled={busy} onClick={() => void undo({ id: uploadId.current!, source_name: source })}>Undo</button>}
                        <button type="button" className={plain} disabled={busy} onClick={() => { setSheet(null); setFile(null); setStep('file'); loadPast() }}>Upload another sheet</button>
                        <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={onClose}>Done</button>
                    </div>
                </div>
            )}
        </Modal>
    )
}

function Statuses({ label, value, onChange }: { label: string; value: UploadStatus; onChange: (v: UploadStatus) => void }) {
    return <select aria-label={label} className={`${sel} w-44 sm:w-60 shrink-0`} value={value} onChange={e => onChange(e.target.value as UploadStatus)}>{UPLOAD_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select>
}

function Line({ label, value, note, strong }: { label: string; value: number; note?: string; strong?: boolean }) {
    return (
        <div className="flex items-start justify-between gap-4 px-4 py-3">
            <dt className={strong ? 'font-bold text-[#052d4a]' : 'text-slate-700'}>{label}{note && <span className="block text-xs font-normal text-slate-500 wrap-anywhere">{note}</span>}</dt>
            <dd className={`tabular-nums ${strong ? 'font-bold text-[#052d4a]' : 'font-semibold text-slate-700'}`}>{value.toLocaleString('en-SG')}</dd>
        </div>
    )
}
