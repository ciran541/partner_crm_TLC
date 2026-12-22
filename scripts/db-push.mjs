/**
 * The one way to push migrations to the live database:
 *   1. lists the pending migrations (and warns about any that change or delete data)
 *   2. takes a backup (npm run db:backup); if it fails, nothing is pushed
 *   3. runs `npx supabase db push --remote` (it asks you to confirm, as before)
 *   4. runs `npm run sync-schema`
 *
 * Usage:  npm run db:push
 * Extra arguments go to `supabase db push`, e.g. npm run db:push -- --include-all
 */

import { spawnSync } from 'child_process'
import { readFileSync, existsSync } from 'fs'
import { resolve, relative } from 'path'
import { ROOT } from './lib/supabaseApi.mjs'
import { runBackup, recordBackup } from './db-backup.mjs'

const extra = process.argv.slice(2)
// One command string through the shell (npx is a .cmd on Windows); extra args are the user's own
const run = (command, opts = {}) => spawnSync(command, { cwd: ROOT, shell: true, encoding: 'utf8', ...opts })
const extraArgs = extra.map(a => (/^[\w=.:/-]+$/.test(a) ? a : JSON.stringify(a))).join(' ')

// Statements that change or delete rows that already exist (comments stripped first).
// It also matches these words inside trigger/function bodies, so it's a prompt to look, not a verdict.
const DATA_CHANGING = [
    [/\bUPDATE\s+[\w."]+\s+SET\b/i, 'UPDATE … SET'],
    [/\bDELETE\s+FROM\b/i, 'DELETE FROM'],
    [/\bTRUNCATE\b/i, 'TRUNCATE'],
    [/\bDROP\s+TABLE\b/i, 'DROP TABLE'],
    [/\bDROP\s+COLUMN\b/i, 'DROP COLUMN'],
    [/\bALTER\s+COLUMN\s+[\w"]+\s+(SET\s+DATA\s+)?TYPE\b/i, 'column type change'],
]

function dataChanges(file) {
    const sql = readFileSync(file, 'utf8').replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
    return DATA_CHANGING.filter(([re]) => re.test(sql)).map(([, label]) => label)
}

// 1. What's pending?
console.log('Checking pending migrations…')
const dry = run(`npx supabase db push --remote --dry-run ${extraArgs}`)
const output = `${dry.stdout ?? ''}\n${dry.stderr ?? ''}`
if (dry.status !== 0) {
    console.error(output)
    console.error('✗ The dry run failed, so nothing was backed up or pushed.')
    process.exit(1)
}
const summaryLine = output.split('\n').reverse().find(l => l.trim().startsWith('{') && l.includes('"dryRun"'))
const pending = summaryLine
    ? JSON.parse(summaryLine).migrations ?? []
    : [...output.matchAll(/•\s+(\S+\.sql)/g)].map(m => m[1])

if (!pending.length) {
    console.log('✓ Nothing to push: the live database is up to date.')
    process.exit(0)
}

console.log(`\nWill push ${pending.length} migration(s):`)
let risky = false
for (const name of pending) {
    const file = resolve(ROOT, 'supabase', 'migrations', name)
    const changes = existsSync(file) ? dataChanges(file) : []
    if (changes.length) risky = true
    console.log(`  • ${name}${changes.length ? `   ⚠ contains ${changes.join(', ')}` : ''}`)
}
if (risky) {
    console.log('\n⚠ Marked migrations contain statements that can change or delete existing data')
    console.log('  (or the same words inside a trigger/function). Check them before you confirm.')
}

// 2. Backup first; no backup, no push
console.log('\nBacking up the live database first…')
let backup
try {
    backup = await runBackup({ label: 'before-push' })
} catch (err) {
    console.error(`\n✗ Backup failed: ${err.message}`)
    console.error('  Nothing was pushed. Fix the backup (or run it again) before pushing.')
    process.exit(1)
}

// 3. Push (the Supabase CLI asks you to confirm)
console.log('\nPushing…')
const push = run(`npx supabase db push --remote ${extraArgs}`, { stdio: 'inherit' })
const backupRel = relative(ROOT, backup.file)
// Noted after the push, so the very push that creates db_backup_runs is recorded too
await recordBackup(backup, { migrations: pending, pushed: push.status === 0 })
if (push.status !== 0) {
    console.error('\n✗ The push failed or was cancelled.')
    console.error(`  Migrations before the failing one may already be applied (check: npx supabase migration list --linked).`)
    console.error(`  If data looks wrong, the backup from just before is: ${backupRel}`)
    console.error(`  See a table in it:  npm run db:restore -- ${backupRel} <table>`)
    process.exit(push.status ?? 1)
}

// 4. Keep the reference schema in step
console.log('\nUpdating supabase/schema/full_current_schema.sql…')
const sync = spawnSync(process.execPath, [resolve(ROOT, 'scripts', 'sync-schema.mjs')], { cwd: ROOT, stdio: 'inherit' })
if (sync.status !== 0) console.error('⚠ sync-schema failed: run `npm run sync-schema` again.')

console.log(`\n✓ Pushed. If anything looks wrong, the backup from just before is ${backupRel}`)
console.log(`  Bring a table back next to the live one:  npm run db:restore -- ${backupRel} <table>`)
