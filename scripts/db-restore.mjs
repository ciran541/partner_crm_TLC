/**
 * Brings tables back from a db:backup file, NEXT TO the live data (never over it).
 *
 *   npm run db:restore -- latest                       what's in the newest backup
 *   npm run db:restore -- latest cases                 what loading `cases` would do (changes nothing)
 *   npm run db:restore -- latest cases profiles --yes  loads them into hub_restore.cases__<time> …
 *   npm run db:restore -- --clean --yes                deletes the hub_restore schema when you're done
 *
 * `latest` can also be a file path, e.g. backups/2026-12-18_153012_before-push.json.gz
 *
 * Each loaded table is one row per backed-up row, in a `row jsonb` column, so
 * columns a migration has since dropped are still there. You then compare and
 * copy back exactly what was damaged, with SQL (examples are printed). Nothing
 * is copied into the live tables automatically: HUB's triggers (payout ledger,
 * follow-up history, admin-only fields) must be considered case by case.
 * The hub_restore schema isn't reachable from the app (no grants to anon /
 * authenticated, RLS on).
 */

import { readFileSync, readdirSync, existsSync } from 'fs'
import { resolve, basename } from 'path'
import { gunzipSync } from 'zlib'
import { randomBytes } from 'crypto'
import { ROOT, loadEnv, query, ident } from './lib/supabaseApi.mjs'
import { BACKUP_DIR, BACKUP_FORMAT } from './db-backup.mjs'

const SCHEMA = 'hub_restore'
const CHUNK_CHARS = 900_000 // keep each INSERT well under the API's request size

const args = process.argv.slice(2)
const yes = args.includes('--yes')
const clean = args.includes('--clean')
const [which, ...tableNames] = args.filter(a => !a.startsWith('--'))

loadEnv()

if (clean) {
    if (!yes) {
        console.log(`Would delete the ${SCHEMA} schema and every table loaded into it. Add --yes to do it.`)
        process.exit(0)
    }
    await query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
    console.log(`✓ Deleted ${SCHEMA}.`)
    process.exit(0)
}

function backupPath(arg) {
    if (!arg || arg === 'latest') {
        const files = existsSync(BACKUP_DIR)
            ? readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json.gz')).sort()
            : []
        if (!files.length) {
            console.error('No backups in backups/. Take one with: npm run db:backup')
            process.exit(1)
        }
        return resolve(BACKUP_DIR, files[files.length - 1])
    }
    const p = resolve(ROOT, arg)
    if (!existsSync(p)) {
        console.error(`Not found: ${arg}`)
        process.exit(1)
    }
    return p
}

const file = backupPath(which)
const backup = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
if (backup.format !== BACKUP_FORMAT) {
    console.error(`${basename(file)} isn't a HUB backup (${backup.format ?? 'no format'}).`)
    process.exit(1)
}
if (backup.project_ref !== process.env.SUPABASE_PROJECT_REF) {
    console.log(`⚠ This backup is from project ${backup.project_ref}; .env.local points at ${process.env.SUPABASE_PROJECT_REF}.`)
}

console.log(`Backup: ${basename(file)}`)
console.log(`Taken:  ${new Date(backup.created_at).toLocaleString()}`)
if (backup.migrations_applied?.length) console.log(`Last migration applied then: ${backup.migrations_applied.at(-1)}`)

// No tables named: list what's inside
if (!tableNames.length) {
    console.log('\nTables:')
    for (const [name, t] of Object.entries(backup.tables)) console.log(`  ${name.padEnd(36)}${String(t.count).padStart(7)} rows`)
    console.log('\nLoad one next to the live data:  npm run db:restore -- latest <table> --yes')
    process.exit(0)
}

const missing = tableNames.filter(n => !backup.tables[n])
if (missing.length) {
    console.error(`Not in this backup: ${missing.join(', ')}`)
    process.exit(1)
}

// backups/2026-12-18_153012_… → 20261218_153012
const stamp = basename(file).slice(0, 17).replace(/-/g, '')
const target = (name) => `${name}__${stamp}`.slice(0, 63)

if (!yes) {
    console.log('\nWould load (changes nothing until you add --yes):')
    for (const n of tableNames) console.log(`  ${backup.tables[n].count} rows of ${n}  →  ${SCHEMA}.${target(n)}`)
    process.exit(0)
}

function chunks(rows) {
    const out = []
    let cur = []
    let size = 0
    for (const r of rows) {
        const s = JSON.stringify(r)
        if (cur.length && size + s.length > CHUNK_CHARS) {
            out.push(cur)
            cur = []
            size = 0
        }
        cur.push(s)
        size += s.length + 1
    }
    if (cur.length) out.push(cur)
    return out
}

function dollarQuoted(text) {
    let tag
    do tag = `$hub${randomBytes(6).toString('hex')}$`
    while (text.includes(tag))
    return `${tag}${text}${tag}`
}

await query(`
    CREATE SCHEMA IF NOT EXISTS ${SCHEMA};
    REVOKE ALL ON SCHEMA ${SCHEMA} FROM PUBLIC, anon, authenticated;`)

for (const name of tableNames) {
    const t = backup.tables[name]
    const tbl = `${SCHEMA}.${ident(target(name))}`
    await query(`
        DROP TABLE IF EXISTS ${tbl};
        CREATE TABLE ${tbl} (row jsonb NOT NULL);
        ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON ${tbl} FROM PUBLIC, anon, authenticated;`)
    for (const c of chunks(t.rows)) {
        await query(`INSERT INTO ${tbl} (row) SELECT value FROM jsonb_array_elements(${dollarQuoted(`[${c.join(',')}]`)}::jsonb)`)
    }
    const [{ n }] = await query(`SELECT count(*)::int AS n FROM ${tbl}`)
    if (n !== t.rows.length) throw new Error(`${tbl} has ${n} rows, expected ${t.rows.length}`)
    console.log(`✓ ${n} rows of ${name}  →  ${SCHEMA}.${target(name)}`)
}

const n = tableNames[0]
const pk = backup.tables[n].primary_key[0] ?? 'id'
const tbl = `${SCHEMA}.${ident(target(n))}`
console.log(`
Next, in the Supabase SQL Editor (examples for ${n}):

  -- the old rows, as normal columns
  SELECT r.* FROM ${tbl} b, jsonb_populate_record(null::public.${ident(n)}, b.row) r LIMIT 50;

  -- rows that are gone from the live table
  SELECT b.row FROM ${tbl} b
  WHERE NOT EXISTS (SELECT 1 FROM public.${ident(n)} l WHERE l.${ident(pk)}::text = b.row->>'${pk}');

  -- rows whose values changed
  SELECT b.row AS was, to_jsonb(l) AS now FROM ${tbl} b
  JOIN public.${ident(n)} l ON l.${ident(pk)}::text = b.row->>'${pk}'
  WHERE to_jsonb(l) <> b.row;

Copy back only what was damaged, and check HUB's triggers allow it.
When finished:  npm run db:restore -- --clean --yes`)
