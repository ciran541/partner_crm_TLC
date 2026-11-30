import { describe, it, expect, vi, beforeEach } from 'vitest'

const checkWindow = vi.fn()
const claimOnce = vi.fn()
const logAdminAction = vi.fn()
const captureMessage = vi.fn()

vi.mock('@/lib/rateLimit', () => ({ checkWindow: (...a: unknown[]) => checkWindow(...a), claimOnce: (...a: unknown[]) => claimOnce(...a) }))
vi.mock('@/lib/auth/auditLog', () => ({ logAdminAction: (...a: unknown[]) => logAdminAction(...a) }))
vi.mock('@sentry/nextjs', () => ({ captureMessage: (...a: unknown[]) => captureMessage(...a) }))

import { READ_LIMITS, CHECK_BUDGET_MS, readVerdict, guardDataRead, type ReadArea } from '@/lib/security/dataReads'

const areas = Object.keys(READ_LIMITS) as ReadArea[]
const win = (success: boolean, limit: number, remaining: number) => ({ success, limit, remaining, reset: Date.now() + 60_000 })
const flush = () => new Promise(r => setTimeout(r, 0))

beforeEach(() => {
    checkWindow.mockReset(); claimOnce.mockReset(); logAdminAction.mockReset(); captureMessage.mockReset()
    claimOnce.mockResolvedValue(true)
})

describe('READ_LIMITS', () => {
    it.each(areas)('%s: blocks sit far above the watch level and normal use', area => {
        const { burst, watch, daily } = READ_LIMITS[area]
        expect(daily).toBeGreaterThanOrEqual(watch * 3)
        expect(burst).toBeLessThan(daily)
        expect(burst).toBeGreaterThanOrEqual(100)       // nobody taps 100 times in 10 minutes
        expect(daily).toBeGreaterThanOrEqual(1000)
    })
})

describe('readVerdict', () => {
    const daily = (area: ReadArea, used: number) => ({ success: used <= READ_LIMITS[area].daily, remaining: Math.max(READ_LIMITS[area].daily - used, 0) })

    it('allows everything when limiting is off', () => {
        expect(readVerdict('rates', null, null)).toBe('ok')
    })
    it('normal use is ok', () => {
        expect(readVerdict('rates', { success: true }, daily('rates', 20))).toBe('ok')
    })
    it('flags (but allows) heavy use from the watch level', () => {
        const { watch } = READ_LIMITS.knowledge
        expect(readVerdict('knowledge', { success: true }, daily('knowledge', watch - 1))).toBe('ok')
        expect(readVerdict('knowledge', { success: true }, daily('knowledge', watch))).toBe('watch')
    })
    it('burst refusal wins over the daily window', () => {
        expect(readVerdict('rates', { success: false }, daily('rates', 1))).toBe('blocked_burst')
        expect(readVerdict('rates', { success: true }, { success: false, remaining: 0 })).toBe('blocked_daily')
    })
})

describe('guardDataRead', () => {
    it('never limits admins (no Upstash call at all)', async () => {
        expect(await guardDataRead('u1', 'rates', true)).toBeNull()
        expect(checkWindow).not.toHaveBeenCalled()
    })

    it('allows when limiting is off', async () => {
        checkWindow.mockResolvedValue(null)
        expect(await guardDataRead('u1', 'rates')).toBeNull()
    })

    it('checks both windows in parallel (one round trip)', async () => {
        let inFlight = 0, maxInFlight = 0
        checkWindow.mockImplementation(async () => {
            inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
            await new Promise(r => setTimeout(r, 20))
            inFlight--
            return win(true, 1000, 999)
        })
        expect(await guardDataRead('u1', 'rates')).toBeNull()
        expect(maxInFlight).toBe(2)
    })

    it('a slow Upstash never delays the read beyond the budget', async () => {
        checkWindow.mockImplementation(() => new Promise(() => {}))   // never answers
        const started = Date.now()
        expect(await guardDataRead('u1', 'rates')).toBeNull()
        expect(Date.now() - started).toBeLessThan(CHECK_BUDGET_MS + 150)
    })

    it('a failing Upstash allows the read', async () => {
        checkWindow.mockRejectedValue(new Error('down'))
        expect(await guardDataRead('u1', 'rates')).toBeNull()
    })

    it('blocks with 429 + Retry-After and records it once', async () => {
        checkWindow.mockResolvedValueOnce(win(false, 100, 0)).mockResolvedValueOnce(win(true, 1000, 500))
        const res = await guardDataRead('u1', 'rates')
        expect(res?.status).toBe(429)
        expect(Number(res?.headers.get('Retry-After'))).toBeGreaterThan(0)
        await flush()
        expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'u1', action: 'unusual_data_use' }))
        expect(captureMessage).toHaveBeenCalled()
    })

    it('watch level allows the read and only logs (no Sentry)', async () => {
        const { daily, watch } = READ_LIMITS.knowledge
        checkWindow.mockResolvedValueOnce(win(true, 150, 100)).mockResolvedValueOnce(win(true, daily, daily - watch))
        expect(await guardDataRead('u1', 'knowledge')).toBeNull()
        await flush()
        expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ details: expect.objectContaining({ reads_today: watch }) }))
        expect(captureMessage).not.toHaveBeenCalled()
    })

    it('a flag already recorded today is not recorded again', async () => {
        claimOnce.mockResolvedValue(false)
        const { daily, watch } = READ_LIMITS.knowledge
        checkWindow.mockResolvedValueOnce(win(true, 150, 100)).mockResolvedValueOnce(win(true, daily, daily - watch - 5))
        expect(await guardDataRead('u1', 'knowledge')).toBeNull()
        await flush()
        expect(logAdminAction).not.toHaveBeenCalled()
    })
})
