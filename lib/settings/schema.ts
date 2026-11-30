/**
 * Company settings: business rules an admin changes without a code release
 * (agreed 2026-11-30). The ONE definition of every key, its default, its limits
 * and its admin label; the admin page, the API validation, the audit wording and
 * the defaults all come from here. Pure: safe on client and server.
 *
 * Stored per company in org_settings.settings (20261220000000_org_settings.sql),
 * using these exact keys. SQL that applies a setting reads the same key and falls
 * back to the same default, so add a SQL twin when a rule is enforced in the DB.
 *
 * Money settings (commissionRate, agentShare, correctionFee, Phase B): a change
 * applies to cases that close AFTER it. Each case keeps the terms it closed on
 * (cases.commission_rate / agent_share, migration 20261222000000), so past
 * earnings and payouts never move. Open cases' potential revenue follows the
 * current settings. See lib/insurance/commission.ts (caseTerms).
 * The bank list is not here either: banks are shared reference data in the
 * `banks` table, managed via /api/admin/banks.
 */

import { AUTO_REMARKS, LOCKIN_LEAD_MONTHS, LOCKIN_LIMIT_MONTHS } from '@/lib/insurance/followUps'
import { SORA_STALE_AFTER_DAYS } from '@/lib/insurance/rateSchedule'
import { COMMISSION_RATE, AGENT_SHARE } from '@/lib/property/commission'
import { CORRECTION_FEE } from '@/lib/insurance/commission'
import { DEFAULT_SUBMISSION, bankKeyLabel, type BankSubmissionMode, type SubmissionSettings } from '@/lib/insurance/bankSubmission'
import { PIPELINE_STAGES, stageLabel } from '@/lib/insurance/stages'
import { LEAD_SOURCES, REQUIRED_SOURCES, type LeadSourceInfo } from '@/lib/insurance/leadSources'
import {
    DEFAULT_COMPANY_NAME, DEFAULT_REMINDER_TEMPLATE, REMINDER_LIMITS, unknownPlaceholders, type ReminderTemplate,
} from '@/lib/email/clientLoanReminderContent'

/** TLC: the company every existing user belongs to (organisations row in the migration). */
export const DEFAULT_ORG_ID = '00000000-0000-4000-8000-000000000001'

export interface LeadSourceSetting extends LeadSourceInfo { active: boolean }

export interface OrgSettings {
    /** Pre-filled follow-up remark per stage; '' = none. */
    followUpRemarks: Record<string, string>
    /** Closed Won / Inactive follow-up can't be later than this many months before lock-in ends. */
    lockInLimitMonths: number
    /** Default follow-up: this many months before lock-in ends. */
    lockInLeadMonths: number
    /** Warn about SORA older than this many days. */
    soraStaleAfterDays: number
    /** Lead sources in display order (see lib/insurance/leadSources.ts for the rules). */
    leadSources: LeadSourceSetting[]
    /** Name clients see: email sender, client emails and presentations. */
    companyName: string
    /** The client reminder email (lib/email/clientLoanReminderContent.ts). */
    reminderEmail: ReminderTemplate
    /** Bank commission as a fraction of the loan (0.0015 = 0.15%), for cases closing from now on. */
    commissionRate: number
    /** Agent's share of the commission (0.9 = 90%), for cases closing from now on. */
    agentShare: number
    /** Charged on a correction an admin records from now on (dollars). */
    correctionFee: number
    /** Which banks take a digital application + the digital submission steps (lib/insurance/bankSubmission.ts). */
    submission: SubmissionSettings
}

export const REMARK_MAX = 120
export const SOURCE_LABEL_MAX = 40
export const SOURCE_INCLUDES_MAX = 120
export const SOURCES_MAX = 30
export const COMPANY_NAME_MAX = 80

