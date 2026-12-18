/**
 * Today in Singapore time as YYYY-MM-DD: THE way to get "today" anywhere in HUB.
 *
 * Not `new Date().toISOString().slice(0, 10)`: that is UTC, and every hour
 * between midnight and 8am SGT it reports YESTERDAY (wrong "this month" on the
 * 1st, a promotion still live the morning after it closed, a reminder date one
 * day out). Vercel runs in UTC, so it never reproduces on a local SGT machine.
 * Singapore has no DST, so a fixed +8 is exact rather than an approximation.
 * (Audit X.2. Kept importable from lib/insurance/promotions for older imports.)
 */
export function todaySgt(now: Date = new Date()): string {
    return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)
}

/** A date N days from today (SGT), as YYYY-MM-DD. Negative = in the past. */
export function daysFromTodaySgt(days: number, now: Date = new Date()): string {
    return todaySgt(new Date(now.getTime() + days * 86_400_000))
}

/**
 * A payment date more than 60 days back is allowed but probably a typo (audit 1.6):
 * the payout screens show this warning under the date.
 */
export function oldPaymentDateWarning(date: string, now: Date = new Date()): string | null {
    return date !== '' && date < daysFromTodaySgt(-60, now) ? 'This date is more than 60 days ago. Check it before recording.' : null
}
