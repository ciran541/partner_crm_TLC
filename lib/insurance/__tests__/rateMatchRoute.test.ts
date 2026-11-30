import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MortgagePackage, RateScheduleEntry } from '@/lib/types/rates'
import type { MatchContext, Proposal } from '../rateUpdate'

// The rate desk's matching moved from the browser to POST /api/admin/rates/match
// (IP protection, 2026-11-30). These pin that the route returns exactly what the
// compare screen used to work out itself, for the first comparison and for an
// answered "which product?" question, and that it refuses stale rates.

const mocks = vi.hoisted(() => ({ auth: vi.fn(), ctx: vi.fn() }))
vi.mock('@/lib/auth/requireAdmin', () => ({ requireAdminUser: mocks.auth }))
vi.mock('@/lib/insurance/rateMatchServer', () => ({ loadMatchContext: mocks.ctx }))
vi.mock('@/lib/insurance/promotions', async orig => ({ ...(await orig<object>()), todaySgt: () => '2026-11-25' }))

import { POST } from '@/app/api/admin/rates/match/route'
import { buildLadders } from '../rateLadders'
import { flagDuplicates, matchRead, normalizeRead, phraseOf, resolveItem, withRemovals } from '../rateUpdate'

const f = (rate: number, ...years: number[]): RateScheduleEntry[] => years.map(year => ({ year, type: 'fixed', rate }))
const ta = (reference: string, spread: number): RateScheduleEntry => ({ thereafter: true, type: 'floating', reference, spread })
const pkg = (o: Partial<MortgagePackage>): MortgagePackage => ({
    id: 'x', bank: 'B', property_type: 'HDB / Private', category: 'Fixed', min_loan_size: 500000, package_name: 'B Fixed Rates 3 Years Lock-In',
    lockin_years: 3, rate_schedule: [...f(1.9, 1, 2, 3), ta('3M SORA', 1)], first_year_rate: 1.9, features: ['One free conversion after 12 months'],
    subsidies: null, remarks: null, min_loan_note: null, status: 'published', last_updated: '2026-09-01', confirmed_on: '2026-09-01',
    priority_min_loan: null, restricted_to: null, valid_until: null, product: null, ...o,
})
const flexi = () => [pkg({ id: 'f500', rate_schedule: [...f(1.95, 1, 2, 3), ta('3M SORA', 1)] }), pkg({ id: 'f1m', min_loan_size: 1e6, rate_schedule: [...f(1.93, 1, 2, 3), ta('3M SORA', 1)], features: ['One free conversion after 12 months', 'Partial repayment allowed'] })]
const standard = () => flexi().map(p => ({ ...p, id: `s${p.id}`, features: ['One free conversion after 36 months'] }))
const read = normalizeRead({
    scope: 'partial', categories: [], valid_until: null, notes: [], ignored: [],
    items: [{ action: 'offer', name: '', category: 'Fixed', fixed_years: 3, lockin_years: null, reference: null, mins: [{ property_type: null, min: '500k' }], priority_min: null, restricted_to: null, rates: [{ year: 1, thereafter: false, rate: 1.85, reference: null, spread: null }], features: ['Cash rebate $1,000'], lines: [] }],
})!

/** A fresh context each call, with ids that repeat, so two runs can be compared. */
const context = (packages: MortgagePackage[]): MatchContext => {
    let n = 0
    return { bank: 'B', packages, read, text: null, banker: '', today: '2026-11-25', aliases: [], recent: [], fullList: false, newId: () => `new${++n}` }
}
const post = (body: object) => POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }))
const json = async (r: Response) => JSON.parse(JSON.stringify(await r.json()))

beforeEach(() => {
    vi.resetAllMocks()
    mocks.auth.mockResolvedValue({ authorized: true, userId: 'admin' })
})

describe('POST /api/admin/rates/match', () => {
    it('is admin only', async () => {
        mocks.auth.mockResolvedValue({ authorized: false, response: new Response(null, { status: 403 }) })
        expect((await post({ bank: 'B', read })).status).toBe(403)
        expect(mocks.ctx).not.toHaveBeenCalled()
    })

    it('first comparison = what the screen used to compute, plus unread lines and cash', async () => {
        const packages = flexi()
        mocks.ctx.mockImplementation(async () => ({ ctx: context(packages), stamp: 's1' }))
        const r = await post({ bank: 'B', stamp: 's1', read, text: null, fullList: false })
        expect(r.status).toBe(200)
        const body = await json(r)
        expect(body.proposals).toEqual(JSON.parse(JSON.stringify(matchRead(context(packages)))))
        expect(body.cash).toEqual(['Cash rebate $1,000'])
        expect(body.unread).toEqual([])
    })

    it('an answered question = what the screen used to compute', async () => {
        const packages = [...flexi(), ...standard()]
        mocks.ctx.mockImplementation(async () => ({ ctx: context(packages), stamp: 's1' }))
        const first = (await json(await post({ bank: 'B', stamp: 's1', read }))).proposals as Proposal[]
        expect(first[0].kind).toBe('ask')
        const key = first[0].candidates[1].key
        const phrase = phraseOf(first[0].item!)

        const r = await post({ bank: 'B', stamp: 's1', read, answer: { phrase, ladderKey: key, proposals: first } })
        expect(r.status).toBe(200)

        // The old in-browser answer(), run on the same input.
        const ctx = context(packages)
        const ladder = buildLadders(packages, '2026-11-25').find(l => l.key === key)!
        const ps = JSON.parse(JSON.stringify(first)) as Proposal[]
        const same = ps.filter(x => x.kind === 'ask' && x.item && phraseOf(x.item) === phrase)
        const rest = ps.filter(x => !x.id.startsWith('gone-')).flatMap(x => same.includes(x) ? resolveItem(x.item!, ladder, ctx, x.id) : [x])
        flagDuplicates(rest)
        expect((await json(r)).proposals).toEqual(JSON.parse(JSON.stringify(withRemovals(ctx, rest))))
    })

    it('refuses when the rates changed since the page loaded, or the product is gone', async () => {
        mocks.ctx.mockImplementation(async () => ({ ctx: context(flexi()), stamp: 's2' }))
        expect((await post({ bank: 'B', stamp: 's1', read })).status).toBe(409)
        expect((await post({ bank: 'B', stamp: 's2', read, answer: { phrase: 'x', ladderKey: 'no-such', proposals: [] } })).status).toBe(409)
    })

    it('rejects malformed input', async () => {
        expect((await post({ bank: '', read })).status).toBe(400)
        expect((await post({ bank: 'B', read: { items: 'x' } })).status).toBe(400)
        mocks.ctx.mockImplementation(async () => ({ ctx: context(flexi()), stamp: 's1' }))
        expect((await post({ bank: 'B', stamp: 's1', read, answer: { phrase: 1, proposals: [] } })).status).toBe(400)
    })
})
