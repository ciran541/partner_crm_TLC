import { NextResponse, after } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { checkWindow, claimOnce, type WindowResult } from '@/lib/rateLimit'
import { logAdminAction } from '@/lib/auth/auditLog'

// Guard for the routes that hand out TLC's proprietary data (rates, promotions,
// Knowledge articles, bank research). Goal from the 2026-11-30 security review:
// make bulk copying difficult, DETECTABLE and interruptible, without an honest
// agent ever noticing — neither a block nor a slower screen.
//
// Per user and per area, two windows:
//   • burst  — reads per 10 minutes. Stops a script; no person clicks that fast.
//   • daily  — reads per 24h (sliding). A hard ceiling.
// Plus a `watch` level below the ceiling: crossing it records ONE "Unusual data
// use" entry in the admin Audit Log for that user, area and day. Watch never
// blocks; it's how an admin sees a heavy reader. Every block is recorded too
// (once per user, area, kind and day) and sent to Sentry.
//
// Blocks are set FAR above normal use (roughly 20–50× a busy agent's day) so an
// honest agent never meets one; watch is lower because it only writes a log line.
// Admins are not limited: the rate desk reloads the full table after every
// publish, and an admin can already read everything through admin routes.
//
// Speed (agreed: this must not slow HUB down):
//   • both windows are checked in ONE parallel round trip to Upstash;
//   • routes start the check first and await it only after loading their data,
//     so the check overlaps the work the route does anyway;
//   • the check gets at most CHECK_BUDGET_MS — if Upstash is slower, the read is
//     allowed (fail-open), never delayed;
//   • the Audit Log / Sentry writes run after the response is sent (`after()`).
// No Upstash configured = guard off, same fail-open rule as the other limits.

export type ReadArea = 'rates' | 'recommend' | 'promotions' | 'knowledge' | 'research'

interface AreaLimits { label: string; burst: number; watch: number; daily: number }

export const READ_LIMITS: Record<ReadArea, AreaLimits> = {
    // GET /api/insurance/rates — the Rates page, once per visit (busy agent: ~10–20/day).
    rates:      { label: 'Rates',           burst: 100, watch: 150,  daily: 1000 },
    // POST /api/insurance/rates/recommend — Step 4, once per change of case figures (debounced; ~100–200/day).
    recommend:  { label: 'Step 4 packages', burst: 500, watch: 1500, daily: 10000 },
    // GET /api/insurance/promotions — dashboard banner, once per visit (~20–30/day).
    promotions: { label: 'Bank promotions', burst: 150, watch: 300,  daily: 2000 },
    // Knowledge search / ask / contextual — once per question (~20–40/day).
    knowledge:  { label: 'Knowledge',       burst: 150, watch: 300,  daily: 2000 },
    // Banks' Insights list + archived report PDFs (~5–10/day).
    research:   { label: "Banks' Insights", burst: 100, watch: 150,  daily: 1000 },
}

/** Longest the limit check may add to a request; slower than this = allowed. */
export const CHECK_BUDGET_MS = 300

export type ReadVerdict = 'ok' | 'watch' | 'blocked_burst' | 'blocked_daily'

/** Pure decision, given the two window results (null = limiting off). */
export function readVerdict(
    area: ReadArea,
    burst: { success: boolean } | null,
    daily: { success: boolean; remaining: number } | null,
): ReadVerdict {
    if (burst && !burst.success) return 'blocked_burst'
    if (!daily) return 'ok'
    if (!daily.success) return 'blocked_daily'
    const used = READ_LIMITS[area].daily - daily.remaining
    return used >= READ_LIMITS[area].watch ? 'watch' : 'ok'
}

const MESSAGES: Record<'blocked_burst' | 'blocked_daily', string> = {
    blocked_burst: 'Too many requests in a short time. Please wait a few minutes and try again.',
    blocked_daily: "You've reached today's limit for this. It resets within 24 hours; contact an admin if you need it sooner.",
}

const REASONS: Record<Exclude<ReadVerdict, 'ok'>, string> = {
    watch: 'Much heavier use than normal',
    blocked_burst: 'Blocked: too many requests in 10 minutes',
    blocked_daily: 'Blocked: daily limit reached',
}

/** Singapore calendar day, for "once per day" de-duplication. */
function sgtDay(): string {
    return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
}

async function record(userId: string, area: ReadArea, verdict: Exclude<ReadVerdict, 'ok'>, usedToday: number | null) {
    // One entry per user, area, verdict and day; the TTL outlives the day.
    if (!(await claimOnce(`readflag:${area}:${verdict}:${userId}:${sgtDay()}`, 2 * 86400))) return
    const { label, daily } = READ_LIMITS[area]
    await logAdminAction({
        actorId: userId,
        action: 'unusual_data_use',
        targetType: 'user',
        targetId: userId,
        details: { area: label, reason: REASONS[verdict], reads_today: usedToday, daily_limit: daily },
    })
    if (verdict !== 'watch') {
        Sentry.captureMessage(`Data read limit reached: ${label} (${verdict})`, { level: 'warning', user: { id: userId } })
    }
}

/** Run `task` after the response is sent; outside a request (tests) just start it. */
function afterResponse(task: () => Promise<void>) {
    const safe = () => task().catch(err => console.error('[dataReads] failed to record', err))
    try {
        after(safe)
    } catch {
        void safe()
    }
}

let slowWarned = 0

/** Both windows in one parallel round trip, capped at CHECK_BUDGET_MS. */
async function checkBoth(area: ReadArea, userId: string): Promise<[WindowResult | null, WindowResult | null]> {
    const { burst, daily } = READ_LIMITS[area]
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), CHECK_BUDGET_MS) })
    const both = Promise.all([
        checkWindow(`read-burst:${area}`, burst, '10 m', userId),
        checkWindow(`read-daily:${area}`, daily, '1 d', userId),
    ])
    const res = await Promise.race([both, timeout])
    clearTimeout(timer)
    if (res) return res
    // Too slow: allow. Warn at most once a minute per instance so logs stay readable.
    if (Date.now() - slowWarned > 60_000) {
        slowWarned = Date.now()
        console.warn(`[dataReads] limit check took over ${CHECK_BUDGET_MS}ms, allowing reads unchecked (is Upstash in the same region as Vercel?)`)
    }
    return [null, null]
}

/**
 * Start it right after auth, await it after loading the data, before responding:
 *
 *   const guard = guardDataRead(user.id, 'rates', isAdmin(profile.role))
 *   const data = await loadSomething()
 *   const limited = await guard
 *   if (limited) return limited
 *
 * Resolves to a 429 response when the read is refused, otherwise null.
 * Never rejects, so a route that returns early without awaiting it is safe.
 */
export async function guardDataRead(userId: string, area: ReadArea, admin = false): Promise<NextResponse | null> {
    if (admin) return null
    try {
        const [burstRes, dailyRes] = await checkBoth(area, userId)
        const verdict = readVerdict(area, burstRes, dailyRes)
        if (verdict === 'ok') return null

        const usedToday = dailyRes ? READ_LIMITS[area].daily - dailyRes.remaining : null
        afterResponse(() => record(userId, area, verdict, usedToday))
        if (verdict === 'watch') return null

        const reset = verdict === 'blocked_burst' ? burstRes!.reset : dailyRes!.reset
        const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000))
        return NextResponse.json({ error: MESSAGES[verdict] }, { status: 429, headers: { 'Retry-After': String(retryAfter) } })
    } catch (err) {
        console.error('[dataReads] guard failed, allowing read', err)
        return null
    }
}
