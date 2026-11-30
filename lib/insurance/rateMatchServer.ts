import { randomUUID } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadBank, RateError, type RateSource } from '@/lib/insurance/rateMaster'
import type { BankChange, MatchContext, RateAlias, RateRead, RecentSource } from '@/lib/insurance/rateUpdate'

/**
 * Who last changed each package, from the bank's version history (newest
 * first, so the first entry per package is the latest). Shared by the rate
 * desk's bank view and the server-side matching.
 */
export function recentSources(versions: { source: unknown; changes: unknown; created_at: string }[]): RecentSource[] {
    const recent = new Map<string, RecentSource>()
    for (const v of versions) {
        const banker = (v.source as RateSource | null)?.banker
        for (const c of (v.changes ?? []) as BankChange[]) {
            if (!recent.has(c.package_id)) recent.set(c.package_id, { package_id: c.package_id, banker: banker ?? '', on: v.created_at.slice(0, 10) })
        }
    }
    return [...recent.values()]
}

/**
 * Everything the matching needs about a bank, read on the server (never taken
 * from the browser): its saved packages + stamp, the saved "which product?"
 * answers and recent history.
 */
export async function loadMatchContext(args: { bank: string; read: RateRead; text: string | null; fullList: boolean; today: string }): Promise<{ ctx: MatchContext; stamp: string }> {
    const db = createAdminClient()
    const [master, aliases, versions] = await Promise.all([
        loadBank(args.bank),
        db.from('rate_aliases').select('banker, phrase, ladder_key').eq('bank', args.bank).order('created_at', { ascending: false }),
        db.from('rate_versions').select('source, changes, created_at').eq('bank', args.bank).order('created_at', { ascending: false }).limit(50),
    ])
    const failed = aliases.error ?? versions.error
    if (failed) throw new RateError(failed.message, 500)
    return {
        stamp: master.stamp,
        ctx: {
            bank: args.bank, packages: master.packages, read: args.read, text: args.text, banker: '', today: args.today,
            aliases: (aliases.data ?? []) as RateAlias[], recent: recentSources(versions.data ?? []),
            fullList: args.fullList, newId: () => randomUUID(),
        },
    }
}
