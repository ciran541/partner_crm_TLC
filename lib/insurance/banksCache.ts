import { createAdminClient } from '@/lib/supabase/admin'
import { PRIORITY_BANK_OPTIONS } from '@/lib/insurance/rateFilters'

/**
 * Banks offered in the Rates page's Priority / Privilege Banking filter, from
 * the `banks` table (priority_banking + shown), in the admin's order. Cached
 * like ratesCache.ts; /api/admin/banks clears it on every change.
 *
 * Fail-soft: if the table can't be read (or the column isn't migrated yet) the
 * built-in list is returned, which is what the filter showed before.
 */
const CACHE_MS = 60_000
let cache: { names: string[]; at: number } | null = null

export function invalidateBanksCache() {
    cache = null
}

export async function loadPriorityBanks(): Promise<string[]> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.names
    try {
        const { data, error } = await createAdminClient()
            .from('banks').select('name').eq('is_active', true).eq('priority_banking', true)
            .order('sort_order').order('name')
        if (error) throw error
        const names = (data ?? []).map(b => b.name as string)
        cache = { names, at: Date.now() }
        return names
    } catch (err) {
        console.error('[banks] priority list load failed, using built-in list:', String(err instanceof Error ? err.message : err))
        return [...PRIORITY_BANK_OPTIONS]
    }
}
