import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import { NextResponse } from 'next/server'

/**
 * Named limits. Each tier gets its own Ratelimit instance because the window
 * is fixed at construction time.
 *
 *  auth  — unauthenticated endpoints (signup, password reset). Deliberately
 *          tight; these are abuse targets and a real person hits them once.
 *  ai    — authenticated endpoints that spend money per call (LLM). Loose
 *          enough that no honest agent will notice, tight enough that a runaway
 *          client loop or a script can't run up a bill unbounded.
 *  heavy — authenticated endpoints that burn serious compute per call
 *          (compare-pdf launches chromium, ~1GB and multiple seconds).
 *  email — authenticated endpoints that email a CLIENT (doc requests). Far
 *          above a real day's use; stops a loop from spamming clients.
 */
const TIERS = {
    auth: { tokens: 5, window: '10 m' },
    ai: { tokens: 30, window: '1 h' },
    heavy: { tokens: 20, window: '1 h' },
    email: { tokens: 30, window: '1 h' },
} as const

export type RateLimitTier = keyof typeof TIERS

const instances = new Map<RateLimitTier, Ratelimit | null>()
let redis: Redis | null | undefined

function getRedis(): Redis | null {
    if (redis !== undefined) return redis

    const url = process.env.UPSTASH_REDIS_REST_URL
    const token = process.env.UPSTASH_REDIS_REST_TOKEN
    if (!url || !token) {
        console.warn('[rateLimit] UPSTASH_REDIS_REST_URL/TOKEN not set — rate limiting is disabled')
        redis = null
        return redis
    }
    redis = new Redis({ url, token })
    return redis
}

function getRatelimit(tier: RateLimitTier = 'auth'): Ratelimit | null {
    const cached = instances.get(tier)
    if (cached !== undefined) return cached

    const client = getRedis()
    if (!client) {
        instances.set(tier, null)
        return null
    }

    const { tokens, window } = TIERS[tier]
    const instance = new Ratelimit({
        redis: client,
        limiter: Ratelimit.slidingWindow(tokens, window),
        prefix: `ratelimit:${tier}`,
    })
    instances.set(tier, instance)
    return instance
}

