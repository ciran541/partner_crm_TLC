import { describe, expect, it } from 'vitest'
import { CRON_JOBS, jobHealth, needsAttention, type CronStatusRow } from '../jobs'
import { readFileSync } from 'fs'

const now = new Date('2026-12-14T03:00:00Z')
const row = (job: string, p: Partial<CronStatusRow>): CronStatusRow => ({
    job, last_run_at: '2026-12-14T02:00:00Z', last_ok: true, last_problems: null, last_success_at: '2026-12-14T02:00:00Z', ...p,
})
const state = (rows: CronStatusRow[], key: string) => jobHealth(rows, now).find(j => j.key === key)!

describe('jobHealth', () => {
    it('lists every job, in order, even with no runs', () => {
        const h = jobHealth([], now)
        expect(h.map(j => j.key)).toEqual(CRON_JOBS.map(j => j.key))
        expect(h.every(j => j.state === 'never')).toBe(true)
        expect(needsAttention(h)).toEqual([])
    })

    it('ok when the last run worked', () => {
        expect(state([row('sora', {})], 'sora').state).toBe('ok')
    })

    it('failed when the last run went wrong, with its problems', () => {
        const j = state([row('news', { last_ok: false, last_problems: ['News ingestion failed'], last_success_at: '2026-12-13T05:00:00Z' })], 'news')
        expect(j.state).toBe('failed')
        expect(j.problems).toEqual(['News ingestion failed'])
    })

    it('missed when nothing has worked for more than 2 days', () => {
        const old = '2026-12-12T01:00:00Z' // 50h before now
        expect(state([row('sora', { last_run_at: old, last_success_at: old })], 'sora').state).toBe('missed')
        const recent = '2026-12-12T03:00:00Z' // exactly 48h
        expect(state([row('sora', { last_run_at: recent, last_success_at: recent })], 'sora').state).toBe('ok')
    })

    it('missed when it has runs but never a success', () => {
        expect(state([row('drive-sync', { last_ok: true, last_success_at: null })], 'drive-sync').state).toBe('missed')
    })

    it('ignores rows for jobs that no longer exist', () => {
        expect(jobHealth([row('old-job', { last_ok: false })], now).some(j => j.key === 'old-job')).toBe(false)
    })
})

describe('every scheduled job is recorded', () => {
    it('each vercel.json cron route calls runCronJob with a known job key', () => {
        const crons: { path: string }[] = JSON.parse(readFileSync('vercel.json', 'utf8')).crons
        const keys = new Set<string>(CRON_JOBS.map(j => j.key))
        expect(crons.length).toBe(CRON_JOBS.length)
        for (const c of crons) {
            const src = readFileSync(`app${c.path}/route.ts`, 'utf8')
            const m = src.match(/runCronJob\(request, '([^']+)'/)
            expect(m, c.path).not.toBeNull()
            expect(keys.has(m![1]), c.path).toBe(true)
        }
    })
})
