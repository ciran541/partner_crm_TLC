'use client'

import { useEffect, useRef, useState } from 'react'
import type { RecommendRequest, RecommendResponse } from '@/lib/insurance/recommendApi'

// Waits this long after the case's figures stop changing before asking again,
// so typing a loan amount in an earlier step doesn't fire a request per key.
const REFRESH_DELAY_MS = 350

export interface RecommendationsState<T> {
    data: RecommendResponse<T> | null
    /** First load still running (nothing to show yet). */
    loading: boolean
    /** A newer request is in flight while the previous list stays on screen. */
    updating: boolean
    /** Set when nothing could be loaded at all. */
    error: string | null
    /** Set when a refresh failed: `data` is still the previous case figures' list. */
    refreshFailed: boolean
}

/**
 * Step 4's server-ranked package list (POST /api/insurance/rates/recommend).
 * Follows the HUB loading rule: loading, failed and data are different states,
 * and a failed refresh keeps the old rows (flagged) instead of emptying the list.
 */
export function useRecommendations<T>(request: RecommendRequest): RecommendationsState<T> {
    const key = JSON.stringify(request)
    const [data, setData] = useState<RecommendResponse<T> | null>(null)
    const [loading, setLoading] = useState(true)
    const [updating, setUpdating] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [refreshFailed, setRefreshFailed] = useState(false)
    const loaded = useRef(false)

    useEffect(() => {
        const ctrl = new AbortController()
        if (loaded.current) setUpdating(true)
        const timer = setTimeout(async () => {
            try {
                const res = await fetch('/api/insurance/rates/recommend', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: key,
                    signal: ctrl.signal,
                })
                const json = await res.json()
                if (!res.ok) throw new Error(json.error || 'Failed to load packages')
                loaded.current = true
                setData(json as RecommendResponse<T>)
                setError(null)
                setRefreshFailed(false)
            } catch (e) {
                if (ctrl.signal.aborted) return
                if (loaded.current) setRefreshFailed(true)
                else setError(e instanceof Error ? e.message : 'Failed to load packages')
            } finally {
                if (!ctrl.signal.aborted) {
                    setLoading(false)
                    setUpdating(false)
                }
            }
        }, loaded.current ? REFRESH_DELAY_MS : 0)
        return () => { clearTimeout(timer); ctrl.abort() }
    }, [key])

    return { data, loading, updating, error, refreshFailed }
}
