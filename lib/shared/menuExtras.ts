'use client'

import { useEffect, useSyncExternalStore } from 'react'

/**
 * Sidebar items only some accounts have, from GET /api/insurance/menu. Their
 * names live on the server only. Most accounts have none: they ask once per
 * visit and never again. Accounts with items re-read the count as they move
 * around, at most once a minute. A failed read keeps what is shown.
 */
export interface MenuExtra { name: string; href: string; icon: string; badge: number }

const NONE: MenuExtra[] = []
const EVERY_MS = 60_000
let items: MenuExtra[] = NONE
let readAt = 0
let busy = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

async function read() {
    if (busy) return
    busy = true
    try {
        const res = await fetch('/api/insurance/menu')
        if (res.ok) { items = ((await res.json()) as { items: MenuExtra[] }).items; readAt = Date.now(); emit() }
    } catch { /* keep what is shown */ } finally { busy = false }
}

export function refreshMenu() { if (items.length) void read() }
export function clearMenu() { items = NONE; readAt = 0; emit() }

export function useMenuExtras(pathname: string | null): MenuExtra[] {
    useEffect(() => {
        if (!readAt || (items.length && Date.now() - readAt > EVERY_MS)) void read()
    }, [pathname])
    return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => items, () => NONE)
}
