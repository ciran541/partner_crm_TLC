'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
    Settings, RotateCcw, ArrowUp, ArrowDown, Plus, Building2, Wallet, CalendarClock, Megaphone, Mail, Landmark, Percent, Check, Info, ClipboardCheck, X, Inbox,
} from 'lucide-react'
import Skeleton from '@/components/shared/Skeleton'
import LeadInboxSettings from '@/components/admin/LeadInboxSettings'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { ErrorBox, FIELD, PageTitle, useGet, when } from '@/components/admin/ui'
import {
    COMPANY_NAME_MAX, MONEY_FIELDS, NUMBER_FIELDS, REMARK_MAX, REMINDER_FIELDS, SOURCE_INCLUDES_MAX, SOURCE_LABEL_MAX, SOURCES_MAX,
    SUBMISSION_MODES, SUBMISSION_STEPS_MAX, SUBMISSION_STEP_MAX,
    formatMoneySetting, parseMoneyInput, settingChanges, type LeadSourceSetting, type MoneyField, type OrgSettings,
} from '@/lib/settings/schema'
import { digitalSubmissionActions, normalizeBankKey, type BankSubmissionMode } from '@/lib/insurance/bankSubmission'
import { calculateCommission } from '@/lib/property/commission'
import { REQUIRED_SOURCES } from '@/lib/insurance/leadSources'
import { REMINDER_LIMITS, REMINDER_PLACEHOLDERS, clientLoanReminderContent, unknownPlaceholders } from '@/lib/email/clientLoanReminderContent'
import { senderFrom } from '@/lib/email/sender'
import { setOrgSettings } from '@/lib/settings/useOrgSettings'
import { PIPELINE_STAGES, stageLabel } from '@/lib/insurance/stages'

/**
 * Admin → Settings (lib/settings/schema.ts). One section on screen at a time,
 * each with its own Save / Discard; leaving a section with unsaved changes asks
 * first. Every save confirms the exact changes and is recorded in the Audit Log.
 * Banks are shared reference data with instant saves (also audited).
 */

interface Loaded { settings: OrgSettings; defaults: OrgSettings; updatedAt: string | null }

type SectionKey = 'company' | 'money' | 'followups' | 'sources' | 'reminder' | 'submission' | 'rates' | 'banks' | 'leads'
/** Sections with their own instant saves instead of Save / Discard. */
const INSTANT: SectionKey[] = ['banks', 'leads']
type NumberKey = (typeof NUMBER_FIELDS)[number]['key']

const SECTIONS: { key: SectionKey; label: string; icon: typeof Settings; title: string; description: string; keys: (keyof OrgSettings)[] }[] = [
    { key: 'company', label: 'Company', icon: Building2, title: 'Company', description: 'How your company appears to clients.', keys: ['companyName'] },
    { key: 'money', label: 'Commission', icon: Wallet, title: 'Commission', description: 'What agents earn. Changes apply to cases that close after you save; closed cases keep the terms they closed on, so past earnings and payouts never change.', keys: ['commissionRate', 'agentShare', 'correctionFee'] },
    { key: 'followups', label: 'Follow-ups', icon: CalendarClock, title: 'Follow-ups', description: 'How follow-up dates and remarks are set for cases.', keys: ['lockInLeadMonths', 'lockInLimitMonths', 'followUpRemarks'] },
    { key: 'sources', label: 'Lead sources', icon: Megaphone, title: 'Lead sources', description: 'Where cases come from. New Case, mass upload, the case page and the Dashboard use this list, in this order.', keys: ['leadSources'] },
    { key: 'reminder', label: 'Client reminder', icon: Mail, title: 'Client reminder email', description: 'Sent once on the follow-up date to Closed Won clients who agreed to a reminder. The WhatsApp version is a Privyr template, edited in Privyr.', keys: ['reminderEmail'] },
    { key: 'submission', label: 'Bank submissions', icon: ClipboardCheck, title: 'Bank submissions', description: 'How each bank takes applications. Once an agent picks a package from a Digital bank, the steps below replace the usual next steps in the workflow.', keys: ['submission'] },
    { key: 'rates', label: 'Rates', icon: Percent, title: 'Rates', description: 'Warnings agents see on the Rates page and Step 4.', keys: ['soraStaleAfterDays'] },
    { key: 'banks', label: 'Banks', icon: Landmark, title: 'Banks', description: 'Every bank dropdown in HUB (both plans) uses this list, in this order. Changes here save straight away.', keys: [] },
    { key: 'leads', label: 'Lead Inbox', icon: Inbox, title: 'Lead Inbox', description: 'A private inbox for the company’s own leads. Only the people below can see that it exists. Changes here save straight away.', keys: [] },
]