export const DEFAULT_SETTINGS: OrgSettings = {
    followUpRemarks: Object.fromEntries(PIPELINE_STAGES.map(s => [s, AUTO_REMARKS[s] ?? ''])),
    lockInLimitMonths: LOCKIN_LIMIT_MONTHS,
    lockInLeadMonths: LOCKIN_LEAD_MONTHS,
    soraStaleAfterDays: SORA_STALE_AFTER_DAYS,
    leadSources: LEAD_SOURCES.map(s => ({ value: s.value, label: s.label, includes: s.includes, active: true })),
    companyName: DEFAULT_COMPANY_NAME,
    reminderEmail: { ...DEFAULT_REMINDER_TEMPLATE },
    commissionRate: COMMISSION_RATE,
    agentShare: AGENT_SHARE,
    correctionFee: CORRECTION_FEE,
    submission: { modes: { ...DEFAULT_SUBMISSION.modes }, digitalSteps: [...DEFAULT_SUBMISSION.digitalSteps] },
}

export const SUBMISSION_MODES: { value: BankSubmissionMode; label: string; help: string }[] = [
    { value: 'digital', label: 'Digital', help: 'The banker emails the client an application link; agents get the submission checklist.' },
    { value: 'manual', label: 'Manual', help: 'Paper application; agents see the usual next steps.' },
    { value: 'tbc', label: 'Not decided', help: 'Agents see the usual next steps.' },
]
export const SUBMISSION_STEPS_MAX = 10
export const SUBMISSION_STEP_MAX = 200
const BANK_KEY_RE = /^[a-z0-9]{1,60}$/
const stepPlaceholders = (s: string) => [...s.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]).filter(k => k !== 'bank')

function parseSubmission(raw: unknown): SubmissionSettings {
    const r = isObj(raw) ? raw : {}
    const modes = { ...DEFAULT_SUBMISSION.modes }
    if (isObj(r.modes)) {
        for (const [k, v] of Object.entries(r.modes)) {
            if (BANK_KEY_RE.test(k) && SUBMISSION_MODES.some(m => m.value === v)) modes[k] = v as BankSubmissionMode
        }
    }
    const steps = Array.isArray(r.digitalSteps)
        && r.digitalSteps.length > 0 && r.digitalSteps.length <= SUBMISSION_STEPS_MAX
        && r.digitalSteps.every(s => typeof s === 'string' && s.trim() && s.length <= SUBMISSION_STEP_MAX && !stepPlaceholders(s).length)
        ? (r.digitalSteps as string[]).map(s => s.trim()) : [...DEFAULT_SUBMISSION.digitalSteps]
    return { modes, digitalSteps: steps }
}

type MoneyKey = 'commissionRate' | 'agentShare' | 'correctionFee'
export interface MoneyField {
    key: MoneyKey
    label: string
    help: string
    /** How the admin types it: a percentage of the stored fraction, or dollars. */
    unit: '%' | '$'
    /** Stored limits (fractions for %, dollars for $). */
    min: number
    max: number
    /** Stored precision: values are rounded to this many decimals. */
    decimals: number
}

export const MONEY_FIELDS: MoneyField[] = [
    { key: 'commissionRate', label: 'Bank commission rate', unit: '%', min: 0.0001, max: 0.02, decimals: 6,
        help: 'What banks pay on the loan amount. Used for potential revenue on open cases and stamped on each case when it closes.' },
    { key: 'agentShare', label: 'Agent’s share of the commission', unit: '%', min: 0, max: 1, decimals: 4,
        help: 'The part of the bank commission the agent earns; the company keeps the rest.' },
    { key: 'correctionFee', label: 'Correction fee', unit: '$', min: 0, max: 1000, decimals: 2,
        help: 'Charged when an admin has to correct a wrong submission. Fees already charged stay as they are.' },
]

const roundTo = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d

/** Stored value → how the admin sees it: "0.15%", "90%", "$50". */
export function formatMoneySetting(f: MoneyField, v: number): string {
    return f.unit === '%' ? `${+(v * 100).toFixed(Math.max(0, f.decimals - 2))}%` : `$${+v.toFixed(2)}`
}

