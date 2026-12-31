import { describe, expect, it } from 'vitest'
import { caseCounts, earningsOf, matchesSearch, money } from '../caseDisplay'
import { loadAllCases, PAGE_SIZE, type CasesSoFar } from '../loadAllCases'

describe('earningsOf', () => {
    it('pending + confirmed + paid always add up to the total', () => {
        const e = earningsOf([
            { agent_commission_amount: 540, commission_status: 'pending' },
            { agent_commission_amount: 607.5, commission_status: 'confirmed' },
            { agent_commission_amount: 1000, commission_status: 'paid' },
            { agent_commission_amount: undefined, commission_status: 'pending' },
        ])
        expect(e).toEqual({ total: 2147.5, pending: 540, confirmed: 607.5, paid: 1000 })
        expect(e.pending + e.confirmed + e.paid).toBe(e.total)
    })
})

describe('money', () => {
    it('shows a real zero, and cents only when there are some', () => {
        expect(money(0)).toBe('$0')
        expect(money(540)).toBe('$540')
        expect(money(607.5)).toBe('$607.50')
        expect(money(1234567)).toBe('$1,234,567')
    })
})

describe('caseCounts', () => {
    it('counts lock-ins ending from today up to the limit', () => {
        const at = (lockin_confirmed_date?: string) => ({ status: 'submitted' as const, lockin_confirmed_date })
        const n = caseCounts([at('2026-12-23'), at('2026-12-24'), at('2027-03-24'), at('2027-03-25'), at()], '2026-12-24', '2027-03-24')
        expect(n.expiring).toBe(2)
        expect(n.active).toBe(5)
    })
})

describe('matchesSearch', () => {
    const c = { client_name: 'Tan Ah Kow', client_mobile: '+65 9123 4567', client_email: 'tan@example.com', property_address: '1 Example Road', agent_name: 'Sample Agent' }
    it('finds by name, mobile, email, address and agent', () => {
        for (const q of ['', '  ', 'ah kow', '91234567', '9123 4567', '+65 9123', 'TAN@', 'example road', 'sample']) expect(matchesSearch(c, q), q).toBe(true)
    })
    it('does not match other clients', () => {
        for (const q of ['lim', '8123', '-']) expect(matchesSearch(c, q), q).toBe(false)
    })
})

describe('loadAllCases', () => {
    const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: String(from + i) }))
    const run = async (total: number, shift = 0) => {
        const asked: number[] = []
        const got: CasesSoFar<{ id: string }>[] = []
        await loadAllCases(async page => {
            asked.push(page)
            const start = (page - 1) * PAGE_SIZE - (page > 1 ? shift : 0)
            return { data: rows(start, Math.max(0, Math.min(PAGE_SIZE, total - start))), count: total }
        }, s => got.push(s))
        return { asked, got, last: got[got.length - 1] }
    }

    it('one request for up to 100 cases, including none', async () => {
        expect((await run(0)).asked).toEqual([1])
        expect((await run(100)).asked).toEqual([1])
        expect((await run(0)).last).toEqual({ cases: [], isAdmin: false, complete: true })
    })
    it('reads past 100, showing the first page at once', async () => {
        const { asked, got, last } = await run(250)
        expect(asked).toEqual([1, 2, 3])
        expect(got[0].complete).toBe(false)
        expect(got[0].cases).toHaveLength(100)
        expect(last.complete).toBe(true)
        expect(last.cases).toHaveLength(250)
    })
    it('keeps each case once when a new one shifts the pages', async () => {
        const { last } = await run(150, 1)
        expect(new Set(last.cases.map(c => c.id)).size).toBe(last.cases.length)
        expect(last.cases).toHaveLength(150)
    })
    it('a failed page is a failure, not a short list', async () => {
        const got: CasesSoFar<{ id: string }>[] = []
        await expect(loadAllCases(async page => {
            if (page === 2) throw new Error('down')
            return { data: rows(0, 100), count: 150 }
        }, s => got.push(s))).rejects.toThrow('down')
        expect(got.map(g => g.complete)).toEqual([false])
    })
})
