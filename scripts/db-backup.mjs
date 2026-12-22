/**
 * Snapshot of every row in the live database's `public` tables, saved to
 * backups/<date>_<time>[_label].json.gz on this computer.
 *
 * Usage:
 *   npm run db:backup                 # any time
 *   npm run db:backup -- my-label     # adds a label to the file name
 *   npm run db:push                   # takes one automatically before pushing migrations
 *
 * Why: Supabase Pro keeps one backup a day, so a migration that damages data
 * at 4pm would otherwise roll back to last night. This snapshot is from the
 * minute before the push. Restore a table from it with `npm run db:restore`.
 *
 * What it holds: every row of every table in `public` (data only: the
 * structure is in supabase/migrations), plus the list of migrations applied at
 * that moment. Not included: logins (auth schema) and uploaded files.
 * Tables are read one after another, so a row written mid-backup may or may
 * not be in it (a few seconds; fine before a migration).
 *
 * The file holds client personal data: it stays in backups/ (git-ignored),
 * only the newest BACKUP_KEEP (default 10) are kept, and it must never be
 * emailed, uploaded or committed.
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'fs'
import { resolve, relative, basename } from 'path'
import { gzipSync, gunzipSync } from 'zlib'
import { pathToFileURL } from 'url'
import { ROOT, loadEnv, projectRef, query, ident } from './lib/supabaseApi.mjs'

export const BACKUP_DIR = resolve(ROOT, 'backups')
export const BACKUP_FORMAT = 'hub-backup-v1'
const PAGE_ROWS = 2000
const PARALLEL_TABLES = 4

const pad = (n) => String(n).padStart(2, '0')
function stampNow() {
    const d = new Date()
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

async function listTables() {
    // Base + partitioned tables in public, with their primary-key columns (for stable paging)
    return query(`
        SELECT c.relname AS name,
               COALESCE((
                   SELECT json_agg(a.attname ORDER BY k.ord)
                   FROM pg_index i
                   CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                   WHERE i.indrelid = c.oid AND i.indisprimary
               ), '[]'::json) AS primary_key
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        ORDER BY c.relname`)
}

async function readTable(name, primaryKey) {
    const [{ count }] = await query(`SELECT count(*)::bigint AS count FROM public.${ident(name)}`)
    const order = primaryKey.length ? primaryKey.map(ident).join(', ') : 'ctid'
    const rows = []
    for (let offset = 0; offset < Number(count); offset += PAGE_ROWS) {
        const [page] = await query(
            `SELECT COALESCE(json_agg(t), '[]'::json) AS rows
             FROM (SELECT * FROM public.${ident(name)} ORDER BY ${order} LIMIT ${PAGE_ROWS} OFFSET ${offset}) t`
        )
        rows.push(...page.rows)
    }
    return { count: Number(count), rows }
}

async function appliedMigrations() {
    try {
        const rows = await query(`SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version`)
        return rows.map(r => `${r.version}${r.name ? `_${r.name}` : ''}`)
    } catch {
        return null // not fatal: the data is what matters
    }
}

function pruneOld(keep) {
    const files = readdirSync(BACKUP_DIR).filter(f => /^\d{4}-\d{2}-\d{2}_\d{6}.*\.json\.gz$/.test(f)).sort()
    const old = files.slice(0, Math.max(0, files.length - keep))
    for (const f of old) rmSync(resolve(BACKUP_DIR, f))
    return old
}

/**
 * Takes a backup; returns { file, label, tableCount, rowCount, sizeBytes }.
 * Throws if anything fails, so callers can refuse to continue.
 */
