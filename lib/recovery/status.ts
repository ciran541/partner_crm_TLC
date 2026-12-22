/**
 * Admin → Recovery: how well HUB's data is protected right now, in plain words.
 * Pure (tested in lib/recovery/__tests__/status.test.ts); fed by /api/admin/recovery.
 */

import type { JobHealth } from '@/lib/cron/jobs'

export type Tone = 'good' | 'warn' | 'bad' | 'info'

export interface Verdict {
    tone: Tone
    headline: string
    detail: string
}

/** One row of db_backup_runs. */
export interface BackupRun {
    taken_at: string
    file_name: string
    label: string | null
    table_count: number
    row_count: number
    size_bytes: number
    migrations: string[] | null
    pushed: boolean | null
}

export interface LastMigration {
    version: string
    name: string | null
}

/** "20261226000000" + "db_backup_runs" → "db backup runs". */
export function migrationLabel(m: LastMigration): string {
    const words = (m.name ?? '').replace(/[_-]+/g, ' ').trim()
    return words || m.version
}

/** The backup that was taken right before the newest database change, if any. */
export function backupBeforeLastChange(last: LastMigration | null, runs: BackupRun[]): BackupRun | null {
    if (!last) return null
    return [...runs]
        .filter(r => r.pushed === true && (r.migrations ?? []).includes(last.version))
        .sort((a, b) => b.taken_at.localeCompare(a.taken_at))[0] ?? null
}

/** Verdict for "a backup before every database change". */
export function changeBackupVerdict(last: LastMigration | null, runs: BackupRun[] | null): Verdict {
    if (runs == null) return { tone: 'bad', headline: "Couldn't check", detail: 'The backup records could not be read. Try again in a minute.' }
    if (!last) return { tone: 'info', headline: 'No database changes recorded', detail: 'Backups taken before a change will be listed here.' }
    const name = migrationLabel(last)
    const before = backupBeforeLastChange(last, runs)
    if (before) {
        return { tone: 'good', headline: 'The last change has a backup', detail: `A copy of the database was saved just before “${name}” went live.` }
    }
    return {
        tone: 'warn',
        headline: 'The last change has no recorded backup',
        detail: `“${name}” went live without a backup being recorded here. From now on, push changes with npm run db:push so a copy is always saved first.`,
    }
}

export interface DocumentsInput {
    /** GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID is set on this server */
    configured: boolean
    /** the drive-sync job's health (null = couldn't read job records) */
    job: JobHealth | null
    /** documents HUB uses / of those, copied to Drive (null = couldn't count) */
    used: number | null
    missing: number | null
}

/** Verdict for "a copy of every uploaded document in Google Drive". */
export function documentsVerdict(d: DocumentsInput): Verdict {
    if (!d.configured) {
        return { tone: 'bad', headline: 'Not switched on here', detail: 'The Google Drive folder isn’t set on this server, so documents aren’t being copied. Set GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID in Vercel.' }
    }
    if (d.job?.state === 'failed') {
        return { tone: 'bad', headline: 'The last copy failed', detail: d.job.problems[0] ?? 'The daily copy to Google Drive went wrong. It tries again tomorrow at 4pm.' }
    }
    if (d.job?.state === 'missed') {
        return { tone: 'bad', headline: 'Copies have stopped', detail: 'Nothing has been copied to Google Drive for over 2 days.' }
    }
    if (d.used == null || d.missing == null) {
        return { tone: 'bad', headline: "Couldn't check", detail: 'The document counts could not be read. Try again in a minute.' }
    }
    if (d.used === 0) {
        return { tone: 'info', headline: 'No documents yet', detail: 'Uploaded documents will be copied to Google Drive every day at 4pm.' }
    }
    if (d.missing === 0) {
        return { tone: 'good', headline: 'Every document has a copy', detail: `All ${d.used} uploaded ${d.used === 1 ? 'document is' : 'documents are'} also in Google Drive.` }
    }
    if (d.job?.state === 'never') {
        return { tone: 'warn', headline: 'Waiting for the first daily copy', detail: `${d.missing} of ${d.used} documents will be copied at 4pm today, once HUB’s daily copy runs for the first time.` }
    }
    return {
        tone: 'info',
        headline: `${d.missing} new ${d.missing === 1 ? 'document is' : 'documents are'} waiting`,
        detail: `${d.used - d.missing} of ${d.used} documents are in Google Drive. New uploads are copied every day at 4pm.`,
    }
}

/** Paths HUB uses that aren't in drive_sync_log yet. */
export function countMissing(usedPaths: string[], copiedPaths: Iterable<string>): number {
    const copied = new Set(copiedPaths)
    return new Set(usedPaths.filter(p => !copied.has(p))).size
}

/** Project ref from the Supabase URL: https://<ref>.supabase.co → <ref>. */
export function supabaseRef(url: string | undefined): string | null {
    const m = url?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/i)
    return m ? m[1] : null
}

export function fileSize(bytes: number): string {
    if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`
    return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}
