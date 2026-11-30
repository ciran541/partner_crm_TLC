'use client'

import { useSyncExternalStore } from 'react'
import { DEFAULT_SETTINGS, parseSettings, type OrgSettings } from '@/lib/settings/schema'

// The caller's company settings in the browser (GET /api/settings).
//
// Speed: screens render immediately with DEFAULT_SETTINGS (= today's rules) and
// switch to the company's values when the one shared request returns; nothing
// waits on it. Fetched once per page load and shared by every component.
// A failed fetch keeps the defaults (and retries on the next mount), which is
// the same behaviour HUB had before settings existed.

let current: OrgSettings = DEFAULT_SETTINGS
let state: 'idle' | 'loading' | 'loaded' = 'idle'
const listeners = new Set<() => void>()

function load() {
    if (state !== 'idle') return
    state = 'loading'
    fetch('/api/settings')
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then(j => {
            current = parseSettings(j.settings)
            state = 'loaded'
            listeners.forEach(l => l())
        })
        .catch(() => { state = 'idle' })
}

function subscribe(l: () => void) {
    listeners.add(l)
    load()
    return () => { listeners.delete(l) }
}

/** After an admin saves, so their own screens use the new values at once. */
export function setOrgSettings(next: OrgSettings) {
    current = next
    state = 'loaded'
    listeners.forEach(l => l())
}

export function useOrgSettings(): OrgSettings {
    return useSyncExternalStore(subscribe, () => current, () => DEFAULT_SETTINGS)
}
