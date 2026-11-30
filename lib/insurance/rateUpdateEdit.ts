// The browser-safe half of the rate update (agreed 2026-11-30, IP protection):
// the types, the EDIT helpers the compare screen runs on every tick / keystroke
// (so they stay instant), and the checks before publishing. No matching rules.
//
// The matching itself — which product a banker means, feature comparison, what
// to remove, the rate-line checks — is in rateUpdate.ts and runs on the server
// only (POST /api/admin/rates/match). Client code imports from HERE, never from
// rateUpdate.ts, or the matching rules ship to the browser again.

import type { MortgagePackage, RateCategory, RateScheduleEntry } from '@/lib/types/rates'
import { PROPERTY_TYPES } from '@/lib/types/rates'
import { deriveFirstYearRate, formatRateEntry } from '@/lib/insurance/rateSchedule'
import { restrictedTo } from '@/lib/insurance/rateFilters'
import { buildLadders, issueKey, money, normFeature, type RateLadder } from '@/lib/insurance/rateLadders'

export interface ReadItem {
    action: 'offer' | 'remove'
    name: string
    category: RateCategory
    fixed_years: number | null
    lockin_years: number | null       // null = not stated
    reference: string | null
    property_type: string | null      // null = not stated
    min_loan: number | null           // null = not stated
    priority_min_loan: number | null
    restricted_to: string | null
    rates: RateScheduleEntry[]
    /** Per rate, the line it is written on (text messages only); null = not given. */
    rateLines?: (number | null)[]
    /** Index of the package in the reply: rows split from one package (HDB / Private) share it. */
    group?: number
    features: string[]
    lines: number[]                   // source lines (text messages only)
}

export interface RateRead {
    scope: 'full' | 'partial' | 'unclear'
    categories: RateCategory[]
    valid_until: string | null
    notes: string[]
    ignored: { text: string; lines: number[] }[]
    items: ReadItem[]
}

export const CATEGORIES: RateCategory[] = ['Fixed', 'Floating (Completed)', 'BUC']

export const rateOf = (e: RateScheduleEntry) => e.type === 'fixed' ? e.rate : e.spread

export type Level = 'green' | 'amber' | 'red'
export interface FieldDiff { field: string; from: string; to: string; state: 'changed' | 'same' | 'kept' | 'missing' }

export interface Proposal {
    id: string
    kind: 'change' | 'same' | 'new' | 'remove' | 'ask'
    level: Level
    item: ReadItem | null
    current: MortgagePackage | null
    proposed: MortgagePackage | null
    ladderKey: string | null
    /** For 'ask': the products this could be. */
    candidates: { key: string; label: string }[]
    diffs: FieldDiff[]
    warnings: string[]
    /** Real differences in a feature; HUB's is kept unless the admin chooses the banker's. */
    featureDiffs: FeatureDiff[]
    /** Said by the banker, not in HUB, not added. */
    mentions: string[]
    accepted: boolean
}

export interface RateAlias { banker: string; phrase: string; ladder_key: string }
/** Who last changed a package, to spot two bankers disagreeing. */
export interface RecentSource { package_id: string; banker: string; on: string }

export const phraseOf = (i: ReadItem) =>
    [i.category, i.fixed_years != null ? `${i.fixed_years}y` : '', i.reference ?? '', i.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()].filter(Boolean).join('|')

/** to = '' means the feature is removed for this package. */
export interface FeatureDiff { from: string; to: string; reason?: string; removeByDefault?: boolean }

/** The admin's own wording. A question about a line they rewrote or deleted is settled by that. */
export function setFeatures(p: Proposal, features: string[]): Proposal {
    if (!p.proposed) return p
    const proposed = { ...p.proposed, features: features.map(f => f.trim()).filter(Boolean) }
    const has = (f: string) => proposed.features.includes(f)
    const featureDiffs = p.featureDiffs.filter(d => has(d.from) || (d.to ? has(d.to) : p.proposed!.features.includes(d.from) === has(d.from)))
    const diffs = diffPackages(p.current, proposed, p.item)
    const kind = p.current ? (diffs.some(x => x.state === 'changed') ? 'change' as const : 'same' as const) : p.kind
    return { ...p, proposed, diffs, kind, featureDiffs }
}

/**
 * The admin's own figure for one year (null = thereafter), when the read was wrong.
 * A red card whose only problem was the figures becomes usable once they are fixed.
 */
export function setRate(p: Proposal, year: number | null, entry: RateScheduleEntry): Proposal {
    if (!p.proposed) return p
    const at = p.proposed.rate_schedule.findIndex(e => year == null ? e.thereafter : !e.thereafter && e.year === year)
    if (at < 0) return p
    const next: RateScheduleEntry = year == null ? { ...entry, thereafter: true, year: undefined } : { ...entry, year, thereafter: undefined }
    const rate_schedule = p.proposed.rate_schedule.map((e, i) => i === at ? next : e)
    const proposed = { ...p.proposed, rate_schedule, first_year_rate: deriveFirstYearRate(rate_schedule) }
    const diffs = diffPackages(p.current, proposed, p.item)
    const kind = p.current ? (diffs.some(x => x.state === 'changed') ? 'change' as const : 'same' as const) : p.kind
    const note = 'Rates edited by you'
    const fixed = p.level === 'red' && !packageErrors(proposed).length
    return {
        ...p, proposed, diffs, kind,
        level: fixed ? 'amber' : p.level,
        warnings: fixed ? [note] : p.warnings.includes(note) ? p.warnings : [...p.warnings, note],
    }
}