/** What the admin typed (percent or dollars) → stored value, or null if invalid. */
export function parseMoneyInput(f: MoneyField, text: string): number | null {
    const t = text.replace(/[%$,\s]/g, '')
    if (!/^\d*\.?\d+$/.test(t)) return null
    const v = roundTo(f.unit === '%' ? Number(t) / 100 : Number(t), f.decimals)
    return v >= f.min && v <= f.max ? v : null
}

type NumberKey = 'lockInLimitMonths' | 'lockInLeadMonths' | 'soraStaleAfterDays'
interface NumberField { key: NumberKey; label: string; help: string; unit: string; min: number; max: number }

/** The number settings, in the order the admin page shows them. */
export const NUMBER_FIELDS: NumberField[] = [
    { key: 'lockInLeadMonths', label: 'Default follow-up before lock-in ends', unit: 'months', min: 0, max: 12,
        help: 'New and just-closed cases get a follow-up this many months before the lock-in ends, time to compare packages.' },
    { key: 'lockInLimitMonths', label: 'Latest follow-up before lock-in ends', unit: 'months', min: 0, max: 12,
        help: 'For Closed Won and Inactive cases, a follow-up can’t be later than this. After that, clients are usually approached elsewhere.' },
    { key: 'soraStaleAfterDays', label: 'Warn when SORA is older than', unit: 'days', min: 1, max: 30,
        help: 'Agents see a warning when the stored SORA is older than this; it usually means the daily update is failing.' },
]

export const REMINDER_FIELDS: { key: keyof ReminderTemplate; label: string; multiline: boolean }[] = [
    { key: 'subject', label: 'Subject', multiline: false },
    { key: 'heading', label: 'Heading', multiline: false },
    { key: 'body', label: 'Message (blank line = new paragraph)', multiline: true },
    { key: 'footer', label: 'Small print', multiline: true },
]

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const CODE_RE = /^[a-z0-9_]{1,40}$/

/** Code for a newly added source: custom_<label>, unique within `taken`. */
export function newSourceCode(label: string, taken: Iterable<string>): string {
    const used = new Set(taken)
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'source'
    let code = `custom_${slug}`
    for (let n = 2; used.has(code); n++) code = `custom_${slug}_${n}`
    return code
}

/** Stored lead-source list → a complete, safe list (built-ins always present). */
function parseSources(raw: unknown): LeadSourceSetting[] {
    if (!Array.isArray(raw)) return DEFAULT_SETTINGS.leadSources.map(s => ({ ...s }))
    const out: LeadSourceSetting[] = []
    for (const r of raw) {
        if (!isObj(r) || typeof r.value !== 'string' || !CODE_RE.test(r.value) || out.some(s => s.value === r.value)) continue
        const builtIn = LEAD_SOURCES.find(s => s.value === r.value)
        const label = typeof r.label === 'string' && r.label.trim() && r.label.length <= SOURCE_LABEL_MAX ? r.label.trim() : builtIn?.label
        if (!label) continue
        out.push({
            value: r.value,
            label,
            includes: typeof r.includes === 'string' && r.includes.length <= SOURCE_INCLUDES_MAX ? r.includes.trim() : builtIn?.includes ?? '',
            active: REQUIRED_SOURCES.includes(r.value) ? true : r.active !== false,
        })
    }
    for (const b of LEAD_SOURCES) {
        if (!out.some(s => s.value === b.value)) out.push({ value: b.value, label: b.label, includes: b.includes, active: true })
    }
    return out
}

function parseReminder(raw: unknown): ReminderTemplate {
    const r = isObj(raw) ? raw : {}
    const out = { ...DEFAULT_REMINDER_TEMPLATE }
    for (const f of REMINDER_FIELDS) {
        const v = r[f.key]
        if (typeof v === 'string' && v.trim() && v.length <= REMINDER_LIMITS[f.key] && !unknownPlaceholders(v).length) out[f.key] = v.trim()
    }
    return out
}

