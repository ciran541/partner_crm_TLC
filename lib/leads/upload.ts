/**
 * Upload old lead sheets: one sheet = one source. HUB only has to recognise who the
 * person is, when they enquired and what became of them; EVERY other column is kept
 * under its own heading, exactly like the webhook does, so sheets with completely
 * different columns need no setup. Rules only, no AI: client data never leaves HUB.
 *
 * Pure (runs in the browser), tested in __tests__/upload.test.ts with the headings
 * of TLC's own sheets.
 */

import { normaliseHeader } from '@/lib/insurance/columnMatch'
import { normaliseMobile } from '@/lib/insurance/caseIntake'
import { EMAIL_RE, FIELD_NAMES, MAX_ANSWERS, VALUE_MAX, pretty } from '@/lib/leads/payload'
import { SETTABLE_STATUSES, STATUS_LABELS, leadMobileKey, type LeadAnswer, type SettableStatus } from '@/lib/leads/leads'
import { believable, dateOrder, ONE_DAY, readClock, readWhen, type DateOrder } from '@/lib/leads/when'

export type LeadCell = string | number | null
export const MAX_LEAD_ROWS = 5000
/** Rows per request: small enough to be quick, and safe to send again. */
export const CHUNK = 200

export const ROLES = ['name', 'first_name', 'last_name', 'mobile', 'email', 'date', 'time', 'status', 'answer', 'skip'] as const
export type Role = (typeof ROLES)[number]
export const ROLE_LABELS: Record<Role, string> = {
    name: 'Name', first_name: 'First name', last_name: 'Last name', mobile: 'Mobile', email: 'Email',
    date: 'Enquiry date', time: 'Enquiry time', status: 'Status', answer: 'Keep as an answer', skip: 'Leave out',
}

/** What an old lead can become: anything but a case. */
export const UPLOAD_STATUSES = SETTABLE_STATUSES
export type UploadStatus = SettableStatus

const HEADINGS: [Role, string[]][] = [
    ['name', FIELD_NAMES.name], ['first_name', FIELD_NAMES.first], ['last_name', FIELD_NAMES.last],
    ['mobile', FIELD_NAMES.mobile], ['email', FIELD_NAMES.email],
    ['date', [...FIELD_NAMES.time, 'enquiry date', 'inquiry date', 'lead date', 'date', 'date time', 'created at', 'created', 'submitted']],
    ['time', ['enquiry time', 'inquiry time', 'enquirytime', 'time']],
    ['status', ['status', 'lead status', 'call status', 'outcome']],
]

const text = (c: LeadCell | undefined) => (c == null ? '' : String(c).trim())
const heading = (h: string) => normaliseHeader(h.replace(/([a-z0-9])([A-Z])/g, '$1 $2'))

/** What each column is. Each role is used once; an empty column is left out. */
export function guessRoles(headers: string[], rows: LeadCell[][]): Role[] {
    const used = new Set<Role>()
    return headers.map((h, i) => {
        if (rows.every(r => !text(r[i]))) return 'skip'
        const role = HEADINGS.find(([r, names]) => !used.has(r) && names.includes(heading(h)))?.[0]
        if (!role) return 'answer'
        used.add(role)
        return role
    })
}

/** What must be put right before going on. */
export function roleProblems(roles: Role[]): string[] {
    const out: string[] = []
    if (!roles.includes('mobile') && !roles.includes('email')) out.push('Choose which column has the mobile or the email.')
    for (const r of ROLES) if (r !== 'answer' && r !== 'skip' && roles.filter(x => x === r).length > 1) out.push(`“${ROLE_LABELS[r]}” is chosen for more than one column.`)
    if (roles.includes('time') && !roles.includes('date')) out.push('Choose which column has the enquiry date.')
    return out
}

const column = (rows: LeadCell[][], roles: Role[], role: Role) => {
    const i = roles.indexOf(role)
    return i < 0 ? [] : rows.map(r => text(r[i])).filter(Boolean)
}

/** 'dmy' / 'mdy' when the sheet proves it, null when the person has to say, 'none' when it doesn't matter. */
export const sheetDateOrder = (rows: LeadCell[][], roles: Role[]) => dateOrder(column(rows, roles, 'date'))

/** The words in the status column, most used first. */
export function statusWords(rows: LeadCell[][], roles: Role[]): { key: string; word: string; count: number }[] {
    const m = new Map<string, { key: string; word: string; count: number }>()
    for (const w of column(rows, roles, 'status')) {
        const key = w.toLowerCase()
        const x = m.get(key)
        if (x) x.count++
        else m.set(key, { key, word: w, count: 1 })
    }
    return [...m.values()].sort((a, b) => b.count - a.count)
}
/** More different words than this is notes, not a status. */
export const MAX_STATUS_WORDS = 40

/** First guess of what a status word means; null = follow the "no status" choice. The person confirms each one. */
export function guessStatus(word: string): UploadStatus | null {
    const plain = normaliseHeader(word).replace('compeitor', 'competitor')
    const same = SETTABLE_STATUSES.find(s => normaliseHeader(STATUS_LABELS[s]) === plain)
    if (same) return same
    const w = ` ${plain} `
    const has = (...xs: string[]) => xs.some(x => w.includes(` ${x} `))
    if (has('duplicate', 'dup')) return 'duplicate'
    if (has('junk', 'spam', 'test', 'testing', 'fake', 'invalid')) return 'fake'
    if (has('not qualified', 'unqualified')) return 'not_qualified'
    if (has('not eligible', 'ineligible')) return 'lost_not_eligible'
    if (has('reprice', 'repriced', 'repricing')) return 'lost_reprice'
    if (has('competitor')) return 'lost_competitor'
    if (has('uncontactable', 'unreachable', 'wrong number')) return 'lost_uncontactable'
    if (has('not interested', 'not keen', 'no interest', 'rejected', 'lost', 'drop', 'dropped', 'unsubscribe', 'do not call')) return 'lost_not_interested'
    if (has('won', 'disbursed')) return 'closed_won'
    if (has('new', 'pending', 'not called', 'not contacted', 'to call', 'uncontacted', 'open')) return 'new'
    if (has('called', 'contacted', 'no answer', 'no reply', 'no response', 'follow up', 'following up', 'kiv', 'whatsapp', 'whatsapped', 'messaged', 'emailed', 'spoke', 'interested', 'in progress')) return 'contacted'
    return null
}