/** "Use banker's" for one difference, on every proposal that has it. */
export function applyFeatureChoice(ps: Proposal[], d: FeatureDiff, useBanker: boolean): Proposal[] {
    return ps.map(p => {
        if (!p.proposed || !p.featureDiffs.some(x => x.from === d.from && x.to === d.to)) return p
        const [out, into] = useBanker ? [d.from, d.to] : [d.to, d.from]
        const has = (f: string) => p.proposed!.features.includes(f)
        const back = (list: string[]) => {
            // A restored feature goes back where it was.
            const at = (p.current?.features ?? []).indexOf(into)
            return at < 0 ? [...list, into] : [...list.slice(0, at), into, ...list.slice(at)]
        }
        const features = has(out) ? p.proposed.features.map(f => f === out ? into : f) : has(into) || !into ? p.proposed.features : back(p.proposed.features)
        const proposed = { ...p.proposed, features: features.filter(Boolean) }
        const diffs = diffPackages(p.current, proposed, p.item)
        const kind = p.current ? (diffs.some(x => x.state === 'changed') ? 'change' as const : 'same' as const) : p.kind
        return { ...p, proposed, diffs, kind }
    })
}

/** One schedule entry as shown in a diff ("1.85% Fixed"). */
export const show = (e?: RateScheduleEntry) => e ? formatRateEntry(e).split(': ').slice(1).join(': ') : 'none'
const size = (n: number | null | undefined) => n == null ? 'none' : money(Number(n))

export function diffPackages(a: MortgagePackage | null, b: MortgagePackage, item: ReadItem | null): FieldDiff[] {
    const out: FieldDiff[] = []
    const push = (field: string, from: string, to: string, stated: boolean) =>
        out.push({ field, from, to, state: a && from !== to ? 'changed' : !stated ? (to === 'none' || to === '' ? 'missing' : 'kept') : a ? 'same' : 'changed' })
    const years = Math.max(0, ...[a, b].map(p => p?.rate_schedule.filter(e => !e.thereafter).length ?? 0))
    for (let y = 1; y <= years; y++) {
        push(`Year ${y}`, show(a?.rate_schedule.find(e => !e.thereafter && e.year === y)), show(b.rate_schedule.find(e => !e.thereafter && e.year === y)), !item || item.rates.some(r => r.year === y))
    }
    push('Thereafter', show(a?.rate_schedule.find(e => e.thereafter)), show(b.rate_schedule.find(e => e.thereafter)), !item || item.rates.some(r => r.thereafter))
    push('Lock-in', a ? `${a.lockin_years}Y` : 'none', `${b.lockin_years}Y`, !item || item.lockin_years != null)
    push('Minimum loan', size(a?.min_loan_size), size(b.min_loan_size), !item || item.min_loan != null)
    push('Property', a?.property_type ?? 'none', b.property_type, !item || item.property_type != null)
    const pa = size(a?.priority_min_loan), pb = size(b.priority_min_loan)
    if (pa !== 'none' || pb !== 'none') push('Priority minimum', pa, pb, !item || item.priority_min_loan != null)
    const ra = a ? restrictedTo(a) ?? 'Everyone' : 'none', rb = restrictedTo(b) ?? 'Everyone'
    if (ra !== rb && (a || rb !== 'Everyone')) push('Who', ra, rb, true)
    const va = a?.valid_until ?? 'none', vb = b.valid_until ?? 'none'
    if (va !== vb) push('Valid until', va, vb, true)
    const na = new Set(a?.features.map(normFeature) ?? []), nb = new Set(b.features.map(normFeature))
    const gone = a?.features.filter(f => !nb.has(normFeature(f))) ?? []
    const added = b.features.filter(f => !na.has(normFeature(f)))
    if (gone.length || added.length) out.push({ field: 'Features', from: gone.join('\n') || 'none', to: added.join('\n') || 'none', state: 'changed' })
    else out.push({ field: 'Features', from: '', to: b.features.join('\n') || 'none', state: b.features.length ? 'kept' : 'missing' })
    return out
}

export const ladderTitle = (l: RateLadder) =>
    `${l.label}${l.category === 'BUC' ? '' : l.lockinYears ? `, ${l.lockinYears}Y lock-in` : ', no lock-in'}`

/** The bank's list after the ticked proposals. Everything else stays exactly as it is. */
export function applyProposals(packages: MortgagePackage[], ps: Proposal[]): MortgagePackage[] {
    const ticked = ps.filter(p => p.accepted && p.level !== 'red' && p.kind !== 'ask')
    const gone = new Set(ticked.filter(p => p.kind === 'remove').map(p => p.current!.id))
    const changed = new Map(ticked.filter(p => p.proposed && p.current).map(p => [p.current!.id, p.proposed!]))
    return [
        ...packages.filter(p => !gone.has(p.id)).map(p => changed.get(p.id) ?? p),
        ...ticked.filter(p => p.kind === 'new').map(p => p.proposed!),
    ]
}