function tooMany(reset: number): NextResponse {
    const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000))
    return NextResponse.json(
        { error: 'Too many requests — please try again later.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    )
}

/**
 * Runs the limiter, failing OPEN if Upstash is configured but unreachable.
 *
 * getRedis() already no-ops when the env vars are absent, but a configured-yet-
 * dead Redis (deleted database, DNS failure, Upstash outage) throws straight out
 * of `limit()` instead: its implementation is try/finally with no catch, and the
 * library's own 5s fail-open timeout only rescues a SLOW Redis — a fetch that
 * rejects immediately (ENOTFOUND) wins the Promise.race and rejects with it.
 *
 * Unguarded, that turned every signup and forgot-password call into a 500. Rate
 * limiting is a guardrail around the product, not the product, so degrading to
 * unprotected is the right failure direction — same reasoning as the missing-
 * env-var branch above. Logged loudly so it can't rot unnoticed.
 */
async function checkLimit(rl: Ratelimit, key: string): Promise<NextResponse | null> {
    try {
        const { success, reset } = await rl.limit(key)
        return success ? null : tooMany(reset)
    } catch (err) {
        console.error('[rateLimit] limiter unreachable — allowing request unthrottled', err)
        return null
    }
}

function clientIp(request: Request): string {
    const forwarded = request.headers.get('x-forwarded-for')
    return forwarded?.split(',')[0]?.trim() ?? 'unknown'
}

/**
 * Sliding-window rate limit keyed by route + client IP. No-ops (always
 * allows) if Upstash isn't configured — better to run unprotected than to
 * hard-fail every request when the env vars are missing.
 *
 * Usage in an API route:
 *   const limited = await rateLimitOrResponse(request, 'insurance-signup')
 *   if (limited) return limited
 */
export async function rateLimitOrResponse(request: Request, routeKey: string): Promise<NextResponse | null> {
    const rl = getRatelimit('auth')
    if (!rl) return null

    return checkLimit(rl, `${routeKey}:${clientIp(request)}`)
}

/**
 * Sliding-window rate limit keyed by route + USER id, for routes that have
 * already authenticated the caller.
 *
 * Keyed by user rather than IP on purpose: agents in one office share a public
 * IP, so an IP-keyed limit on an authenticated route would have them consuming
 * each other's budget and locking one another out — a support ticket that looks
 * like a random bug. The user id is also the thing whose cost you actually care
 * about bounding.
 *
 * No-ops (always allows) if Upstash isn't configured, same as the IP variant.
 *
 *   const limited = await rateLimitUser(user.id, 'knowledge-ask', 'ai')
 *   if (limited) return limited
 */
export async function rateLimitUser(
    userId: string,
    routeKey: string,
    tier: RateLimitTier = 'ai',
): Promise<NextResponse | null> {
    const rl = getRatelimit(tier)
    if (!rl) return null

    return checkLimit(rl, `${routeKey}:${userId}`)
}

// ── Named windows (data-read guards) ────────────────────────────────────────
// For callers that need the counts back, not just allow/deny: the data-read
// guard (lib/security/dataReads.ts) flags a user who reads far more than normal
// before they reach the limit. Instances are cached per name + size + window.

type Window = Parameters<typeof Ratelimit.slidingWindow>[1]

export interface WindowResult {
    success: boolean
    limit: number
    remaining: number
    reset: number
}

const windowInstances = new Map<string, Ratelimit>()

/**
 * One sliding-window check. Returns null when limiting is off (no Upstash) or
 * Upstash is unreachable: callers must treat null as "allowed", the same
 * fail-open rule as checkLimit() above.
 */
export async function checkWindow(name: string, tokens: number, window: Window, key: string): Promise<WindowResult | null> {
    const client = getRedis()
    if (!client) return null
    const id = `${name}:${tokens}:${window}`
    let rl = windowInstances.get(id)
    if (!rl) {
        rl = new Ratelimit({ redis: client, limiter: Ratelimit.slidingWindow(tokens, window), prefix: `ratelimit:${name}` })
        windowInstances.set(id, rl)
    }
    try {
        const { success, limit, remaining, reset } = await rl.limit(key)
        return { success, limit, remaining, reset }
    } catch (err) {
        console.error('[rateLimit] limiter unreachable — allowing request unthrottled', err)
        return null
    }
}

/**
 * Per-item cooldown, e.g. "don't email this case's client the same thing twice
 * within a minute" (a double-tap on a slow iPad). Returns a 429 response while
 * `key` is cooling down, else null and starts the cooldown. Fail-open like the
 * other limits: no Upstash or Upstash down = always allowed. Call
 * releaseCooldown(key) if the action then fails, so the agent can retry at once.
 */
export async function claimCooldown(key: string, ttlSeconds: number, message: string): Promise<NextResponse | null> {
    const client = getRedis()
    if (!client) return null
    try {
        const claimed = (await client.set(`cooldown:${key}`, 1, { nx: true, ex: ttlSeconds })) === 'OK'
        return claimed ? null : NextResponse.json({ error: message }, { status: 429 })
    } catch (err) {
        console.error('[rateLimit] cooldown check failed — allowing', err)
        return null
    }
}

export async function releaseCooldown(key: string): Promise<void> {
    const client = getRedis()
    if (!client) return
    try { await client.del(`cooldown:${key}`) } catch { /* expires by itself */ }
}

/**
 * True the FIRST time `key` is claimed within `ttlSeconds`, false afterwards
 * (and false when Redis is off or unreachable). Used to record an event once
 * per user per day instead of on every request.
 */
export async function claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
    const client = getRedis()
    if (!client) return false
    try {
        return (await client.set(key, 1, { nx: true, ex: ttlSeconds })) === 'OK'
    } catch (err) {
        console.error('[rateLimit] claimOnce failed', err)
        return false
    }
}
