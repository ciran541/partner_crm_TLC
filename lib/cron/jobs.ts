/**
 * The daily background jobs (vercel.json) and how healthy each one is.
 * Pure, so Admin Home's verdicts are tested (lib/cron/__tests__/jobs.test.ts).
 */

export const CRON_JOBS = [
    { key: 'property-reminders', label: 'Basic & Starter follow-up reminders' },
    { key: 'insurance-followups', label: 'Client reminders (Premium)' },
    { key: 'sora', label: 'SORA from MAS' },
    { key: 'news', label: 'Mortgage News' },
    { key: 'economic-calendar', label: 'Economic Calendar' },
    { key: 'bank-intelligence', label: "Banks' Insights" },
    { key: 'drive-sync', label: 'Drive document copy' },
    { key: 'official-sources', label: 'Official pages (Knowledge)' },
] as const

export type CronJobKey = (typeof CRON_JOBS)[number]['key']

/** A job that hasn't succeeded for this long has missed two daily runs. */
export const MISSED_AFTER_HOURS = 49

/** One row of cron_job_status(). */
export interface CronStatusRow {
    job: string
    last_run_at: string | null
    last_ok: boolean | null
    last_problems: string[] | null
    last_success_at: string | null
}

export type JobState = 'ok' | 'failed' | 'missed' | 'never'

export interface JobHealth {
    key: string
    label: string
    state: JobState
    lastRunAt: string | null
    lastSuccessAt: string | null
    problems: string[]
}

/**
 * failed = the latest run went wrong · missed = no success for 2 days (the job
 * isn't running at all, e.g. CRON_SECRET missing) · never = no run on record
 * yet (just deployed) · ok.
 */
export function jobHealth(rows: CronStatusRow[], now: Date = new Date()): JobHealth[] {
    const byJob = new Map(rows.map(r => [r.job, r]))
    return CRON_JOBS.map(({ key, label }) => {
        const r = byJob.get(key)
        if (!r || !r.last_run_at) {
            return { key, label, state: 'never' as const, lastRunAt: null, lastSuccessAt: null, problems: [] }
        }
        const sinceSuccess = r.last_success_at
            ? (now.getTime() - new Date(r.last_success_at).getTime()) / 3_600_000
            : Infinity
        const state: JobState = r.last_ok === false ? 'failed' : sinceSuccess > MISSED_AFTER_HOURS ? 'missed' : 'ok'
        return { key, label, state, lastRunAt: r.last_run_at, lastSuccessAt: r.last_success_at, problems: r.last_problems ?? [] }
    })
}

/** Jobs that need an admin's attention (shown red on Admin Home). */
export const needsAttention = (h: JobHealth[]) => h.filter(j => j.state === 'failed' || j.state === 'missed')
