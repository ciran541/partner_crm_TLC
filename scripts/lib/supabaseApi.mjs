/**
 * Shared helpers for the db:* scripts: load .env.local and run SQL on the live
 * project through the Supabase Management API (same credentials as sync-schema:
 * SUPABASE_PROJECT_REF + SUPABASE_ACCESS_TOKEN). No Docker, no database password.
 */

import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function loadEnv() {
    try {
        const raw = readFileSync(resolve(ROOT, '.env.local'), 'utf8')
        for (const line of raw.split('\n')) {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith('#')) continue
            const eq = trimmed.indexOf('=')
            if (eq === -1) continue
            const key = trimmed.slice(0, eq).trim()
            const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
            if (!process.env[key]) process.env[key] = val
        }
    } catch {
        // No .env.local: rely on real env vars
    }
}

export function projectRef() {
    const ref = process.env.SUPABASE_PROJECT_REF
    if (!ref || !process.env.SUPABASE_ACCESS_TOKEN) {
        console.error('Missing SUPABASE_PROJECT_REF / SUPABASE_ACCESS_TOKEN in .env.local')
        console.error('Access token: https://supabase.com/dashboard/account/tokens')
        process.exit(1)
    }
    return ref
}

/** Runs one SQL statement on the live project; returns its rows. Retries brief API hiccups. */
export async function query(sql, { attempts = 3 } = {}) {
    const url = `https://api.supabase.com/v1/projects/${projectRef()}/database/query`
    let lastError
    for (let i = 1; i <= attempts; i++) {
        let res
        try {
            res = await fetch(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ query: sql }),
            })
        } catch (err) {
            lastError = err // network hiccup: retry
        }
        if (res?.ok) return res.json()
        if (res) {
            const text = await res.text()
            lastError = new Error(`Supabase API ${res.status}: ${text.slice(0, 500)}`)
            // 4xx other than rate limiting is a real error (bad SQL, bad token): don't retry
            if (res.status < 500 && res.status !== 429) throw lastError
        }
        if (i < attempts) await new Promise(r => setTimeout(r, 1500 * i))
    }
    throw lastError
}

/** Quotes an identifier for SQL ("my_table"). */
export const ident = (name) => `"${String(name).replace(/"/g, '""')}"`
