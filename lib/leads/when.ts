/**
 * Reading a date somebody else's form or sheet wrote. A time without a zone is
 * Singapore time. Anything not clearly a date is null: never guessed.
 * Pure, tested in __tests__/upload.test.ts and payload.test.ts.
 */

export type DateOrder = 'dmy' | 'mdy'
/** `precision` 'day' = the text had no time in it. */
export interface When { ms: number; precision: 'time' | 'day' }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY = 86_400_000
const CLOCK = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)?\s*([ap]\.?m\.?)?`

/** "14:20", "2:20:05 PM", "2.20pm" → ms after midnight. */
export function readClock(t: string): number | null {
    const m = t.trim().match(new RegExp(`^${CLOCK}$`, 'i'))
    if (!m) return null
    let h = Number(m[1])
    const pm = m[4]?.toLowerCase().startsWith('p')
    if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (pm ? 12 : 0) }
    const min = Number(m[2]), s = Number(m[3] ?? 0)
    return h < 24 && min < 60 && s < 60 ? ((h * 60 + min) * 60 + s) * 1000 : null
}

function at(y: number, m: number, d: number, clock: string | undefined): When | null {
    const year = y < 100 ? 2000 + y : y
    const utc = Date.UTC(year, m - 1, d)
    const back = new Date(utc)
    if (back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null   // 31 Feb
    const c = clock?.trim() ? readClock(clock) : null
    if (clock?.trim() && c == null) return null
    return { ms: utc - 8 * 3_600_000 + (c ?? 0), precision: c == null ? 'day' : 'time' }
}

const NUMERIC = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?:(?:,\s*|\s+|T)(.+))?$/

export function readWhen(text: string, order: DateOrder = 'dmy'): When | null {
    const t = text.trim()
    if (!t) return null
    if (/^\d{10}$/.test(t)) return { ms: Number(t) * 1000, precision: 'time' }
    if (/^\d{13}$/.test(t)) return { ms: Number(t), precision: 'time' }
    // A date cell that lost its format: days since 30 Dec 1899.
    if (/^4\d{4}(\.\d+)?$/.test(t)) {
        const n = Number(t)
        return { ms: Date.UTC(1899, 11, 30) + Math.round(n * 86_400) * 1000 - 8 * 3_600_000, precision: n % 1 ? 'time' : 'day' }
    }
    // Says its own zone: ISO, or JavaScript's "Wed Dec 23 2026 09:30:00 GMT+0800 (…)".
    if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(t) || /\bGMT([+-]\d{4})?\b/.test(t)) {
        const ms = Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2').replace(/\s*\(.*\)$/, ''))
        return Number.isFinite(ms) ? { ms, precision: 'time' } : null
    }
    let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:(?:,\s*|\s+|T)(.+))?$/)
    if (m) return at(Number(m[1]), Number(m[2]), Number(m[3]), m[4])
    m = t.match(NUMERIC)
    if (m) return order === 'dmy' ? at(Number(m[3]), Number(m[2]), Number(m[1]), m[4]) : at(Number(m[3]), Number(m[1]), Number(m[2]), m[4])
    const month = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1
    const s = t.replace(/^[a-z]{3,9},?\s+(?=\d|[a-z]{3})/i, x => (/^(mon|tue|wed|thu|fri|sat|sun)/i.test(x) ? '' : x))
    m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[\s,-]+(\d{4}|\d{2})(?:(?:,\s*|\s+)(.+))?$/i)
    if (m && month(m[2])) return at(Number(m[3]), month(m[2]), Number(m[1]), m[4])
    m = s.match(/^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:(?:,\s*|\s+)(.+))?$/i)
    if (m && month(m[1])) return at(Number(m[3]), month(m[1]), Number(m[2]), m[4])
    return null
}

/** A clock that is wrong must not put an enquiry in the future or the distant past. */
export const believable = (ms: number, now: number, ahead: number) => Number.isFinite(ms) && ms >= Date.UTC(2010, 0, 1) && ms <= now + ahead

/**
 * Is 03/04/2025 the 3rd of April or March 4th? Sheets made in US settings write the
 * month first. A number above 12 settles it; null = this column can't tell us.
 * 'none' = no such dates in the column.
 */
export function dateOrder(texts: string[]): DateOrder | null | 'none' {
    let dmy = 0, mdy = 0, any = false
    for (const t of texts) {
        const m = t.trim().match(NUMERIC)
        if (!m) continue
        any = true
        if (Number(m[1]) > 12) dmy++
        if (Number(m[2]) > 12) mdy++
    }
    if (!any) return 'none'
    return dmy === mdy ? null : dmy > mdy ? 'dmy' : 'mdy'
}

export const ONE_DAY = DAY
