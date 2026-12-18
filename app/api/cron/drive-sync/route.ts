import { runDriveSync } from '@/lib/google/driveSyncRun'
import { runCronJob } from '@/lib/cron/runJob'

// GET /api/cron/drive-sync — daily Vercel cron. Mirrors both apps' Storage
// document buckets into a shared Google Drive folder (Property CRM /
// Insurance CRM subfolders, then one subfolder per case) so ops can browse
// LO/case documents without touching Supabase Storage or R2 directly.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
    return runCronJob(request, 'drive-sync', async () => {
        const result = await runDriveSync()
        const failed = result.property.failed + result.insurance.failed
        return { summary: result, problems: failed ? [`${failed} document${failed === 1 ? '' : 's'} couldn't be copied to Drive (retried tomorrow).`] : [] }
    })
}