const SAMPLE = { to: '', clientName: 'Tan Wei Ming', agentName: 'Mary Lim', agentMobile: '9123 4567', agentEmail: 'mary@example.com', bank: 'DBS', lockInEnd: '2027-03-31' }
const moneyText = (f: MoneyField, v: number) => formatMoneySetting(f, v).replace(/[%$]/g, '')
const numberTexts = (s: OrgSettings) => Object.fromEntries(NUMBER_FIELDS.map(f => [f.key, String(s[f.key])])) as Record<NumberKey, string>
const moneyTexts = (s: OrgSettings) => Object.fromEntries(MONEY_FIELDS.map(f => [f.key, moneyText(f, s[f.key])])) as Record<MoneyField['key'], string>

export default function SettingsPage() {
    const { data, error, loading } = useGet<Loaded>('/api/admin/settings')
    return (
        <div className="space-y-5">
            <PageTitle icon={Settings} title="Settings" subtitle="Rules that apply to every agent. Changes take effect within a minute and are recorded in the Audit Log." />
            {error ? <ErrorBox message={error} /> : loading || !data ? <Skeleton height={520} radius={14} /> : <SettingsScreen loaded={data} />}
        </div>
    )
}

function SettingsScreen({ loaded }: { loaded: Loaded }) {
    const { defaults } = loaded
    const [section, setSection] = useState<SectionKey>('company')
    const [saved, setSaved] = useState<OrgSettings>(loaded.settings)
    const [updatedAt, setUpdatedAt] = useState(loaded.updatedAt)
    const [draft, setDraft] = useState<OrgSettings>(loaded.settings)
    const [numText, setNumText] = useState(() => numberTexts(loaded.settings))
    const [monText, setMonText] = useState(() => moneyTexts(loaded.settings))
    const [saving, setSaving] = useState(false)
    const [saveError, setSaveError] = useState<string | null>(null)
    const [justSaved, setJustSaved] = useState(false)

    // Open on the section in the address (#commission links straight to it).
    useEffect(() => {
        const h = window.location.hash.slice(1) as SectionKey
        if (SECTIONS.some(s => s.key === h)) setSection(h)
    }, [])

    const meta = SECTIONS.find(s => s.key === section)!

    // ── Validation ──
    const numErrors = useMemo(() => Object.fromEntries(NUMBER_FIELDS.map(f => {
        const t = numText[f.key].trim(); const n = Number(t)
        return [f.key, t === '' || !Number.isInteger(n) || n < f.min || n > f.max ? `Enter a whole number from ${f.min} to ${f.max}.` : null]
    })) as Record<NumberKey, string | null>, [numText])
    const monErrors = useMemo(() => Object.fromEntries(MONEY_FIELDS.map(f =>
        [f.key, parseMoneyInput(f, monText[f.key]) == null ? `Enter a number from ${formatMoneySetting(f, f.min)} to ${formatMoneySetting(f, f.max)}.` : null],
    )) as Record<MoneyField['key'], string | null>, [monText])

    const problemIn = (key: SectionKey): string | null => {
        if (key === 'money' && Object.values(monErrors).some(Boolean)) return 'Fix the highlighted fields.'
        if ((key === 'followups' && (numErrors.lockInLeadMonths || numErrors.lockInLimitMonths)) || (key === 'rates' && numErrors.soraStaleAfterDays)) return 'Fix the highlighted fields.'
        if (key === 'company' && !draft.companyName.trim()) return 'Company name is required.'
        if (key === 'sources') {
            const labels = draft.leadSources.map(s => s.label.trim().toLowerCase())
            if (labels.some(l => !l)) return 'Every lead source needs a name.'
            if (new Set(labels).size !== labels.length) return 'Two lead sources have the same name.'
        }
        if (key === 'submission') {
            const steps = draft.submission.digitalSteps
            if (!steps.length) return 'Add at least one step.'
            if (steps.some(x => !x.trim())) return 'A step is empty.'
            const bad = steps.flatMap(x => [...x.matchAll(/\{([^{}]*)\}/g)].map(m => m[1])).filter(k => k !== 'bank')
            if (bad.length) return `{${bad[0]}} isn’t a placeholder HUB knows. Use {bank}.`
        }
        if (key === 'reminder') {
            for (const f of REMINDER_FIELDS) {
                const v = draft.reminderEmail[f.key]
                if (!v.trim()) return `${f.label.split(' (')[0]} can’t be empty.`
                const bad = unknownPlaceholders(v)
                if (bad.length) return `{${bad[0]}} isn’t a placeholder HUB knows.`
            }
        }
        return null
    }

    /** `draft` with only this section's values (the rest as saved). */
    const sectionDraft = (key: SectionKey): OrgSettings => {
        const out = { ...saved }
        for (const k of SECTIONS.find(s => s.key === key)!.keys) (out as Record<string, unknown>)[k] = draft[k]
        return out
    }
    const changesIn = (key: SectionKey) => (INSTANT.includes(key) ? [] : settingChanges(saved, sectionDraft(key)))
    const dirtyIn = (key: SectionKey) => !INSTANT.includes(key) && (changesIn(key).length > 0 || !!problemIn(key))
    const problem = problemIn(section)
    const changes = problem ? [] : changesIn(section)
    const dirty = dirtyIn(section)

    const discard = (key: SectionKey = section) => {
        const keys = SECTIONS.find(s => s.key === key)!.keys
        setDraft(d => { const out = { ...d }; for (const k of keys) (out as Record<string, unknown>)[k] = saved[k]; return out })
        setNumText(t => ({ ...t, ...Object.fromEntries(NUMBER_FIELDS.filter(f => keys.includes(f.key)).map(f => [f.key, String(saved[f.key])])) }))
        setMonText(t => ({ ...t, ...Object.fromEntries(MONEY_FIELDS.filter(f => keys.includes(f.key)).map(f => [f.key, moneyText(f, saved[f.key])])) }))
        setSaveError(null)
    }

    const go = async (key: SectionKey) => {
        if (key === section) return
        if (dirty) {
            const ok = await askConfirm({ title: 'Discard unsaved changes?', message: `You have unsaved changes in ${meta.title}.`, confirmLabel: 'Discard', tone: 'warn' })
            if (!ok) return
            discard()
        }
        setSection(key); setSaveError(null); setJustSaved(false)
        try { window.history.replaceState(null, '', `#${key}`) } catch { /* ignore */ }
    }

    const save = async () => {
        if (problem || !changes.length) return
        const ok = await askConfirm({
            title: 'Save for every agent?',
            message: (
                <div className="text-left">
                    <ul className="text-sm space-y-1 mt-1 max-h-[50vh] overflow-y-auto">
                        {changes.map((c, i) => <li key={i}><b>{c.label}</b>: {c.from} → {c.to}</li>)}
                    </ul>
                    {section === 'money' && <p className="text-sm text-amber-800 mt-3">Applies to cases that close from now on. Cases already closed, their earnings and payouts keep the terms they closed on.</p>}
                </div>
            ),
            confirmLabel: 'Save',
            tone: 'warn',
        })
        if (!ok) return
        setSaving(true); setSaveError(null)
        try {
            const patch = Object.fromEntries(meta.keys.map(k => [k, draft[k]]))
            const res = await fetch('/api/admin/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ settings: patch, expectedUpdatedAt: updatedAt }),
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(json.error || 'Could not save settings')
            const next = json.settings as OrgSettings
            setSaved(next); setDraft(next); setUpdatedAt(json.updatedAt ?? updatedAt)
            setNumText(numberTexts(next)); setMonText(moneyTexts(next))
            setOrgSettings(next)
            setJustSaved(true)
            setTimeout(() => setJustSaved(false), 3000)
        } catch (e) {
            setSaveError(e instanceof Error ? e.message : 'Could not save settings')
        } finally {
            setSaving(false)
        }
    }

    // ── Field setters ──
    const setNumber = (key: NumberKey, text: string) => {
        setNumText(t => ({ ...t, [key]: text }))
        const n = Number(text.trim())
        if (text.trim() !== '' && Number.isInteger(n)) setDraft(d => ({ ...d, [key]: n }))
    }
    const setMoney = (f: MoneyField, text: string) => {
        setMonText(t => ({ ...t, [f.key]: text }))
        const v = parseMoneyInput(f, text)
        if (v != null) setDraft(d => ({ ...d, [f.key]: v }))
    }
    const set = <K extends keyof OrgSettings>(key: K, v: OrgSettings[K]) => setDraft(d => ({ ...d, [key]: v }))

    return (
        <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)] items-start">
            {/* Section list: a column on wide screens, a scrolling strip on iPad portrait / phones */}
            <nav aria-label="Settings sections" className="lg:sticky lg:top-4">
                <ul className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible -mx-1 px-1 pb-1 lg:pb-0">
                    {SECTIONS.map(s => {
                        const Icon = s.icon
                        const active = s.key === section
                        return (
                            <li key={s.key} className="shrink-0">
                                <button type="button" onClick={() => go(s.key)} aria-current={active ? 'page' : undefined}
                                    className={`w-full min-h-11 flex items-center gap-2.5 px-3 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                                        active ? 'bg-white text-[#052d4a] shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-800 hover:bg-white/60'}`}>
                                    <Icon size={16} className={active ? 'text-[#03a9e7]' : 'text-slate-400'} />
                                    <span className="flex-1 text-left">{s.label}</span>
                                    {dirtyIn(s.key) && <span className="w-2 h-2 rounded-full bg-amber-500" aria-label="Unsaved changes" />}
                                </button>
                            </li>
                        )
                    })}
                </ul>
                {updatedAt && <p className="hidden lg:block text-xs text-slate-400 px-3 mt-4">Last changed {when(updatedAt)}.<br />The Audit Log shows who changed what.</p>}
            </nav>

            <section className="card overflow-hidden" aria-labelledby="settings-section-title">
                <header className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100">
                    <h2 id="settings-section-title" className="text-lg font-bold text-[#052d4a]">{meta.title}</h2>
                    <p className="text-sm text-slate-500 mt-1 max-w-2xl">{meta.description}</p>
                </header>

                <div className="px-5 sm:px-6">
                    {section === 'company' && (
                        <Row label="Company name" help="Shown to clients as the email sender, in client emails and on presentations." htmlFor="company-name"
                            reset={draft.companyName !== defaults.companyName ? () => set('companyName', defaults.companyName) : undefined}>
                            <input id="company-name" className={`${FIELD} w-full`} maxLength={COMPANY_NAME_MAX}
                                value={draft.companyName} onChange={e => set('companyName', e.target.value)} />
                            <p className="text-xs text-slate-500 mt-2">Emails arrive from <span className="font-medium text-slate-700">{senderFrom(draft.companyName, 'noreply@…')}</span></p>
                        </Row>
                    )}

                    {section === 'money' && (<>
                        {MONEY_FIELDS.map(f => (
                            <Row key={f.key} label={f.label} help={f.help} htmlFor={`money-${f.key}`} error={monErrors[f.key]}
                                reset={draft[f.key] !== defaults[f.key] ? () => setMoney(f, moneyText(f, defaults[f.key])) : undefined}>
                                <Affix id={`money-${f.key}`} prefix={f.unit === '$' ? '$' : undefined} suffix={f.unit === '%' ? '%' : undefined}
                                    value={monText[f.key]} invalid={!!monErrors[f.key]} onChange={t => setMoney(f, t)} />
                            </Row>
                        ))}
                        {!Object.values(monErrors).some(Boolean) && <Example rate={draft.commissionRate} share={draft.agentShare} />}
                    </>)}

                    {section === 'followups' && (<>
                        {NUMBER_FIELDS.filter(f => f.key !== 'soraStaleAfterDays').map(f => (
                            <Row key={f.key} label={f.label} help={f.help} htmlFor={`num-${f.key}`} error={numErrors[f.key]}
                                reset={draft[f.key] !== defaults[f.key] ? () => setNumber(f.key, String(defaults[f.key])) : undefined}>
                                <Affix id={`num-${f.key}`} suffix={f.unit} value={numText[f.key]} invalid={!!numErrors[f.key]} numeric onChange={t => setNumber(f.key, t)} />
                            </Row>
                        ))}
                        <Row label="Pre-filled remark for each stage" help="Filled in when an agent sets a follow-up without typing a remark. Leave a stage empty for none.">
                            <div className="space-y-2">
                                {PIPELINE_STAGES.map(stage => {
                                    const v = draft.followUpRemarks[stage] ?? ''
                                    const def = defaults.followUpRemarks[stage] ?? ''
                                    return (
                                        <div key={stage} className="grid grid-cols-[120px_minmax(0,1fr)_auto] items-center gap-2">
                                            <label htmlFor={`remark-${stage}`} className="text-sm text-slate-600">{stageLabel(stage)}</label>
                                            <input id={`remark-${stage}`} className={`${FIELD} w-full`} maxLength={REMARK_MAX} value={v} placeholder="No remark"
                                                onChange={e => set('followUpRemarks', { ...draft.followUpRemarks, [stage]: e.target.value })} />
                                            <ResetButton label={`Use the default remark for ${stageLabel(stage)}`}
                                                onClick={v !== def ? () => set('followUpRemarks', { ...draft.followUpRemarks, [stage]: def }) : undefined} />
                                        </div>
                                    )
                                })}
                            </div>
                        </Row>
                    </>)}

                    {section === 'sources' && <SourcesEditor sources={draft.leadSources} onChange={v => set('leadSources', v)} />}

                    {section === 'reminder' && (
                        <ReminderEditor value={draft.reminderEmail} defaults={defaults.reminderEmail} companyName={draft.companyName}
                            onChange={v => set('reminderEmail', v)} />
                    )}

                    {section === 'submission' && <SubmissionEditor value={draft.submission} defaults={defaults.submission} onChange={v => set('submission', v)} />}

                    {section === 'rates' && NUMBER_FIELDS.filter(f => f.key === 'soraStaleAfterDays').map(f => (
                        <Row key={f.key} label={f.label} help={f.help} htmlFor={`num-${f.key}`} error={numErrors[f.key]}
                            reset={draft[f.key] !== defaults[f.key] ? () => setNumber(f.key, String(defaults[f.key])) : undefined}>
                            <Affix id={`num-${f.key}`} suffix={f.unit} value={numText[f.key]} invalid={!!numErrors[f.key]} numeric onChange={t => setNumber(f.key, t)} />
                        </Row>
                    ))}

                    {section === 'banks' && <BanksEditor />}

                    {section === 'leads' && <LeadInboxSettings />}
                </div>

                {!INSTANT.includes(section) && (
                    <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 px-5 sm:px-6 py-3 border-t border-slate-100 bg-slate-50/95 backdrop-blur">
                        <p role="status" className={`text-sm mr-auto ${saveError ? 'text-red-600' : problem ? 'text-amber-700' : justSaved ? 'text-emerald-700' : 'text-slate-500'}`}>
                            {saveError ?? problem ?? (justSaved ? <span className="inline-flex items-center gap-1"><Check size={15} /> Saved</span>
                                : changes.length ? `${changes.length} unsaved change${changes.length === 1 ? '' : 's'}` : 'All changes saved')}
                        </p>
                        {dirty && <button type="button" onClick={() => discard()} disabled={saving} className="min-h-11 px-4 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Discard</button>}
                        <button type="button" className="btn-primary min-h-11" disabled={saving || !!problem || !changes.length} onClick={save}>
                            {saving ? 'Saving…' : 'Save changes'}
                        </button>
                    </footer>
                )}
            </section>
        </div>
    )
}

