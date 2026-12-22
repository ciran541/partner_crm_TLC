import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { jobHealth, type CronStatusRow } from '@/lib/cron/jobs'
import {
    changeBackupVerdict, countMissing, documentsVerdict, supabaseRef,
    type BackupRun, type LastMigration,
} from '@/lib/recovery/status'

export const dynamic = 'force-dynamic'

interface LoDoc { path?: string }

/**
 * GET — Admin → Recovery: how well HUB's data is protected right now.
 * Anything that fails to load comes back null ("couldn't check"), never as
 * "all fine". Counts and dates only: no client data.
 */
export async function GET() {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response
    const db = createAdminClient()

    const [last, runs, jobs, propertyDocs, loCases, synced] = await Promise.all([
        db.rpc('db_last_migration'),
        db.from('db_backup_runs')
            .select('taken_at, file_name, label, table_count, row_count, size_bytes, migrations, pushed')
            .order('taken_at', { ascending: false })
            .limit(10),
        db.rpc('cron_job_status'),
        db.from('property_case_documents').select('file_url'),
        db.from('cases').select('lo:closed_won_data->lo_documents').not('closed_won_data->lo_documents', 'is', null),
        db.from('drive_sync_log').select('storage_bucket, storage_path'),
    ])
    for (const r of [last, runs, jobs, propertyDocs, loCases, synced]) {
        if (r.error) console.error('[admin/recovery]', r.error)
    }

    const lastMigration = last.error ? null : ((last.data as LastMigration[] | null)?.[0] ?? null)
    const backupRuns = runs.error ? null : ((runs.data ?? []) as BackupRun[])

    // Documents HUB points to, vs. the ones already copied to Drive (per bucket)
    let used: number | null = null
    let missing: number | null = null
    if (!propertyDocs.error && !loCases.error && !synced.error) {
        const copied = (bucket: string) => (synced.data ?? []).filter(s => s.storage_bucket === bucket).map(s => s.storage_path as string)
        const propertyPaths = (propertyDocs.data ?? []).map(d => d.file_url as string).filter(Boolean)
        const loPaths = (loCases.data ?? []).flatMap(c => ((c.lo as LoDoc[] | null) ?? []).map(d => d.path ?? '')).filter(Boolean)
        used = new Set(propertyPaths).size + new Set(loPaths).size
        missing = countMissing(propertyPaths, copied('property-documents')) + countMissing(loPaths, copied('insurance-documents'))
    }

    const driveJob = jobs.error ? null : jobHealth((jobs.data ?? []) as CronStatusRow[]).find(j => j.key === 'drive-sync') ?? null
    const folderId = process.env.GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID
    const ref = supabaseRef(process.env.NEXT_PUBLIC_SUPABASE_URL)

    return NextResponse.json({
        changes: {
            verdict: changeBackupVerdict(lastMigration, backupRuns),
            lastMigration,
            runs: backupRuns,
        },
        daily: {
            backupsUrl: ref ? `https://supabase.com/dashboard/project/${ref}/database/backups/scheduled` : null,
        },
        documents: {
            verdict: documentsVerdict({ configured: !!folderId, job: driveJob, used, missing }),
            used,
            missing,
            lastCopyAt: driveJob?.lastSuccessAt ?? null,
            driveUrl: folderId ? `https://drive.google.com/drive/folders/${folderId}` : null,
        },
    })
}
