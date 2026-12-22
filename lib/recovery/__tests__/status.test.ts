import { describe, expect, it } from 'vitest'
import {
    backupBeforeLastChange, changeBackupVerdict, countMissing, documentsVerdict, fileSize, migrationLabel, supabaseRef,
    type BackupRun,
} from '../status'
import type { JobHealth } from '@/lib/cron/jobs'

const run = (over: Partial<BackupRun>): BackupRun => ({
    taken_at: '2026-12-22T02:00:00Z', file_name: 'x.json.gz', label: 'before-push',
    table_count: 47, row_count: 22000, size_bytes: 2_200_000, migrations: null, pushed: null, ...over,
})
const last = { version: '20261226000000', name: 'db_backup_runs' }
const job = (state: JobHealth['state'], problems: string[] = []): JobHealth =>
    ({ key: 'drive-sync', label: 'Drive document copy', state, lastRunAt: null, lastSuccessAt: null, problems })

describe('backup before the last database change', () => {
    it('finds the backup taken before the newest migration', () => {
        const r = run({ migrations: ['20261225000000', '20261226000000'], pushed: true })
        expect(backupBeforeLastChange(last, [run({}), r])).toBe(r)
        expect(changeBackupVerdict(last, [r]).tone).toBe('good')
    })

    it("doesn't count a backup whose push failed or was cancelled", () => {
        const r = run({ migrations: ['20261226000000'], pushed: false })
        expect(backupBeforeLastChange(last, [r])).toBeNull()
        expect(changeBackupVerdict(last, [r]).tone).toBe('warn')
    })

    it("doesn't count a backup made for an earlier change", () => {
        expect(changeBackupVerdict(last, [run({ migrations: ['20261225000000'], pushed: true })]).tone).toBe('warn')
    })

    it('a plain db:backup is not tied to a change', () => {
        expect(changeBackupVerdict(last, [run({ label: null })]).tone).toBe('warn')
    })

    it('says "couldn\'t check" rather than guessing when records fail to load', () => {
        expect(changeBackupVerdict(last, null).tone).toBe('bad')
    })

    it('names the change in plain words', () => {
        expect(migrationLabel(last)).toBe('db backup runs')
        expect(migrationLabel({ version: '20261226000000', name: null })).toBe('20261226000000')
    })
})

describe('documents copied to Google Drive', () => {
    const base = { configured: true, job: job('ok'), used: 5, missing: 0 }

    it('green when every document has a copy', () => {
        expect(documentsVerdict(base).tone).toBe('good')
    })

    it('red when not set up, failed, stopped or uncounted', () => {
        expect(documentsVerdict({ ...base, configured: false }).tone).toBe('bad')
        expect(documentsVerdict({ ...base, job: job('failed', ['2 documents couldn\'t be copied']) }).detail).toContain('2 documents')
        expect(documentsVerdict({ ...base, job: job('missed') }).tone).toBe('bad')
        expect(documentsVerdict({ ...base, used: null }).tone).toBe('bad')
    })

    it('new uploads waiting for the next daily copy are normal, not a warning', () => {
        expect(documentsVerdict({ ...base, missing: 2 }).tone).toBe('info')
    })

    it('before the first daily copy has ever run, it is a warning', () => {
        expect(documentsVerdict({ ...base, job: job('never'), missing: 2 }).tone).toBe('warn')
    })

    it('counts each missing path once', () => {
        expect(countMissing(['a', 'b', 'b', 'c'], ['a'])).toBe(2)
        expect(countMissing([], ['a'])).toBe(0)
    })
})

describe('helpers', () => {
    it('reads the project ref from the Supabase URL', () => {
        expect(supabaseRef('https://umkewxijcnlljqohmsyi.supabase.co')).toBe('umkewxijcnlljqohmsyi')
        expect(supabaseRef(undefined)).toBeNull()
        expect(supabaseRef('http://localhost:54321')).toBeNull()
    })

    it('shows file sizes simply', () => {
        expect(fileSize(2_200_000)).toBe('2.2 MB')
        expect(fileSize(53_000)).toBe('53 KB')
        expect(fileSize(10)).toBe('1 KB')
    })
})
