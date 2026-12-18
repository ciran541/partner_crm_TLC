/**
 * Runs the Drive document mirror once from this computer (same code as the
 * daily /api/cron/drive-sync job), e.g. after setting it up or to catch up a backlog.
 *
 *   npm run drive-sync
 *
 * Needs in .env.local: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
 * GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID. Each run stops after ~45s; run it again
 * until nothing is left.
 */
import { createJiti } from 'jiti'
import { ROOT, loadEnv } from './lib/supabaseApi.mjs'

loadEnv()
const jiti = createJiti(import.meta.url, { alias: { '@': ROOT } })
const { runDriveSync } = await jiti.import('../lib/google/driveSyncRun.ts')

console.log('Copying new documents to Google Drive…')
const result = await runDriveSync()
for (const [app, s] of Object.entries(result)) {
    console.log(`  ${app.padEnd(10)} copied ${s.synced}, failed ${s.failed}, left for next run ${s.skipped_budget}`)
}
const failed = result.property.failed + result.insurance.failed
if (failed) {
    console.error(`✗ ${failed} document(s) couldn't be copied (see errors above).`)
    process.exit(1)
}
const left = result.property.skipped_budget + result.insurance.skipped_budget
console.log(left ? `… ${left} left: run it again.` : '✓ All documents are in Drive.')
