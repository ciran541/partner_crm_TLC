'use client'

import { useSyncExternalStore, useEffect } from 'react'
import { getJson } from '@/lib/shared/getJson'
import { loadAllCases, PAGE_SIZE, type CasesPage } from '@/lib/property/loadAllCases'
import type { PropertyCase } from '@/lib/types/property'

/**
 * Shared client-side cache of the agent's cases. Dashboard, Cases and Earnings
 * all render from it, so switching between them is instant.
 *
 *  - The first screen triggers the load; the newest cases show as soon as they
 *    arrive, the rest follow. `complete` = every case is in: TOTALS MUST WAIT
 *    FOR IT (show "–"), or they would be too low without saying so.
 *  - Older than STALE_MS: refreshed in the background. A failed refresh keeps
 *    what is on screen and sets `outOfDate`; `error` is only for "nothing to show".
 *
 * Call `refreshCases()` after a change, `clearCasesCache()` on sign-out.
 */
export interface PropertyCaseWithRelations extends PropertyCase {
    agent_name?: string | null
}

interface CasesState {
    cases: PropertyCaseWithRelations[]
    isAdmin: boolean
    /** Nothing to show yet, and still trying. */
    loading: boolean
    /** Every case is loaded, so counts and totals are right. */
    complete: boolean
    /** The load failed and there is nothing to show. */
    error: boolean
    /** Showing earlier rows (or only some) because the last load failed. */
    outOfDate: boolean
}

const STALE_MS = 30_000
const BLANK: CasesState = { cases: [], isAdmin: false, loading: true, complete: false, error: false, outOfDate: false }

let state = BLANK
let loaded = false
let lastFetched = 0
/** Goes up on every new load and on sign-out: answers to an older one are ignored. */
let run = 0
let inflight = false
const listeners = new Set<() => void>()

function setState(patch: Partial<CasesState>) {
    state = { ...state, ...patch }
    listeners.forEach(l => l())
}

async function load(): Promise<void> {
    const mine = ++run
    inflight = true
    if (!loaded) setState({ loading: true, error: false })
    try {
        await loadAllCases<PropertyCaseWithRelations>(
            page => {
                // Superseded (newer load, or signed out): stop asking for pages.
                if (mine !== run) throw new Error('superseded')
                return getJson<CasesPage<PropertyCaseWithRelations>>(`/api/property/cases?limit=${PAGE_SIZE}&page=${page}`)
            },
            soFar => {
                // A refresh swaps the list only when it has everything, so rows never vanish and come back.
                if (mine !== run || (!soFar.complete && state.complete)) return
                loaded = true
                setState({ cases: soFar.cases, isAdmin: soFar.isAdmin, complete: soFar.complete, loading: false, error: false, outOfDate: false })
            },
        )
        if (mine === run) lastFetched = Date.now()
    } catch {
        if (mine === run) setState({ loading: false, error: !loaded, outOfDate: loaded })
    } finally {
        if (mine === run) inflight = false
    }
}

/** Read again now (a case was added or edited, or the agent tapped "Try again"). */
export function refreshCases(): void {
    void load()
}

/** Forget everything, including answers still on their way: the next user must never see them. */
export function clearCasesCache() {
    run++
    inflight = false
    loaded = false
    lastFetched = 0
    setState(BLANK)
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }

export function useCases() {
    const s = useSyncExternalStore(subscribe, () => state, () => BLANK)
    useEffect(() => {
        if (!inflight && Date.now() - lastFetched > STALE_MS) void load()
    }, [])
    return { ...s, refresh: refreshCases }
}