export interface UploadRow {
    name: string | null
    mobile: string | null
    email: string | null
    status: UploadStatus
    received_at: string
    precision: 'time' | 'day' | 'none'
    answers: LeadAnswer[]
}

export interface BuildOptions {
    order: DateOrder
    /** status word (lower case) → what it means */
    statuses: Record<string, UploadStatus>
    noStatus: UploadStatus
}

export interface Built {
    /** Newest first (lead_import relies on it: a person's latest row wins). */
    rows: UploadRow[]
    /** Sheet row numbers with neither a usable mobile nor an email. */
    noContact: number[]
    /** Rows whose date is missing or unreadable. */
    noDate: number
    /** Different people, as lead_known() takes them. */
    people: { k: string | null; e: string | null }[]
}

export function buildRows(headers: string[], cells: LeadCell[][], rowNumbers: number[], roles: Role[], o: BuildOptions, now: number = Date.now()): Built {
    const noContact: number[] = []
    const found: (Omit<UploadRow, 'received_at'> & { ms: number | null })[] = []

    cells.forEach((row, n) => {
        const of = (r: Role) => { const i = roles.indexOf(r); return i < 0 ? '' : text(row[i]) }
        const rawMobile = of('mobile'), rawEmail = of('email'), rawDate = of('date'), rawTime = of('time')
        const mobile = leadMobileKey(rawMobile) ? normaliseMobile(rawMobile) : null
        const email = EMAIL_RE.test(rawEmail) && rawEmail.length <= 200 ? rawEmail.toLowerCase() : null
        if (!mobile && !email) { noContact.push(rowNumbers[n] ?? n + 2); return }

        let when = readWhen(rawDate, o.order)
        // A time cell can also arrive as a fraction of a day.
        const clock = rawTime ? (/^0?\.\d+$/.test(rawTime) ? Math.round(Number(rawTime) * 86_400) * 1000 : readClock(rawTime)) : null
        if (when?.precision === 'day' && clock != null) when = { ms: when.ms + clock, precision: 'time' }
        if (when && !believable(when.ms, now, ONE_DAY)) when = null

        // Every other column, plus anything HUB couldn't use, stays readable.
        const answers: LeadAnswer[] = []
        headers.forEach((h, i) => {
            const v = text(row[i])
            if (!v) return
            const r = roles[i]
            const keep = r === 'answer' || r === 'status'
                || (r === 'mobile' && !mobile) || (r === 'email' && !email) || (r === 'date' && !when)
                || (r === 'time' && !(when && clock != null))
            if (keep && answers.length < MAX_ANSWERS) answers.push({ label: pretty(h), value: v.slice(0, VALUE_MAX) })
        })
        const name = (of('name') || [of('first_name'), of('last_name')].filter(Boolean).join(' ')).slice(0, 120)
        found.push({
            name: name || null, mobile, email, answers,
            status: o.statuses[of('status').toLowerCase()] ?? o.noStatus,
            ms: when ? Math.min(when.ms, now) : null, precision: when?.precision ?? 'none',
        })
    })

    // An undated row takes the sheet's oldest date, so it never looks like a fresh lead.
    const dated = found.flatMap(r => (r.ms == null ? [] : [r.ms]))
    const oldest = dated.length ? dated.reduce((a, b) => Math.min(a, b)) : now
    const rows = found.map(({ ms, ...r }) => ({ r, ms: ms ?? oldest })).sort((a, b) => b.ms - a.ms)
        .map(({ r, ms }) => ({ ...r, received_at: new Date(ms).toISOString() }))
    return { rows, noContact, noDate: found.length - dated.length, people: distinctPeople(rows) }
}

/** Same rule as the database: one person per mobile; an email joins two rows only when one has no mobile. */
function distinctPeople(rows: UploadRow[]): { k: string | null; e: string | null }[] {
    const byKey = new Map<string, { k: string | null; e: string | null }>()
    const emails = new Set<string>()
    for (const r of rows) {
        const k = leadMobileKey(r.mobile)
        if (!k) continue
        const p = byKey.get(k)
        if (!p) byKey.set(k, { k, e: r.email })
        else p.e ??= r.email
        if (r.email) emails.add(r.email)
    }
    const out = [...byKey.values()]
    for (const r of rows) {
        if (r.mobile || !r.email || emails.has(r.email)) continue
        emails.add(r.email)
        out.push({ k: null, e: r.email })
    }
    return out
}

/** "Decoupling calculator - Sheet1.csv" → "Decoupling calculator". A tab with a real name beats the file's. */
export function suggestSource(fileName: string, tab: string | undefined): string {
    const plain = (s: string) => /^(sheet|form responses|responses|data|leads?)\s*\d*$/i.test(s.trim())
    if (tab && !plain(tab)) return tab.trim().slice(0, 80)
    const [file, ...rest] = fileName.replace(/\.(csv|xlsx|txt)$/i, '').replace(/\s*\(\d+\)$/, '').split(' - ')
    const last = rest.join(' - ')
    return (last && !plain(last) ? last : file).trim().slice(0, 80)
}
