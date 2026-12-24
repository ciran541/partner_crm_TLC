'use client'

import { useState } from 'react'
import { Check, ChevronDown, Copy, Eye, EyeOff, Plus, Search, X } from 'lucide-react'
import Skeleton from '@/components/shared/Skeleton'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { ErrorBox, FIELD, Pill, postJson, useGet, when } from '@/components/admin/ui'

interface Person { user_id: string; name: string; email: string; active: boolean; }
interface Source { id: string; name: string; lead_source: string; received_count: number; last_received_at: string | null }
interface Data {
    people: Person[]; candidates: { name: string; email: string }[]; webhook: { url: string; key: string }; sources: Source[]
    settings: { agentShare: number; defaultAssignee: string | null }
    leadSources: { value: string; label: string }[]
}

const btn = 'min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center gap-1.5'

type Part = 'people' | 'assign' | 'share' | 'connect' | 'sources'

/** Admin → Settings → Lead Inbox: who can see leads, where new ones go, commission, the one webhook, sources. Every change saves at once and is audited. */
export default function LeadInboxSettings() {
    const { data, error, loading, reload } = useGet<Data>('/api/admin/lead-inbox')
    const [busy, setBusy] = useState(false)
    // Said beside the setting it is about, not at the top of the page.
    const [result, setResult] = useState<{ part: Part; problem?: string } | null>(null)
    const [adding, setAdding] = useState(false)
    const [find, setFind] = useState('')
    const [share, setShare] = useState<string | null>(null)
    const [showKey, setShowKey] = useState(false)

    const send = async (part: Part, body: Record<string, unknown>): Promise<boolean> => {
        setBusy(true); setResult(null)
        try { await postJson('/api/admin/lead-inbox', body); reload(); setResult({ part }); return true }
        catch (e) { setResult({ part, problem: e instanceof Error ? e.message : 'Could not save.' }); return false }
        finally { setBusy(false) }
    }

    if (error && !data) return <div className="py-5"><ErrorBox message={error} /></div>
    if (loading || !data) return <div className="py-5"><Skeleton height={360} radius={10} /></div>

    const pct = +(data.settings.agentShare * 100).toFixed(2)
    const shareText = share ?? String(pct)
    const shareValue = /^\d{1,3}(\.\d{1,2})?$/.test(shareText.trim()) && Number(shareText) <= 100 ? Number(shareText) : null

    const q = find.trim().toLowerCase()
    const found = data.candidates.filter(c => `${c.name} ${c.email}`.toLowerCase().includes(q))
    const add = async (c: { name: string; email: string }) => {
        if (await askConfirm({ title: `Give ${c.name} access to leads?`, confirmLabel: 'Give access', message: `${c.email} will see every lead, with the client’s contact details.` })
            && await send('people', { action: 'add_person', email: c.email })) { setAdding(false); setFind('') }
    }
    const remove = async (p: Person) => {
        if (await askConfirm({
            title: `Remove ${p.name}?`, tone: 'warn', confirmLabel: 'Remove access',
            message: 'They lose the inbox straight away. Their open leads become unassigned; cases they already converted stay with them.',
        })) await send('people', { action: 'remove_person', userId: p.user_id })
    }
    const saveShare = async () => {
        if (shareValue == null || shareValue === pct) return
        if (await askConfirm({ title: `Change the share to ${shareValue}%?`, tone: 'warn', confirmLabel: 'Save', message: 'Applies to leads converted from now on. Cases already converted keep the share they have.' })
            && await send('share', { action: 'save_settings', agentShare: shareValue / 100 })) setShare(null)
    }
    const newKey = async () => {
        if (await askConfirm({ title: 'Make a new key?', tone: 'danger', confirmLabel: 'Make new key', message: 'Every form, calculator and sheet stops sending leads until you put the new key in it. Only do this if someone else got the key.' }))
            await send('connect', { action: 'new_key' })
    }
    const removeSource = async (c: Source) => {
        if (await askConfirm({ title: `Remove ${c.name} from this list?`, tone: 'warn', confirmLabel: 'Remove', message: 'Its leads stay in the inbox. If it sends another lead, it comes back here.' }))
            await send('sources', { action: 'remove_source', id: c.id })
    }

    const row = (part: Part) => ({ saved: result?.part === part && !result.problem, problem: result?.part === part ? result.problem : undefined })
    return (
        <div>
            {error && <div className="pt-5"><ErrorBox message={error} /></div>}

            <Row label="Who can see leads" help="Only these people see Leads in HUB. Being an admin doesn’t give access." {...row('people')}>
                <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {data.people.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">Nobody has access yet.</p>}
                    {data.people.map(p => (
                        <div key={p.user_id} className="flex items-center gap-3 pl-4 pr-1.5 py-1.5">
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-slate-800 wrap-anywhere">{p.name} {!p.active && <Pill tone="red">Account disabled</Pill>}</p>
                                <p className="text-xs text-slate-500 wrap-anywhere">{p.email}</p>
                            </div>
                            <IconButton label={`Remove ${p.name}`} disabled={busy} onClick={() => void remove(p)} />
                        </div>
                    ))}
                    {!adding ? (
                        <button type="button" onClick={() => setAdding(true)} className="w-full min-h-12 px-4 text-sm font-semibold text-[#0369a1] hover:bg-slate-50 inline-flex items-center gap-1.5"><Plus size={16} /> Add person</button>
                    ) : (
                        <div className="p-3">
                            <div className="flex items-center gap-1">
                                <div className="relative flex-1">
                                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                    <input autoFocus type="search" aria-label="Find a Premium account" className={`${FIELD} w-full pl-9`} placeholder="Name or email" value={find} onChange={e => setFind(e.target.value)} />
                                </div>
                                <button type="button" onClick={() => { setAdding(false); setFind('') }} className="min-h-11 px-3 text-sm font-semibold text-slate-500">Cancel</button>
                            </div>
                            <ul className="mt-2 max-h-60 overflow-y-auto">
                                {found.map(c => (
                                    <li key={c.email}><button type="button" disabled={busy} onClick={() => void add(c)} className="w-full min-h-11 px-3 py-1.5 rounded-lg text-left hover:bg-slate-50">
                                        <span className="block text-sm font-semibold text-slate-800">{c.name}</span><span className="block text-xs text-slate-500 wrap-anywhere">{c.email}</span>
                                    </button></li>
                                ))}
                                {found.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No active Premium account matches.</li>}
                            </ul>
                        </div>
                    )}
                </div>
            </Row>

            <Row label="Assign new leads to" help="They can still be given to someone else on the Leads page." {...row('assign')}>
                <select aria-label="Assign new leads to" className={`${FIELD} w-full max-w-xs`} disabled={busy} value={data.settings.defaultAssignee ?? ''} onChange={e => void send('assign', { action: 'save_settings', defaultAssignee: e.target.value || null })}>
                    <option value="">Nobody, decide later</option>
                    {data.people.filter(p => p.active).map(p => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                </select>
            </Row>

            <Row label="Agent’s share of commission" help="Only for cases that come from these leads. 0% means the company keeps everything." {...row('share')}>
                <div className="flex flex-wrap items-center gap-2">
                    <input aria-label="Agent’s share in percent" inputMode="decimal" className={`${FIELD} w-24 text-right ${shareValue == null ? 'border-red-400' : ''}`} value={shareText} onChange={e => setShare(e.target.value)} />
                    <span className="text-sm text-slate-600">%{shareValue != null && ` · company keeps ${+(100 - shareValue).toFixed(2)}%`}</span>
                    {shareValue !== pct && <button type="button" className={btn} disabled={busy || shareValue == null} onClick={() => void saveShare()}>Save</button>}
                </div>
                {shareValue == null && <p className="text-xs text-red-600 mt-1.5">Enter a number from 0 to 100.</p>}
            </Row>

            <Row label="Connect a form or sheet" help="The same address and key for all of them. Each one sends its own source name, so you know where a lead came from." {...row('connect')}>
                <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                    <CopyRow label="Address" text={data.webhook.url} />
                    <CopyRow label="Key" text={data.webhook.key} shown={showKey ? data.webhook.key : '•'.repeat(16)}>
                        <button type="button" aria-label={showKey ? 'Hide key' : 'Show key'} onClick={() => setShowKey(!showKey)} className={`${icon} hover:text-slate-700 hover:bg-slate-100`}>{showKey ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                    </CopyRow>
                    <details className="group">
                        <summary className="min-h-12 px-4 flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#0369a1]">How to send a lead <ChevronDown size={16} className="group-open:rotate-180 transition-transform" /></summary>
                        <div className="px-4 pb-4 space-y-3 text-sm text-slate-600">
                            <div className="flex items-center justify-between gap-3"><p>Send a POST request like this. Add any other fields you have.</p><CopyButton text={example(data.webhook.url, data.webhook.key)} what="example" /></div>
                            <pre className="rounded-lg bg-[#052d4a] text-slate-100 text-xs p-4 overflow-x-auto">{example(data.webhook.url, showKey ? data.webhook.key : 'your key')}</pre>
                            <ul className="list-disc pl-5 space-y-1">
                                <li>Send it from PHP on your server. In page JavaScript, any visitor could read the key.</li>
                                <li>200 or 201 means saved. For any other answer, keep the lead and send it again.</li>
                            </ul>
                            <button type="button" disabled={busy} onClick={() => void newKey()} className="min-h-11 text-sm font-semibold text-red-600">Someone else has the key? Make a new one</button>
                        </div>
                    </details>
                </div>
            </Row>

            <Row wide label="Sources" help="Each form or sheet adds itself here with its first lead. “Lead source” is what its cases get in HUB; a change is for new leads only." {...row('sources')}>
                {data.sources.length === 0 ? <p className="text-sm text-slate-500">None yet. Send a test from one of your forms.</p> : (
                    <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                        {data.sources.map(c => (
                            <li key={c.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 pl-4 pr-1.5 py-1.5">
                                <div className="flex-1 min-w-50">
                                    <p className="text-sm font-semibold text-slate-800 wrap-anywhere">{c.name}</p>
                                    <p className="text-xs text-slate-500">{c.last_received_at ? `${c.received_count.toLocaleString('en-SG')} received, last ${when(c.last_received_at)}` : 'Not connected yet'}</p>
                                </div>
                                <select aria-label={`Lead source of ${c.name}`} className={`${FIELD} max-sm:flex-1 sm:w-52`} disabled={busy} value={c.lead_source} onChange={e => void send('sources', { action: 'set_lead_source', id: c.id, leadSource: e.target.value })}>
                                    {!data.leadSources.some(s => s.value === c.lead_source) && <option value={c.lead_source}>Hidden lead source</option>}
                                    {data.leadSources.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                                </select>
                                <IconButton label={`Remove ${c.name}`} disabled={busy} onClick={() => void removeSource(c)} />
                            </li>
                        ))}
                    </ul>
                )}
            </Row>
        </div>
    )
}

const icon = 'w-11 h-11 shrink-0 rounded-lg text-slate-400 disabled:opacity-40 inline-flex items-center justify-center'

function IconButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
    return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`${icon} hover:text-red-600 hover:bg-red-50`}><X size={17} /></button>
}

/** Same layout as the other settings: name and help on the left, the setting on the right. */
function Row({ label, help, wide, saved, problem, children }: { label: string; help: string; wide?: boolean; saved: boolean; problem?: string; children: React.ReactNode }) {
    return (
        <section aria-label={label} className={`grid gap-x-8 gap-y-3 py-5 border-b border-slate-100 last:border-b-0 ${wide ? '' : 'md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'}`}>
            <div>
                <h3 className="text-sm font-semibold text-slate-800">{label} <span role="status" className="ml-1 text-xs text-emerald-700">{saved && <><Check size={13} className="inline" /> Saved</>}</span></h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed max-w-2xl">{help}</p>
            </div>
            <div className="min-w-0">{children}{problem && <p role="alert" className="text-sm text-red-600 mt-2">{problem}</p>}</div>
        </section>
    )
}

const example = (url: string, key: string) => `POST ${url}
Content-Type: application/json
X-Hub-Key: ${key}

{
  "source": "Refinance calculator",
  "name": "Tan Wei Ming",
  "mobile": "91234567",
  "email": "tan@example.com",
  "Loan amount": 750000,
  "Current bank": "DBS"
}`

function CopyButton({ text, what }: { text: string; what: string }) {
    const [done, setDone] = useState(false)
    const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000) } catch { setDone(false) } }
    return <button type="button" aria-label={`Copy ${what}`} className={`${btn} shrink-0`} onClick={() => void copy()}>{done ? <Check size={15} /> : <Copy size={15} />} {done ? 'Copied' : 'Copy'}</button>
}

function CopyRow({ label, text, shown = text, children }: { label: string; text: string; shown?: string; children?: React.ReactNode }) {
    return (
        <div className="flex items-center gap-2 pl-4 pr-1.5 py-1.5">
            <div className="flex-1 min-w-0"><p className="text-xs text-slate-500">{label}</p><code className="text-xs text-slate-800 break-all">{shown}</code></div>
            {children}<CopyButton text={text} what={label.toLowerCase()} />
        </div>
    )
}