/**
 * Stored JSON → complete settings. Unknown keys are dropped and anything
 * missing or invalid falls back to the default, so a bad row can never break
 * a screen.
 */
export function parseSettings(raw: unknown): OrgSettings {
    const r = isObj(raw) ? raw : {}
    const out: OrgSettings = {
        ...DEFAULT_SETTINGS,
        followUpRemarks: { ...DEFAULT_SETTINGS.followUpRemarks },
        leadSources: parseSources(r.leadSources),
        reminderEmail: parseReminder(r.reminderEmail),
    }
    for (const f of NUMBER_FIELDS) {
        const v = r[f.key]
        if (typeof v === 'number' && Number.isInteger(v) && v >= f.min && v <= f.max) out[f.key] = v
    }
    if (isObj(r.followUpRemarks)) {
        for (const stage of PIPELINE_STAGES) {
            const v = r.followUpRemarks[stage]
            if (typeof v === 'string' && v.length <= REMARK_MAX) out.followUpRemarks[stage] = v.trim()
        }
    }
    if (typeof r.companyName === 'string' && r.companyName.trim() && r.companyName.length <= COMPANY_NAME_MAX) {
        out.companyName = r.companyName.trim()
    }
    for (const f of MONEY_FIELDS) {
        const v = r[f.key]
        if (typeof v === 'number' && Number.isFinite(v) && v >= f.min && v <= f.max) out[f.key] = roundTo(v, f.decimals)
    }
    out.submission = parseSubmission(r.submission)
    return out
}

/** Validate an edited lead-source list against the current one. */
function patchSources(current: LeadSourceSetting[], raw: unknown): LeadSourceSetting[] | string {
    if (!Array.isArray(raw)) return 'Lead sources are invalid'
    if (!raw.length || raw.length > SOURCES_MAX) return `Keep between 1 and ${SOURCES_MAX} lead sources`
    const next: LeadSourceSetting[] = []
    const taken = new Set(current.map(s => s.value))
    for (const r of raw) {
        if (!isObj(r)) return 'Lead sources are invalid'
        const label = typeof r.label === 'string' ? r.label.trim() : ''
        if (!label) return 'Every lead source needs a name'
        if (label.length > SOURCE_LABEL_MAX) return `Lead source "${label.slice(0, 20)}…" is longer than ${SOURCE_LABEL_MAX} characters`
        const includes = typeof r.includes === 'string' ? r.includes.trim() : ''
        if (includes.length > SOURCE_INCLUDES_MAX) return `The description of "${label}" is longer than ${SOURCE_INCLUDES_MAX} characters`
        if (next.some(s => s.label.toLowerCase() === label.toLowerCase())) return `Two lead sources are called "${label}"`
        let value = typeof r.value === 'string' ? r.value : ''
        if (value) {
            if (!current.some(s => s.value === value)) return `Unknown lead source code: ${value}`
            if (next.some(s => s.value === value)) return `Lead source "${label}" appears twice`
        } else {
            value = newSourceCode(label, taken)
            taken.add(value)
        }
        const active = r.active !== false
        if (!active && REQUIRED_SOURCES.includes(value)) return `"${label}" can't be hidden: HUB uses it for revisits and unrecognised uploads`
        next.push({ value, label, includes, active })
    }
    const missing = current.find(s => !next.some(n => n.value === s.value))
    if (missing) return `"${missing.label}" can't be removed because cases may use it. Hide it instead.`
    return next
}

/**
 * Validate an admin's edit (a partial settings object) against `current`.
 * Returns the complete new settings, or a message naming the first problem.
 */
