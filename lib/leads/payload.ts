/**
 * Reads whatever a form, calculator or ad sheet sends to the lead webhook.
 *
 * Every form has different fields and they change without telling HUB, so nothing
 * is configured per form: name, mobile and email are recognised by their label,
 * and EVERY other answer is kept with its own label. A field HUB can't use is
 * still shown to the person calling the lead; it is never dropped silently.
 *
 * Accepted shapes (JSON or form-encoded):
 *   { name, mobile, email, loan_amount: 750000, … }              flat
 *   { name, mobile, answers: { "Loan amount": 750000 } }         nested object
 *   { source: "Refinance calculator", … }                      says where it came from
 *   { field_data: [{ name: "full_name", values: ["Tan"] }] }     Meta's own shape
 *
 * Pure, tested in __tests__/payload.test.ts.
 */

import { normaliseMobile } from '@/lib/insurance/caseIntake'
import { normaliseHeader } from '@/lib/insurance/columnMatch'
import { leadMobileKey, type LeadAnswer } from '@/lib/leads/leads'

export const MAX_BODY_BYTES = 64 * 1024
export const MAX_ANSWERS = 100
const LABEL_MAX = 120
const VALUE_MAX = 2000

export interface ParsedLead {
    name: string | null
    mobile: string | null
    mobileKey: string | null
    email: string | null
    /** Which form, calculator or ad sent it, as the sender wrote it. */
    source: string | null
    answers: LeadAnswer[]
    externalId: string | null
    /** ISO time the person sent it; null = now. */
    receivedAt: string | null
}

const NAME = ['name', 'full name', 'your name', 'client name', 'customer name', 'contact name', 'contact person', 'fullname']
const FIRST = ['first name', 'firstname', 'given name', 'fname']
const LAST = ['last name', 'lastname', 'surname', 'family name', 'lname']
const MOBILE = ['mobile', 'phone', 'phone number', 'mobile number', 'mobile no', 'phone no', 'contact number', 'contact no', 'handphone', 'hp', 'tel', 'telephone', 'whatsapp', 'whatsapp number', 'contact', 'your phone', 'your mobile', 'client mobile']
const EMAIL = ['email', 'email address', 'e mail', 'your email', 'work email', 'client email']
const TIME = ['submitted at', 'submitted on', 'submission date', 'submission time', 'created time', 'timestamp', 'date submitted']
/** In order: `source` wins; the others are only used when there is no `source`. */
const SOURCE = ['source', 'lead source', 'form name']
const SOURCE_MAX = 80
const ID = ['submission id', 'lead id', 'entry id']
/** Form plumbing that means nothing to a person. Exact names only. */
const PLUMBING = new Set(['action', 'nonce', '_wpnonce', '_wp_http_referer', 'security', 'submit', 'g-recaptcha-response', 'cf-turnstile-response', 'h-captcha-response', 'recaptcha', 'recaptcha_token'])
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function text(v: unknown): string {
    if (v == null) return ''
    if (typeof v === 'boolean') return v ? 'Yes' : 'No'
    if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ')
    if (isObj(v)) return Object.entries(v).map(([k, x]) => { const t = text(x); return t && `${pretty(k)}: ${t}` }).filter(Boolean).join(', ')
    return String(v).trim()
}

/** 'loan_amount' / 'loanAmount' → 'Loan amount'. A label already written for people is left alone. */
export function pretty(key: string): string {
    const k = key.trim()
    if (/\s/.test(k)) return k.slice(0, LABEL_MAX)
    const words = k.replace(/\[\]$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').trim()
    return (words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()).slice(0, LABEL_MAX) || 'Answer'
}

/** Any accepted shape → [label, value] pairs, in order. */
function entries(body: Record<string, unknown>): [string, unknown][] {
    const out: [string, unknown][] = []
    for (const [key, v] of Object.entries(body)) {
        if (PLUMBING.has(key.toLowerCase())) continue
        const list = Array.isArray(v) && v.length > 0 && v.every(isObj) ? v as Record<string, unknown>[] : null
        const labelled = list?.map(x => [x.label ?? x.question ?? x.name, x.value ?? x.values ?? x.answer] as [unknown, unknown])
        if (labelled?.every(([l]) => typeof l === 'string' && l.trim())) out.push(...labelled as [string, unknown][])
        else if (isObj(v)) out.push(...entries(v))
        else out.push([key, v])
    }
    return out
}

/** ISO time. A time without a zone is Singapore time (that is what the website writes). */
export function parseTime(v: unknown, now: number): string | null {
    const t = text(v)
    if (!t) return null
    let ms: number
    const dmy = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
    const naive = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?)?$/)
    const p = (x: string) => x.padStart(2, '0')
    if (/^\d{10}$/.test(t)) ms = Number(t) * 1000
    else if (/^\d{13}$/.test(t)) ms = Number(t)
    else if (dmy) ms = Date.parse(`${dmy[3]}-${p(dmy[2])}-${p(dmy[1])}T${p(dmy[4] ?? '0')}:${dmy[5] ?? '00'}:${dmy[6] ?? '00'}+08:00`)
    else if (naive) ms = Date.parse(`${naive[1]}T${naive[2] ?? '00:00'}+08:00`)
    else if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(t)) ms = Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
    else return null
    // A clock that is wrong must not push a lead into the future or the distant past.
    if (!Number.isFinite(ms) || ms < Date.UTC(2010, 0, 1) || ms > now + 5 * 60_000) return null
    return new Date(Math.min(ms, now)).toISOString()
}

/** Returns null when there is nothing in the body at all. */
export function parseLead(body: unknown, now: number = Date.now()): ParsedLead | null {
    if (!isObj(body)) return null
    let name = '', first = '', last = '', mobile = '', email = ''
    let externalId: string | null = null, receivedAt: string | null = null
    const answers: LeadAnswer[] = []

    const fields = entries(body).map(([key, raw]) => ({ key, raw, value: text(raw), h: normaliseHeader(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2')) })).filter(f => f.value)
    const source = SOURCE.map(s => fields.find(f => f.h === s)).find(Boolean)

    for (const f of fields) {
        if (f === source) continue
        const { key, raw, value, h } = f
        if (!name && NAME.includes(h)) { name = value; continue }
        if (!first && FIRST.includes(h)) { first = value; continue }
        if (!last && LAST.includes(h)) { last = value; continue }
        // A "phone" that isn't a number ("call after 6") stays readable as an answer.
        if (!mobile && MOBILE.includes(h) && leadMobileKey(value)) { mobile = normaliseMobile(value); continue }
        if (!email && EMAIL.includes(h) && EMAIL_RE.test(value) && value.length <= 200) { email = value.toLowerCase(); continue }
        if (!externalId && ID.includes(h) && value.length <= 200) { externalId = value; continue }
        if (!receivedAt && TIME.includes(h)) {
            receivedAt = parseTime(raw, now)
            if (receivedAt) continue
        }
        if (answers.length < MAX_ANSWERS) answers.push({ label: pretty(key), value: value.slice(0, VALUE_MAX) })
    }

    const full = (name || [first, last].filter(Boolean).join(' ')).slice(0, 120)
    if (!full && !mobile && !email && answers.length === 0) return null
    return {
        name: full || null, mobile: mobile || null, mobileKey: leadMobileKey(mobile), email: email || null,
        source: source ? source.value.replace(/\s+/g, ' ').slice(0, SOURCE_MAX).trim() : null, answers, externalId, receivedAt,
    }
}
