'use client'

import { useState } from 'react'
import { Check, ChevronDown, Copy, Plus, Trash2, UserMinus } from 'lucide-react'
import Skeleton from '@/components/shared/Skeleton'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { ErrorBox, FIELD, Pill, day, postJson, useGet, when } from '@/components/admin/ui'

interface Person { user_id: string; name: string; email: string; active: boolean; email_alerts: boolean; granted_at: string | null; granted_by_name: string | null }
interface Source { id: string; name: string; lead_source: string; received_count: number; last_received_at: string | null }
interface Data {
    people: Person[]; candidates: { name: string; email: string }[]; webhook: { url: string; key: string }; sources: Source[]
    settings: { agentShare: number; defaultAssignee: string | null }
    leadSources: { value: string; label: string }[]
}

const btn = 'min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center gap-1.5'

/** Admin → Settings → Lead Inbox: people, the one webhook, where leads came from, commission. Every change saves at once and is audited. */
export default function LeadInboxSettings() {
    const { data, error, loading, reload } = useGet<Data>('/api/admin/lead-inbox')
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [email, setEmail] = useState('')
    const [share, setShare] = useState<string | null>(null)

    const send = async (body: Record<string, unknown>): Promise<boolean> => {
        setBusy(true); setProblem(null)
        try { await postJson('/api/admin/lead-inbox', body); reload(); return true }
        catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); return false }
        finally { setBusy(false) }
    }

    if (error && !data) return <div className="py-5"><ErrorBox message={error} /></div>
    if (loading || !data) return <div className="py-5"><Skeleton height={360} radius={10} /></div>

    const pct = +(data.settings.agentShare * 100).toFixed(2)
    const shareText = share ?? String(pct)
    const shareValue = /^\d{1,3}(\.\d{1,2})?$/.test(shareText.trim()) && Number(shareText) <= 100 ? Number(shareText) : null

    const remove = async (p: Person) => {
        if (await askConfirm({
            title: `Remove ${p.name}?`, tone: 'warn', confirmLabel: 'Remove access',
            message: 'They lose the inbox straight away. Their open leads become unassigned; cases they already converted stay with them.',
        })) await send({ action: 'remove_person', userId: p.user_id })
    }
    const saveShare = async () => {
        if (shareValue == null || shareValue === pct) return
        if (await askConfirm({ title: `Change the share to ${shareValue}%?`, tone: 'warn', confirmLabel: 'Save', message: 'Applies to leads converted from now on. Cases already converted keep the share they have.' })
            && await send({ action: 'save_settings', agentShare: shareValue / 100 })) setShare(null)
    }
    const newKey = async () => {
        if (await askConfirm({ title: 'Make a new key?', tone: 'danger', confirmLabel: 'Make new key', message: 'Every form, calculator and sheet stops sending leads until you put the new key in it. Only do this if someone else got the key.' }))
            await send({ action: 'new_key' })
    }
    const removeSource = async (c: Source) => {
        if (await askConfirm({ title: `Remove ${c.name} from this list?`, tone: 'warn', confirmLabel: 'Remove', message: 'Its leads stay in the inbox. If it sends another lead, it comes back here.' }))
            await send({ action: 'remove_source', id: c.id })
    }

    return (
        <div className="py-5 divide-y divide-slate-100 *:py-6 *:first:pt-0 *:last:pb-0">
            {(problem || error) && <ErrorBox message={problem ?? error!} />}

            <Section title="People" help="Active Premium accounts only. A new admin doesn’t get access automatically.">
                {data.people.length === 0 && <p className="text-sm text-slate-500">Nobody has access yet.</p>}
                <ul className="space-y-2">
                    {data.people.map(p => (
                        <li key={p.user_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-slate-200 px-4 py-3">
                            <div className="flex-1 min-w-55">
                                <p className="text-sm font-semibold text-slate-800">{p.name} {!p.active && <Pill tone="red">Account disabled</Pill>}</p>
                                <p className="text-xs text-slate-500">{p.email}{p.granted_at && ` · added ${day(p.granted_at)}${p.granted_by_name ? ` by ${p.granted_by_name}` : ''}`}</p>
                            </div>
                            <label className="min-h-11 flex items-center gap-2 text-sm text-slate-600">
                                <input type="checkbox" className="w-5 h-5" checked={p.email_alerts} disabled={busy} onChange={e => void send({ action: 'set_alerts', userId: p.user_id, on: e.target.checked })} /> Email each new lead
                            </label>
                            <button type="button" disabled={busy} onClick={() => void remove(p)} className="min-h-11 px-3 text-sm font-semibold text-red-600 hover:bg-red-50 rounded-lg inline-flex items-center gap-1.5"><UserMinus size={15} /> Remove</button>
                        </li>
                    ))}
                </ul>
                <form className="flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); if (email.trim() && await send({ action: 'add_person', email })) setEmail('') }}>
                    <input type="email" aria-label="Email of a Premium account" list="lead-inbox-accounts" className={`${FIELD} flex-1 min-w-55`} placeholder="Email of a Premium account" value={email} onChange={e => setEmail(e.target.value)} />
                    <datalist id="lead-inbox-accounts">{data.candidates.map(c => <option key={c.email} value={c.email}>{c.name}</option>)}</datalist>
                    <button type="submit" className={btn} disabled={busy || !email.trim()}><Plus size={16} /> Give access</button>
                </form>
                <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700">New leads go to
                    <select className={FIELD} disabled={busy} value={data.settings.defaultAssignee ?? ''} onChange={e => void send({ action: 'save_settings', defaultAssignee: e.target.value || null })}>
                        <option value="">Nobody (shared)</option>
                        {data.people.filter(p => p.active).map(p => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                    </select>
                </label>
            </Section>

            <Section title="Webhook" help="One address and one key for every form, calculator and sheet. Send a source with each lead, so HUB knows which one it came from.">
                <div className="space-y-2">
                    <CopyRow label="Address" text={data.webhook.url} />
                    <CopyRow label="Key" text={data.webhook.key} />
                </div>
                <p className="text-xs text-slate-500 max-w-2xl">Send from PHP on the server, not from JavaScript in the page: any visitor could read the key there and send fake leads.
                    {' '}<button type="button" disabled={busy} onClick={() => void newKey()} className="font-semibold text-slate-600 underline">Make a new key</button></p>
                <details className="group rounded-lg border border-slate-200">
                    <summary className="min-h-11 px-4 flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#0369a1]">What to send <ChevronDown size={16} className="group-open:rotate-180 transition-transform" /></summary>
                    <div className="px-4 pb-4 space-y-4">
                        <Code step="A POST request with JSON. Only the source and fields change." text={example(data.webhook.url, data.webhook.key)} />
                        <p className="text-xs text-slate-500 max-w-2xl">Send any fields you like; HUB shows each one with its name. Answer 200 or 201 means saved. Anything else means HUB does not have the lead, so keep it and send it again.</p>
                    </div>
                </details>
            </Section>

            <Section title="Where leads come from" help="Each source adds itself here when its first lead arrives. Lead source is what a case from it gets in HUB; a change applies to new leads.">
                {data.sources.length === 0 ? <p className="text-sm text-slate-500">Nothing yet. Send a test from one of your forms and it shows up here.</p> : (
                    <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                        {data.sources.map(c => (
                            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                                <div className="flex-1 min-w-55">
                                    <p className="text-sm font-semibold text-slate-800 wrap-anywhere">{c.name}</p>
                                    <p className="text-xs text-slate-500">{c.last_received_at ? `${c.received_count} received, last on ${when(c.last_received_at)}` : 'Nothing received through the webhook yet'}</p>
                                </div>
                                <select aria-label={`Lead source of ${c.name}`} className={FIELD} disabled={busy} value={c.lead_source} onChange={e => void send({ action: 'set_lead_source', id: c.id, leadSource: e.target.value })}>
                                    {!data.leadSources.some(s => s.value === c.lead_source) && <option value={c.lead_source}>Hidden lead source</option>}
                                    {data.leadSources.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                                </select>
                                <button type="button" aria-label={`Remove ${c.name}`} disabled={busy} onClick={() => void removeSource(c)} className="w-11 h-11 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 inline-flex items-center justify-center"><Trash2 size={16} /></button>
                            </li>
                        ))}
                    </ul>
                )}
            </Section>

            <Section title="Commission on these leads" help="The share earned by the person who closes a case that came from the inbox. 0% means the company keeps everything. Their other cases follow the normal agent’s share.">
                <div className="flex flex-wrap items-center gap-2">
                    <input aria-label="Share in percent" inputMode="decimal" className={`${FIELD} w-24 text-right ${shareValue == null ? 'border-red-400' : ''}`} value={shareText} onChange={e => setShare(e.target.value)} />
                    <span className="text-sm text-slate-600">% to the person{shareValue != null && `, ${+(100 - shareValue).toFixed(2)}% to the company`}</span>
                    {shareValue !== pct && <button type="button" className={btn} disabled={busy || shareValue == null} onClick={() => void saveShare()}>Save</button>}
                </div>
                {shareValue == null && <p className="text-xs text-red-600">Enter a number from 0 to 100.</p>}
            </Section>
        </div>
    )
}

function Section({ title, help, children }: { title: string; help: string; children: React.ReactNode }) {
    return (
        <section className="space-y-3">
            <div><h3 className="text-sm font-bold text-[#052d4a]">{title}</h3><p className="text-xs text-slate-500 mt-0.5 max-w-2xl">{help}</p></div>
            {children}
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

function CopyRow({ label, text }: { label: string; text: string }) {
    return (
        <div className="flex items-center gap-3">
            <span className="w-16 shrink-0 text-sm font-semibold text-slate-600">{label}</span>
            <code className="flex-1 min-w-0 min-h-11 rounded-lg bg-slate-100 px-3 py-3 text-xs break-all">{text}</code>
            <CopyButton text={text} what={label.toLowerCase()} />
        </div>
    )
}

function Code({ step, text }: { step: string; text: string }) {
    return (
        <div>
            <div className="flex items-center justify-between gap-3 mb-2"><p className="text-sm font-semibold text-slate-700">{step}</p><CopyButton text={text} what="code" /></div>
            <pre className="rounded-lg bg-[#052d4a] text-slate-100 text-xs p-4 overflow-x-auto">{text}</pre>
        </div>
    )
}