export async function runBackup({ label = '' } = {}) {
    loadEnv()
    const ref = projectRef()
    const safeLabel = label.replace(/[^a-z0-9-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40)
    const started = Date.now()

    const tables = await listTables()
    if (!tables.length) throw new Error('No tables found in public: refusing to write an empty backup')

    const out = {
        format: BACKUP_FORMAT,
        created_at: new Date().toISOString(),
        project_ref: ref,
        label: safeLabel || null,
        migrations_applied: await appliedMigrations(),
        tables: {},
    }

    let totalRows = 0
    const moved = []
    const queue = [...tables]
    const worker = async () => {
        for (let t = queue.shift(); t; t = queue.shift()) {
            const { count, rows } = await readTable(t.name, t.primary_key)
            out.tables[t.name] = { primary_key: t.primary_key, count: rows.length, rows }
            totalRows += rows.length
            if (rows.length !== count) moved.push(`${t.name} (${count} → ${rows.length})`)
            console.log(`  ${t.name.padEnd(36)}${String(rows.length).padStart(7)} rows`)
        }
    }
    await Promise.all(Array.from({ length: PARALLEL_TABLES }, worker))
    // Keep the file's table order stable (alphabetical), whatever order they finished in
    out.tables = Object.fromEntries(tables.map(t => [t.name, out.tables[t.name]]))

    mkdirSync(BACKUP_DIR, { recursive: true })
    const file = resolve(BACKUP_DIR, `${stampNow()}${safeLabel ? `_${safeLabel}` : ''}.json.gz`)
    writeFileSync(file, gzipSync(JSON.stringify(out)))

    // Read it back: a backup that can't be opened is worse than none
    const check = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
    for (const [name, t] of Object.entries(out.tables)) {
        if (check.tables[name]?.rows?.length !== t.rows.length) {
            throw new Error(`Backup file check failed for ${name}: ${file}`)
        }
    }

    const removed = pruneOld(Number(process.env.BACKUP_KEEP) || 10)
    const sizeBytes = readFileSync(file).length
    const sizeMb = (sizeBytes / 1e6).toFixed(1)
    console.log(`\n✓ Backup saved: ${relative(ROOT, file)}  (${tables.length} tables, ${totalRows} rows, ${sizeMb} MB, ${((Date.now() - started) / 1000).toFixed(0)}s)`)
    if (moved.length) console.log(`  Rows changed while reading (people were using HUB): ${moved.join(', ')}`)
    if (removed.length) console.log(`  Removed ${removed.length} older backup(s), keeping the newest ${Number(process.env.BACKUP_KEEP) || 10}`)
    return { file, label: safeLabel || null, tableCount: tables.length, rowCount: totalRows, sizeBytes }
}

const sqlText = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)

/**
 * Notes the backup in db_backup_runs so Admin → Recovery can show it (the file
 * itself never leaves this computer). Never throws: a backup is still a backup
 * if the note can't be written (e.g. before migration 20261226000000 is pushed).
 * migrations / pushed: only from db:push.
 */
export async function recordBackup(b, { migrations = null, pushed = null } = {}) {
    try {
        const versions = migrations?.map(m => String(m).match(/^\d{14}/)?.[0]).filter(Boolean)
        await query(`INSERT INTO public.db_backup_runs (file_name, label, table_count, row_count, size_bytes, migrations, pushed)
            VALUES (${sqlText(basename(b.file))}, ${sqlText(b.label)}, ${Number(b.tableCount)}, ${Number(b.rowCount)}, ${Number(b.sizeBytes)},
                    ${versions?.length ? `ARRAY[${versions.map(sqlText).join(', ')}]::text[]` : 'NULL'}, ${pushed == null ? 'NULL' : pushed ? 'true' : 'false'})`)
    } catch (err) {
        console.log(`  (Couldn't note the backup for Admin → Recovery: ${String(err.message).slice(0, 160)})`)
    }
}

// Run directly: npm run db:backup [-- label]
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    console.log('Backing up the live database…')
    runBackup({ label: process.argv[2] ?? '' }).then(recordBackup).catch(err => {
        console.error(`\n✗ Backup failed: ${err.message}`)
        process.exit(1)
    })
}