export function applySettingsPatch(current: OrgSettings, patch: unknown): OrgSettings | string {
    if (!isObj(patch)) return 'Nothing to save'
    const next: OrgSettings = {
        ...current,
        followUpRemarks: { ...current.followUpRemarks },
        leadSources: current.leadSources.map(s => ({ ...s })),
        reminderEmail: { ...current.reminderEmail },
    }
    const known = new Set<string>(['followUpRemarks', 'leadSources', 'companyName', 'reminderEmail', 'submission', ...NUMBER_FIELDS.map(f => f.key), ...MONEY_FIELDS.map(f => f.key)])
    for (const key of Object.keys(patch)) {
        if (!known.has(key)) return `Unknown setting: ${key}`
        const m = MONEY_FIELDS.find(x => x.key === key)
        if (m) {
            const v = patch[key]
            if (typeof v !== 'number' || !Number.isFinite(v) || v < m.min || v > m.max) {
                return `${m.label} must be between ${formatMoneySetting(m, m.min)} and ${formatMoneySetting(m, m.max)}`
            }
            next[m.key] = roundTo(v, m.decimals)
            continue
        }
        const f = NUMBER_FIELDS.find(x => x.key === key)
        if (!f) continue
        const v = patch[key]
        if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) {
            return `${f.label} must be a whole number from ${f.min} to ${f.max}`
        }
        next[f.key] = v
    }
    if ('followUpRemarks' in patch) {
        const remarks = patch.followUpRemarks
        if (!isObj(remarks)) return 'Follow-up remarks are invalid'
        for (const [stage, v] of Object.entries(remarks)) {
            if (!(PIPELINE_STAGES as string[]).includes(stage)) return `Unknown stage: ${stage}`
            if (typeof v !== 'string') return `Remark for ${stageLabel(stage)} must be text`
            if (v.trim().length > REMARK_MAX) return `Remark for ${stageLabel(stage)} is longer than ${REMARK_MAX} characters`
            next.followUpRemarks[stage] = v.trim()
        }
    }
    if ('leadSources' in patch) {
        const sources = patchSources(current.leadSources, patch.leadSources)
        if (typeof sources === 'string') return sources
        next.leadSources = sources
    }
    if ('companyName' in patch) {
        const v = typeof patch.companyName === 'string' ? patch.companyName.trim() : ''
        if (!v) return 'Company name is required'
        if (v.length > COMPANY_NAME_MAX) return `Company name is longer than ${COMPANY_NAME_MAX} characters`
        if (/[<>\r\n]/.test(v)) return 'Company name can’t contain < > or line breaks'
        next.companyName = v
    }
    if ('reminderEmail' in patch) {
        const t = patch.reminderEmail
        if (!isObj(t)) return 'Reminder email is invalid'
        for (const f of REMINDER_FIELDS) {
            if (!(f.key in t)) continue
            const v = typeof t[f.key] === 'string' ? (t[f.key] as string).trim() : ''
            if (!v) return `Reminder email: ${f.label.split(' (')[0]} can’t be empty`
            if (v.length > REMINDER_LIMITS[f.key]) return `Reminder email: ${f.label.split(' (')[0]} is longer than ${REMINDER_LIMITS[f.key]} characters`
            const bad = unknownPlaceholders(v)
            if (bad.length) return `Reminder email: unknown placeholder {${bad[0]}}`
            next.reminderEmail[f.key] = v
        }
    }
    if ('submission' in patch) {
        const t = patch.submission
        if (!isObj(t) || !isObj(t.modes) || !Array.isArray(t.digitalSteps)) return 'Bank submissions are invalid'
        const modes: Record<string, BankSubmissionMode> = {}
        for (const [k, v] of Object.entries(t.modes)) {
            if (!BANK_KEY_RE.test(k)) return `Unknown bank: ${k}`
            if (!SUBMISSION_MODES.some(m => m.value === v)) return `Choose Digital, Manual or Not decided for ${bankKeyLabel(k)}`
            modes[k] = v as BankSubmissionMode
        }
        const steps = t.digitalSteps.map(s => (typeof s === 'string' ? s.trim() : ''))
        if (!steps.length || steps.length > SUBMISSION_STEPS_MAX) return `Keep between 1 and ${SUBMISSION_STEPS_MAX} submission steps`
        if (steps.some(s => !s)) return 'A submission step is empty'
        if (steps.some(s => s.length > SUBMISSION_STEP_MAX)) return `A submission step is longer than ${SUBMISSION_STEP_MAX} characters`
        const bad = steps.flatMap(stepPlaceholders)
        if (bad.length) return `Submission steps: {${bad[0]}} isn’t a placeholder HUB knows (use {bank})`
        next.submission = { modes, digitalSteps: steps }
    }
    return next
}

