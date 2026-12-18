import { NextResponse } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireCronAuth } from '@/lib/auth/requireCron'
import type { CronJobKey } from './jobs'

/** What a job reports back: its counts, plus anything that went wrong. */
export interface JobOutcome {
    summary: Record<string, unknown>
    /** Empty = the run worked. Short, readable, no client data. */
    problems: string[]
}

const KEEP_DAYS = 180
const MAX_PROBLEMS = 20

/**
 * Wraps a daily job (audit 6.3): checks the cron secret, runs it, and records
 * the run in cron_runs, so a broken job shows red on Admin Home the same day
 * instead of failing silently for weeks. A failed run also goes to Sentry.
 * The job's own JSON response is unchanged apart from `ok`.
 *
 * Recording never breaks the job: if the log write fails it's only logged.
 */
export async function runCronJob(
    request: Request,
    job: CronJobKey,
    run: () => Promise<JobOutcome>,
): Promise<NextResponse> {
    const auth = requireCronAuth(request)
    if (!auth.authorized) return auth.response

    const startedAt = new Date()
    let outcome: JobOutcome
    try {
        outcome = await run()
    } catch (err) {
        console.error(`[cron/${job}] failed`, err)
        outcome = { summary: {}, problems: [`The job stopped with an error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300)] }
    }
    const ok = outcome.problems.length === 0
    const problems = outcome.problems.slice(0, MAX_PROBLEMS)

    if (!ok) {
        Sentry.captureMessage(`Background job failed: ${job}`, { level: 'error', extra: { problems, summary: outcome.summary } })
    }
    await record(job, startedAt, ok, outcome.summary, problems)

    return NextResponse.json(
        { ok, ...outcome.summary, ...(ok ? {} : { problems }), ranAt: startedAt.toISOString() },
        { status: ok ? 200 : 502 },
    )
}

async function record(job: string, startedAt: Date, ok: boolean, summary: Record<string, unknown>, problems: string[]) {
    try {
        const db = createAdminClient()
        const { error } = await db.from('cron_runs').insert({
            job, started_at: startedAt.toISOString(), ok, summary, problems: ok ? null : problems,
        })
        if (error) throw error
        const cutoff = new Date(startedAt.getTime() - KEEP_DAYS * 86_400_000).toISOString()
        await db.from('cron_runs').delete().eq('job', job).lt('started_at', cutoff)
    } catch (err) {
        console.error(`[cron/${job}] couldn't record the run`, err)
    }
}
