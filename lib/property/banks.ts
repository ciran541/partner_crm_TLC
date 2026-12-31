'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { getJson } from '@/lib/shared/getJson'

export interface Bank { id: string; name: string }

/**
 * The bank list, shared by the bank picker and the New Case form. It hardly
 * changes, so one good load is kept until the page is reloaded. A FAILED load is
 * never kept as an empty list: `failed` is set and `retry` asks again.
 */
interface State { banks: Bank[]; loaded: boolean; failed: boolean }

const EMPTY: State = { banks: [], loaded: false, failed: false }
let state = EMPTY
let inflight: Promise<Bank[]> | null = null
const listeners = new Set<() => void>()

function put(next: State) {
    state = next
    listeners.forEach(l => l())
}

/** Rejects when the list can't be loaded. */
export function loadBanks(): Promise<Bank[]> {
    if (state.loaded) return Promise.resolve(state.banks)
    inflight ??= getJson<{ data?: Bank[] }>('/api/property/banks')
        .then(json => {
            const banks = json.data ?? []
            put({ banks, loaded: true, failed: false })
            return banks
        })
        .catch(err => {
            put({ ...EMPTY, failed: true })
            throw err
        })
        .finally(() => { inflight = null })
    return inflight
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useBanks() {
    const s = useSyncExternalStore(subscribe, () => state, () => EMPTY)
    // The failure is already in the store; the rejection is for callers who await.
    useEffect(() => { loadBanks().catch(() => {}) }, [])
    const retry = useCallback(() => { put(EMPTY); loadBanks().catch(() => {}) }, [])
    return { ...s, retry }
}