export interface SettingChange { label: string; from: string; to: string }

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s)

/** What changed, in admin words, for the Audit Log. */
export function settingChanges(before: OrgSettings, after: OrgSettings): SettingChange[] {
    const out: SettingChange[] = []
    for (const f of NUMBER_FIELDS) {
        if (before[f.key] !== after[f.key]) out.push({ label: f.label, from: `${before[f.key]} ${f.unit}`, to: `${after[f.key]} ${f.unit}` })
    }
    for (const stage of PIPELINE_STAGES) {
        const a = before.followUpRemarks[stage] ?? '', b = after.followUpRemarks[stage] ?? ''
        if (a !== b) out.push({ label: `Remark for ${stageLabel(stage)}`, from: a || '(none)', to: b || '(none)' })
    }
    for (const s of after.leadSources) {
        const old = before.leadSources.find(o => o.value === s.value)
        if (!old) { out.push({ label: 'Lead source added', from: '(none)', to: s.label }); continue }
        if (old.label !== s.label) out.push({ label: 'Lead source renamed', from: old.label, to: s.label })
        if (old.includes !== s.includes) out.push({ label: `Description of ${s.label}`, from: clip(old.includes) || '(none)', to: clip(s.includes) || '(none)' })
        if (old.active !== s.active) out.push({ label: `Lead source ${s.label}`, from: old.active ? 'shown' : 'hidden', to: s.active ? 'shown' : 'hidden' })
    }
    const order = (l: LeadSourceSetting[]) => l.filter(s => before.leadSources.some(b => b.value === s.value)).map(s => s.value).join()
    if (order(before.leadSources) !== order(after.leadSources)) {
        out.push({ label: 'Lead source order', from: before.leadSources.map(s => s.label).join(', '), to: after.leadSources.map(s => s.label).join(', ') })
    }
    if (before.companyName !== after.companyName) out.push({ label: 'Company name', from: before.companyName, to: after.companyName })
    for (const f of MONEY_FIELDS) {
        if (before[f.key] !== after[f.key]) out.push({ label: f.label, from: formatMoneySetting(f, before[f.key]), to: formatMoneySetting(f, after[f.key]) })
    }
    for (const f of REMINDER_FIELDS) {
        const a = before.reminderEmail[f.key], b = after.reminderEmail[f.key]
        if (a !== b) out.push({ label: `Reminder email ${f.label.split(' (')[0].toLowerCase()}`, from: clip(a), to: clip(b) })
    }
    const modeLabel = (m?: BankSubmissionMode) => SUBMISSION_MODES.find(x => x.value === (m ?? 'tbc'))!.label
    for (const k of [...new Set([...Object.keys(before.submission.modes), ...Object.keys(after.submission.modes)])].sort()) {
        const a = before.submission.modes[k] ?? 'tbc', b = after.submission.modes[k] ?? 'tbc'
        if (a !== b) out.push({ label: `Application at ${bankKeyLabel(k)}`, from: modeLabel(a), to: modeLabel(b) })
    }
    if (before.submission.digitalSteps.join('\n') !== after.submission.digitalSteps.join('\n')) {
        out.push({ label: 'Digital submission steps', from: clip(before.submission.digitalSteps.join(' / ')), to: clip(after.submission.digitalSteps.join(' / ')) })
    }
    return out
}
