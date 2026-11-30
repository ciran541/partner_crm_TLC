import { createAdminClient } from '@/lib/supabase/admin'
import { DEFAULT_ORG_ID, DEFAULT_SETTINGS, parseSettings, type OrgSettings } from '@/lib/settings/schema'

/**
 * Company settings, server side. Cached in memory per company for a short
 * window (same pattern as ratesCache.ts): settings change rarely and many
 * requests read them. A save on this instance clears the cache at once; other
 * instances pick it up within CACHE_MS.
 *
 * Fail-soft: if the row can't be read (DB hiccup, or the migration not applied
 * yet) the defaults are returned, which are exactly today's behaviour. A
 * settings outage must never take a screen down.
 */
const CACHE_MS = 60_000
const cache = new Map<string, { value: OrgSettings; updatedAt: string | null; at: number }>()

export function orgIdOf(profile: { org_id?: string | null } | null | undefined): string {
    return profile?.org_id || DEFAULT_ORG_ID
}

/** Company of a user id, for guards that only return the id (requireAdminUser). */
export async function orgIdOfUser(userId: string): Promise<string> {
    try {
        const { data } = await createAdminClient().from('profiles').select('org_id').eq('id', userId).maybeSingle()
        return orgIdOf(data as { org_id?: string } | null)
    } catch {
        return DEFAULT_ORG_ID
    }
}

export function invalidateOrgSettings(orgId: string) {
    cache.delete(orgId)
}

export async function loadOrgSettings(orgId: string): Promise<{ settings: OrgSettings; updatedAt: string | null }> {
    const hit = cache.get(orgId)
    if (hit && Date.now() - hit.at < CACHE_MS) return { settings: hit.value, updatedAt: hit.updatedAt }
    try {
        const { data, error } = await createAdminClient()
            .from('org_settings').select('settings, updated_at').eq('org_id', orgId).maybeSingle()
        if (error) throw error
        const value = parseSettings(data?.settings)
        const updatedAt = (data?.updated_at as string | undefined) ?? null
        cache.set(orgId, { value, updatedAt, at: Date.now() })
        return { settings: value, updatedAt }
    } catch (err) {
        console.error('[settings] load failed, using defaults:', String(err instanceof Error ? err.message : err))
        return { settings: DEFAULT_SETTINGS, updatedAt: null }
    }
}

/** Settings for the company of this profile (the common case in API routes). */
export async function settingsFor(profile: { org_id?: string | null } | null | undefined): Promise<OrgSettings> {
    return (await loadOrgSettings(orgIdOf(profile))).settings
}