// ── Before publishing ───────────────────────────────────────────────────────

export interface BankChange { type: 'added' | 'changed' | 'removed' | 'confirmed'; package_id: string; label: string; diffs: FieldDiff[] }

export const packageLabel = (p: MortgagePackage) =>
    `${money(Number(p.min_loan_size))} ${p.package_name}${restrictedTo(p) ? ` (${restrictedTo(p)})` : ''}`

const CONTENT: (keyof MortgagePackage)[] = ['property_type', 'category', 'min_loan_size', 'package_name', 'lockin_years', 'rate_schedule', 'features', 'subsidies', 'remarks', 'min_loan_note', 'status', 'priority_min_loan', 'restricted_to', 'valid_until', 'product']
const sameContent = (a: MortgagePackage, b: MortgagePackage) => CONTENT.every(k =>
    JSON.stringify(canon(a[k])) === JSON.stringify(canon(b[k])))
function canon(v: unknown): unknown {
    if (v == null || v === '') return null
    if (Array.isArray(v)) return v.map(canon)
    if (typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x != null && x !== false).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)]))
    return typeof v === 'string' && v !== '' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : v
}

export function bankChanges(before: MortgagePackage[], after: MortgagePackage[]): BankChange[] {
    const old = new Map(before.map(p => [p.id, p]))
    const ids = new Set(after.map(p => p.id))
    const out: BankChange[] = []
    for (const p of after) {
        const o = old.get(p.id)
        if (!o) out.push({ type: 'added', package_id: p.id, label: packageLabel(p), diffs: diffPackages(null, p, null) })
        else if (!sameContent(o, p)) {
            const diffs = diffPackages(o, p, null).filter(d => d.state === 'changed')
            for (const k of ['package_name', 'category', 'subsidies', 'remarks', 'min_loan_note', 'status', 'product'] as const) {
                if (JSON.stringify(canon(o[k])) !== JSON.stringify(canon(p[k]))) diffs.push({ field: k.replace(/_/g, ' '), from: String(o[k] ?? 'none'), to: String(p[k] ?? 'none'), state: 'changed' })
            }
            out.push({ type: 'changed', package_id: p.id, label: packageLabel(o), diffs })
        } else if ((o.confirmed_on ?? null) !== (p.confirmed_on ?? null)) out.push({ type: 'confirmed', package_id: p.id, label: packageLabel(p), diffs: [] })
    }
    for (const p of before) if (!ids.has(p.id)) out.push({ type: 'removed', package_id: p.id, label: packageLabel(p), diffs: [] })
    return out
}

/** Warnings the new list has that the old one didn't. Warn only, never block. */
export function newWarnings(before: MortgagePackage[], after: MortgagePackage[], today: string, checkedOk = new Set<string>()): string[] {
    const list = (ps: MortgagePackage[]) => buildLadders(ps, today).flatMap(l => l.issues
        .filter(i => i.level === 'check' && !checkedOk.has(issueKey(i))).map(i => `${l.label}: ${i.text}`))
    const old = new Set(list(before))
    return [...new Set(list(after))].filter(t => !old.has(t))
}

/** Problems that must be fixed before anything is saved. Used by the screen AND the server. */
export function packageErrors(p: MortgagePackage): string[] {
    const errs: string[] = []
    if (!p.package_name?.trim()) errs.push('no name')
    if (!CATEGORIES.includes(p.category)) errs.push('unknown category')
    if (!(PROPERTY_TYPES as readonly string[]).includes(p.property_type)) errs.push('unknown property type')
    const min = Number(p.min_loan_size)
    if (!Number.isFinite(min) || min < 0) errs.push('minimum loan is not a number')
    if (p.priority_min_loan != null && !(Number(p.priority_min_loan) >= 0)) errs.push('Priority minimum is not a number')
    if (!Number.isInteger(p.lockin_years) || p.lockin_years < 0 || p.lockin_years > 10) errs.push('lock-in is not valid')
    const s = Array.isArray(p.rate_schedule) ? p.rate_schedule : []
    const years = s.filter(e => !e.thereafter)
    if (!years.length) errs.push('no yearly rate')
    if (years.some((e, i) => e.year !== i + 1)) errs.push('years are not 1, 2, 3…')
    if (s.filter(e => e.thereafter).length > 1 || s.some((e, i) => e.thereafter && i !== s.length - 1)) errs.push('thereafter must be last, once')
    for (const e of s) {
        const n = rateOf(e), at = e.thereafter ? 'thereafter' : `year ${e.year}`
        if (n == null || !Number.isFinite(n) || n < 0 || n > 20) errs.push(`${at} has no valid rate`)
        if (e.type === 'floating' && !e.reference?.trim()) errs.push(`${at} has no benchmark`)
    }
    if (p.valid_until && !/^\d{4}-\d{2}-\d{2}$/.test(p.valid_until)) errs.push('valid-until is not a date')
    return errs
}