// ── Building blocks ─────────────────────────────────────────────────────────

/** One setting: name + explanation on the left, the control on the right (stacked on narrow screens). */
function Row({ label, help, htmlFor, error, reset, children }: {
    label: string; help?: ReactNode; htmlFor?: string; error?: string | null; reset?: () => void; children: ReactNode
}) {
    return (
        <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-8 gap-y-3 py-5 border-b border-slate-100 last:border-b-0">
            <div>
                <label htmlFor={htmlFor} className="text-sm font-semibold text-slate-800">{label}</label>
                {help && <p className="text-xs text-slate-500 mt-1 leading-relaxed">{help}</p>}
            </div>
            <div className="min-w-0">
                <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">{children}</div>
                    {reset && <ResetButton label={`Use the default ${label.toLowerCase()}`} onClick={reset} />}
                </div>
                {error && <p className="text-xs text-red-600 mt-1.5">{error}</p>}
            </div>
        </div>
    )
}

function ResetButton({ label, onClick }: { label: string; onClick?: () => void }) {
    if (!onClick) return <span className="w-11 shrink-0" aria-hidden />
    return (
        <button type="button" onClick={onClick} title="Use default" aria-label={label}
            className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-[#0369a1] hover:bg-slate-100">
            <RotateCcw size={15} />
        </button>
    )
}

/** Input with a fixed prefix / suffix ($, %, months, days) inside the same box. */
function Affix({ id, value, onChange, prefix, suffix, invalid, numeric }: {
    id: string; value: string; onChange: (v: string) => void; prefix?: string; suffix?: string; invalid?: boolean; numeric?: boolean
}) {
    return (
        <div className={`inline-flex items-center h-11 rounded-lg border bg-white focus-within:ring-2 ${invalid
            ? 'border-red-400 focus-within:ring-red-100' : 'border-slate-200 focus-within:border-[#03a9e7] focus-within:ring-[#03a9e7]/20'}`}>
            {prefix && <span className="pl-3 text-sm text-slate-500">{prefix}</span>}
            <input id={id} inputMode={numeric ? 'numeric' : 'decimal'} value={value} aria-invalid={invalid} onChange={e => onChange(e.target.value)}
                className="w-24 h-full px-3 text-sm text-right tabular-nums text-slate-700 bg-transparent outline-none" />
            {suffix && <span className="pr-3 text-sm text-slate-500">{suffix}</span>}
        </div>
    )
}

function Switch({ checked, onChange, label, disabled, title }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; title?: string }) {
    return (
        <button type="button" role="switch" aria-checked={checked} aria-label={label} title={title} disabled={disabled} onClick={() => onChange(!checked)}
            className="min-h-11 min-w-11 inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed">
            <span className={`relative w-10 h-6 rounded-full transition-colors ${checked ? 'bg-[#03a9e7]' : 'bg-slate-300'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
            </span>
        </button>
    )
}

function MoveButtons({ name, first, last, disabled, onMove }: { name: string; first: boolean; last: boolean; disabled?: boolean; onMove: (by: -1 | 1) => void }) {
    const cls = 'w-9 h-9 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-[#0369a1] hover:bg-slate-100 disabled:opacity-25 disabled:hover:bg-transparent'
    return (
        <div className="flex shrink-0">
            <button type="button" aria-label={`Move ${name} up`} disabled={disabled || first} onClick={() => onMove(-1)} className={cls}><ArrowUp size={15} /></button>
            <button type="button" aria-label={`Move ${name} down`} disabled={disabled || last} onClick={() => onMove(1)} className={cls}><ArrowDown size={15} /></button>
        </div>
    )
}

function Example({ rate, share }: { rate: number; share: number }) {
    const e = calculateCommission(1_000_000, rate, share)
    const money = (n: number) => `$${n.toLocaleString('en-SG', { maximumFractionDigits: 2 })}`
    return (
        <div className="my-5 rounded-xl border border-sky-100 bg-sky-50/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0369a1] mb-3">Example: a $1,000,000 loan that closes after you save</p>
            <div className="grid grid-cols-3 gap-3 text-center">
                {[['Bank pays', e.gross], ['Agent earns', e.agent], ['Company keeps', e.tlc]].map(([label, v]) => (
                    <div key={label as string} className="rounded-lg bg-white border border-sky-100 py-3">
                        <p className="text-lg font-bold text-[#052d4a] tabular-nums">{money(v as number)}</p>
                        <p className="text-xs text-slate-500">{label}</p>
                    </div>
                ))}
            </div>
        </div>
    )
}

// ── Lead sources ────────────────────────────────────────────────────────────

function SourcesEditor({ sources, onChange }: { sources: LeadSourceSetting[]; onChange: (v: LeadSourceSetting[]) => void }) {
    const update = (i: number, patch: Partial<LeadSourceSetting>) => onChange(sources.map((s, j) => (j === i ? { ...s, ...patch } : s)))
    const move = (i: number, by: -1 | 1) => {
        const list = [...sources]; const j = i + by
        if (j < 0 || j >= list.length) return
        ;[list[i], list[j]] = [list[j], list[i]]
        onChange(list)
    }
    return (
        <div className="py-5 space-y-4">
            <div className="hidden md:grid grid-cols-[72px_minmax(0,2fr)_minmax(0,3fr)_64px] gap-3 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <span>Order</span><span>Name</span><span>What it covers</span><span className="text-center">Shown</span>
            </div>
            <ul className="space-y-2">
                {sources.map((s, i) => {
                    const required = REQUIRED_SOURCES.includes(s.value)
                    const name = s.label || 'new source'
                    return (
                        <li key={s.value || `new-${i}`}
                            className={`grid grid-cols-[72px_minmax(0,1fr)_64px] md:grid-cols-[72px_minmax(0,2fr)_minmax(0,3fr)_64px] gap-x-3 gap-y-2 items-center rounded-lg border p-2 ${s.active ? 'border-slate-200 bg-white' : 'border-dashed border-slate-300 bg-slate-50'}`}>
                            <MoveButtons name={name} first={i === 0} last={i === sources.length - 1} onMove={by => move(i, by)} />
                            <input aria-label={`Name of ${name}`} className={`${FIELD} w-full`} maxLength={SOURCE_LABEL_MAX} value={s.label}
                                placeholder="Name" onChange={e => update(i, { label: e.target.value })} />
                            <div className="row-start-2 col-span-3 md:row-start-auto md:col-span-1">
                                <input aria-label={`What ${name} covers`} className={`${FIELD} w-full`} maxLength={SOURCE_INCLUDES_MAX} value={s.includes}
                                    placeholder="e.g. Facebook, Instagram" onChange={e => update(i, { includes: e.target.value })} />
                            </div>
                            <div className="flex justify-center col-start-3 row-start-1 md:col-start-auto md:row-start-auto">
                                <Switch checked={s.active} disabled={required} onChange={v => update(i, { active: v })} label={`Show ${name} for new cases`}
                                    title={required ? 'HUB uses this one for revisits and unrecognised uploads, so it can’t be hidden' : undefined} />
                            </div>
                        </li>
                    )
                })}
            </ul>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-xs text-slate-500 max-w-xl flex gap-1.5"><Info size={14} className="shrink-0 mt-px" />
                    Hidden sources aren’t offered for new cases but stay on existing ones and in the Dashboard. Sources can’t be deleted, because cases use them.</p>
                <button type="button" disabled={sources.length >= SOURCES_MAX}
                    onClick={() => onChange([...sources, { value: '', label: '', includes: '', active: true }])}
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] hover:bg-slate-50 disabled:opacity-40">
                    <Plus size={16} /> Add lead source
                </button>
            </div>
        </div>
    )
}

// ── Client reminder email ──────────────────────────────────────────────────

function ReminderEditor({ value, defaults, companyName, onChange }: {
    value: OrgSettings['reminderEmail']; defaults: OrgSettings['reminderEmail']; companyName: string; onChange: (v: OrgSettings['reminderEmail']) => void
}) {
    const preview = useMemo(() => {
        try { return clientLoanReminderContent(SAMPLE, value, companyName) } catch { return null }
    }, [value, companyName])
    return (
        <div className="py-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="space-y-4">
                {REMINDER_FIELDS.map(f => {
                    const label = f.label.split(' (')[0]
                    const v = value[f.key]
                    const bad = unknownPlaceholders(v)
                    return (
                        <div key={f.key}>
                            <div className="flex items-center justify-between gap-2 mb-1">
                                <label htmlFor={`rem-${f.key}`} className="text-sm font-semibold text-slate-800">{label}</label>
                                <span className="flex items-center gap-1 text-xs text-slate-400">
                                    {f.multiline && f.key === 'body' && 'Blank line = new paragraph'}
                                    <ResetButton label={`Use the default ${label.toLowerCase()}`} onClick={v !== defaults[f.key] ? () => onChange({ ...value, [f.key]: defaults[f.key] }) : undefined} />
                                </span>
                            </div>
                            {f.multiline
                                ? <textarea id={`rem-${f.key}`} rows={f.key === 'body' ? 10 : 3} maxLength={REMINDER_LIMITS[f.key]} value={v}
                                    onChange={e => onChange({ ...value, [f.key]: e.target.value })}
                                    className={`w-full px-3 py-2 text-sm leading-relaxed rounded-lg border bg-white text-slate-700 outline-none focus:ring-2 ${bad.length || !v.trim() ? 'border-red-400 focus:ring-red-100' : 'border-slate-200 focus:border-[#03a9e7] focus:ring-[#03a9e7]/20'}`} />
                                : <input id={`rem-${f.key}`} maxLength={REMINDER_LIMITS[f.key]} value={v}
                                    onChange={e => onChange({ ...value, [f.key]: e.target.value })}
                                    className={`${FIELD} w-full ${bad.length || !v.trim() ? 'border-red-400' : ''}`} />}
                            {bad.length > 0 && <p className="text-xs text-red-600 mt-1">{`{${bad[0]}}`} isn’t a placeholder HUB knows.</p>}
                        </div>
                    )
                })}
                <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <summary className="cursor-pointer font-semibold text-slate-700 min-h-8 flex items-center">Placeholders you can use</summary>
                    <ul className="mt-2 space-y-1">
                        {REMINDER_PLACEHOLDERS.map(p => <li key={p.key}><code className="text-[#0369a1]">{`{${p.key}}`}</code> {p.help}</li>)}
                    </ul>
                    <p className="mt-2">Keep it factual: don’t promise savings or that a review is free unless the business has approved that claim.</p>
                </details>
            </div>

            <div className="xl:sticky xl:top-4 self-start">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">Preview · sample client</p>
                <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                    <div className="px-4 py-2.5 border-b border-slate-100 text-xs text-slate-500 space-y-0.5">
                        <p><span className="text-slate-400">From</span> {senderFrom(companyName, 'noreply@…')}</p>
                        <p><span className="text-slate-400">Subject</span> <span className="font-semibold text-slate-700">{preview?.subject}</span></p>
                    </div>
                    {/* Sandboxed: renders the real email HTML, no scripts, no access to HUB. */}
                    {preview && <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="w-full h-140 block bg-slate-50" />}
                </div>
            </div>
        </div>
    )
}

// ── Bank submissions ──

function SubmissionEditor({ value, defaults, onChange }: {
    value: OrgSettings['submission']; defaults: OrgSettings['submission']; onChange: (v: OrgSettings['submission']) => void
}) {
    const { data, error, loading } = useGet<{ banks: Bank[] }>('/api/admin/banks')
    const steps = value.digitalSteps
    const setSteps = (next: string[]) => onChange({ ...value, digitalSteps: next })
    const setMode = (key: string, mode: BankSubmissionMode) => onChange({ ...value, modes: { ...value.modes, [key]: mode } })
    const move = (i: number, by: -1 | 1) => {
        const list = [...steps]; const j = i + by
        if (j < 0 || j >= list.length) return
        ;[list[i], list[j]] = [list[j], list[i]]
        setSteps(list)
    }
    const banks = (data?.banks ?? []).filter(b => b.is_active)
    const sample = banks.find(b => (value.modes[normalizeBankKey(b.name)] ?? 'tbc') === 'digital')?.name ?? 'OCBC'
    const stepsChanged = steps.join('\n') !== defaults.digitalSteps.join('\n')

    return (<>
        <Row label="How each bank takes applications" help="Digital: the banker emails the client an application link, and agents get the submission steps below. Manual and Not decided: agents see the usual next steps.">
            {error ? <ErrorBox message={error} /> : loading || !data ? <Skeleton height={240} radius={10} /> : (
                <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {banks.map(b => {
                        const key = normalizeBankKey(b.name)
                        const mode = value.modes[key] ?? 'tbc'
                        return (
                            <li key={b.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                                <span className="flex-1 min-w-35 text-sm font-semibold text-slate-700">{b.name}</span>
                                <div role="radiogroup" aria-label={`How ${b.name} takes applications`} className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
                                    {SUBMISSION_MODES.map(m => (
                                        <button key={m.value} type="button" role="radio" aria-checked={mode === m.value} title={m.help} onClick={() => setMode(key, m.value)}
                                            className={`min-h-10 px-3 text-xs font-semibold ${mode === m.value ? 'bg-[#052d4a] text-white' : 'bg-white text-slate-500 hover:bg-slate-50'}`}>
                                            {m.label}
                                        </button>
                                    ))}
                                </div>
                                <ResetButton label={`Use the default for ${b.name}`}
                                    onClick={mode !== (defaults.modes[key] ?? 'tbc') ? () => setMode(key, defaults.modes[key] ?? 'tbc') : undefined} />
                            </li>
                        )
                    })}
                </ul>
            )}
        </Row>
        <Row label="Digital submission steps" help={<>Shown to the agent in this order. <code className="text-[#0369a1]">{'{bank}'}</code> becomes the bank’s name. Rewording a step un-ticks it on cases already in submission.</>}
            reset={stepsChanged ? () => setSteps([...defaults.digitalSteps]) : undefined}>
            <ol className="space-y-2">
                {steps.map((step, i) => (
                    <li key={i} className="flex items-center gap-2">
                        <span className="w-6 text-sm font-semibold text-slate-400 text-right">{i + 1}.</span>
                        <input aria-label={`Step ${i + 1}`} className={`${FIELD} flex-1 min-w-0 ${!step.trim() ? 'border-red-400' : ''}`} maxLength={SUBMISSION_STEP_MAX}
                            value={step} onChange={e => setSteps(steps.map((x, j) => (j === i ? e.target.value : x)))} />
                        <MoveButtons name={`step ${i + 1}`} first={i === 0} last={i === steps.length - 1} onMove={by => move(i, by)} />
                        <button type="button" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 1} onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-25"><X size={15} /></button>
                    </li>
                ))}
            </ol>
            <button type="button" disabled={steps.length >= SUBMISSION_STEPS_MAX} onClick={() => setSteps([...steps, ''])}
                className="mt-3 inline-flex items-center gap-1.5 min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] hover:bg-slate-50 disabled:opacity-40">
                <Plus size={16} /> Add step
            </button>
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">What the agent sees · {sample}</p>
                <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-700">
                    {digitalSubmissionActions(sample, steps.filter(x => x.trim())).map((a, i) => <li key={i}>{a}</li>)}
                </ol>
            </div>
        </Row>
    </>)
}

// ── Banks (shared list, instant saves) ─────────────────────────────────────

interface Bank { id: string; name: string; is_active: boolean; sort_order: number; priority_banking: boolean }

function BanksEditor() {
    const { data, error, loading, reload } = useGet<{ banks: Bank[] }>('/api/admin/banks')
    const [busy, setBusy] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [newName, setNewName] = useState('')

    const call = async (method: 'POST' | 'PATCH', body: unknown) => {
        setBusy(true); setActionError(null)
        try {
            const res = await fetch('/api/admin/banks', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(json.error || 'Could not save')
            reload()
            return true
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Could not save')
            return false
        } finally {
            setBusy(false)
        }
    }
    const banks = data?.banks ?? []
    const move = (i: number, by: -1 | 1) => {
        const ids = banks.map(b => b.id); const j = i + by
        if (j < 0 || j >= ids.length) return
        ;[ids[i], ids[j]] = [ids[j], ids[i]]
        void call('PATCH', { order: ids })
    }
    const add = async () => {
        if (newName.trim() && await call('POST', { name: newName })) setNewName('')
    }

    if (error) return <div className="py-5"><ErrorBox message={error} /></div>
    if (loading || !data) return <div className="py-5"><Skeleton height={300} radius={10} /></div>
    return (
        <div className="py-5 space-y-4">
            <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
                <input aria-label="New bank name" className={`${FIELD} flex-1 min-w-50`} maxLength={60} placeholder="Add a bank, e.g. GXS Bank"
                    value={newName} onChange={e => setNewName(e.target.value)} />
                <button type="submit" disabled={busy || !newName.trim()} className="btn-primary min-h-11 inline-flex items-center gap-1.5"><Plus size={16} /> Add bank</button>
            </form>
            {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}

            <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="grid grid-cols-[72px_minmax(0,1fr)_96px_72px] gap-3 items-center px-3 py-2 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <span>Order</span><span>Bank</span><span className="text-center">Priority filter</span><span className="text-center">Shown</span>
                </div>
                <ul className="divide-y divide-slate-100">
                    {banks.map((b, i) => (
                        <li key={b.id} className={`grid grid-cols-[72px_minmax(0,1fr)_96px_72px] gap-3 items-center px-3 py-1 ${b.is_active ? '' : 'bg-slate-50'}`}>
                            <MoveButtons name={b.name} first={i === 0} last={i === banks.length - 1} disabled={busy} onMove={by => move(i, by)} />
                            <span className={`text-sm font-semibold truncate ${b.is_active ? 'text-slate-700' : 'text-slate-400'}`}>{b.name}{!b.is_active && <span className="ml-2 text-xs font-normal">hidden</span>}</span>
                            <div className="flex justify-center"><Switch checked={b.priority_banking} disabled={busy} label={`${b.name} in the Priority Banking filter`} onChange={v => call('PATCH', { id: b.id, priority_banking: v })} /></div>
                            <div className="flex justify-center"><Switch checked={b.is_active} disabled={busy} label={`Show ${b.name} in bank dropdowns`} onChange={v => call('PATCH', { id: b.id, is_active: v })} /></div>
                        </li>
                    ))}
                </ul>
            </div>
            <p className="text-xs text-slate-500 flex gap-1.5"><Info size={14} className="shrink-0 mt-px" />
                Banks can’t be renamed or deleted, because cases and rate packages store the name; hide one instead. “Priority filter” adds the bank to the Rates page’s Priority Banking filter.</p>
        </div>
    )
}
