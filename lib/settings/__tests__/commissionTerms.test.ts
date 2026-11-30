import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { calculateCommission } from '@/lib/property/commission'
import {
    DEFAULT_TERMS, caseCommission, caseTerms, commissionWithFee, commissionTotals, currentTerms, CORRECTION_FEE,
} from '@/lib/insurance/commission'
import { closedWonTotals } from '@/lib/insurance/closedWon'
import {
    DEFAULT_SETTINGS, MONEY_FIELDS, applySettingsPatch, formatMoneySetting, parseMoneyInput, parseSettings, settingChanges,
} from '@/lib/settings/schema'
import type { Case } from '@/lib/types'

// Phase B: the rate / share / fee became settings. Before any admin edit every
// figure must be exactly what it was, and afterwards a closed case keeps the
// terms it closed on.

const round2 = (v: number) => Math.round(v * 100) / 100
/** The formula HUB used before settings, typed out independently. */
function oldCommission(loan: number, fee = 0) {
    const gross = round2(loan * 0.0015)
    const agent = round2(gross * 0.9)
    const tlc = round2(gross * 0.1)
    const f = Math.max(0, Math.round(fee * 100) / 100)
    return { gross, agent: round2(agent - f), tlc: round2(tlc + f), correctionFee: f }
}

describe('default terms = the old constants, figure for figure', () => {
    it('over thousands of loans and fees, half-cent cases included', () => {
        const loans = [0, 1, 3, 33.33, 333.33, 1_000, 99_999.99, 123_456.78, 1_000_000, 1_234_567, 3_000_000]
        for (let i = 0; i < 3000; i++) loans.push(Math.round((i * 7919.37) % 5_000_000 * 100) / 100)
        for (const loan of loans) {
            for (const fee of [0, 50, 12.345]) {
                expect(commissionWithFee(loan, fee)).toEqual(oldCommission(loan, fee))
                expect(commissionWithFee(loan, fee, DEFAULT_TERMS)).toEqual(oldCommission(loan, fee))
            }
            const old = oldCommission(loan)
            expect(calculateCommission(loan)).toEqual({ gross: old.gross, agent: old.agent, tlc: old.tlc })
        }
    })
    it('settings defaults are the same numbers', () => {
        expect(currentTerms(DEFAULT_SETTINGS)).toEqual(DEFAULT_TERMS)
        expect(DEFAULT_TERMS).toEqual({ rate: 0.0015, share: 0.9 })
        expect(DEFAULT_SETTINGS.correctionFee).toBe(CORRECTION_FEE)
        expect(CORRECTION_FEE).toBe(50)
    })
    it('TLC share stays exact for other splits (1 − share is not left as a float)', () => {
        expect(calculateCommission(1_000_000, 0.0015, 0.85)).toEqual({ gross: 1500, agent: 1275, tlc: 225 })
        expect(calculateCommission(333.33, 0.0015, 0.7).tlc).toBe(0.15)
    })
})

describe('a closed case keeps its own terms', () => {
    const later = { rate: 0.002, share: 0.8 }   // the company raised the rate after this case closed
    const closed = { stage: 'Closed Won', case_type: 'Refinancing', client_name: 'Tan', commission_status: 'unpaid',
        closed_won_data: { original_loan_total: 1_000_000 }, commission_rate: 0.0015, agent_share: 0.9, correction_fee: 0 } as unknown as Case
    const open = { stage: 'Pending Docs', case_type: 'Refinancing', client_name: 'Lim', existing_loan_amount: 1_000_000 } as unknown as Case

    it('closed: frozen terms win over the current setting', () => {
        expect(caseTerms(closed, later)).toEqual({ rate: 0.0015, share: 0.9 })
        expect(caseCommission(closed, later).agent).toBe(1350)
    })
    it('open: follows the current setting', () => {
        expect(caseTerms(open, later)).toEqual(later)
        expect(caseCommission(open, later).agent).toBe(1600)
    })
    it('numeric strings from the DB are read, junk falls back', () => {
        expect(caseTerms({ commission_rate: '0.0015', agent_share: '0.9000' }, later)).toEqual({ rate: 0.0015, share: 0.9 })
        expect(caseTerms({ commission_rate: 'x', agent_share: 2 }, later)).toEqual(later)
    })
    it('totals mix both correctly', () => {
        const t = commissionTotals([closed, open], later)
        expect(t.closedUnpaid).toBe(1350)
        expect(t.open).toBe(1600)
    })
    it('closing preview: this close at its terms, next cycle at the current ones', () => {
        const loans = [{ kind: 'home', amount: 1_000_000, tenure: 25 }] as Parameters<typeof closedWonTotals>[0]
        const tot = closedWonTotals(loans, [], 0, null, DEFAULT_TERMS, later)
        expect(tot.thisCommission.agent).toBe(1350)
        expect(closedWonTotals(loans, [], 0, null).thisCommission).toEqual(calculateCommission(1_000_000))
    })
})

describe('money settings', () => {
    const [rate, share, fee] = MONEY_FIELDS
    it('admin input ↔ stored value', () => {
        expect(parseMoneyInput(rate, '0.15')).toBe(0.0015)
        expect(parseMoneyInput(rate, '0.15%')).toBe(0.0015)
        expect(parseMoneyInput(share, '90')).toBe(0.9)
        expect(parseMoneyInput(fee, '$50')).toBe(50)
        expect(parseMoneyInput(rate, '5')).toBeNull()        // 5% is out of range
        expect(parseMoneyInput(share, '-1')).toBeNull()
        expect(parseMoneyInput(fee, 'abc')).toBeNull()
        expect(formatMoneySetting(rate, 0.0015)).toBe('0.15%')
        expect(formatMoneySetting(share, 0.9)).toBe('90%')
        expect(formatMoneySetting(fee, 50)).toBe('$50')
    })
    it('validated, rounded and described for the Audit Log', () => {
        expect(applySettingsPatch(DEFAULT_SETTINGS, { commissionRate: 0.5 })).toMatch(/between 0.01% and 2%/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { agentShare: '0.9' })).toMatch(/between/)
        const next = applySettingsPatch(DEFAULT_SETTINGS, { commissionRate: 0.0018, agentShare: 0.85, correctionFee: 80 })
        if (typeof next === 'string') throw new Error(next)
        expect(settingChanges(DEFAULT_SETTINGS, next)).toEqual([
            { label: 'Bank commission rate', from: '0.15%', to: '0.18%' },
            { label: 'Agent’s share of the commission', from: '90%', to: '85%' },
            { label: 'Correction fee', from: '$50', to: '$80' },
        ])
    })
    it('a bad stored value falls back to the default', () => {
        expect(parseSettings({ commissionRate: 3, agentShare: 'x', correctionFee: -5 })).toMatchObject(
            { commissionRate: 0.0015, agentShare: 0.9, correctionFee: 50 })
    })
})

describe('SQL: no function still has the rate typed in', () => {
    // For every SQL function, take its LATEST definition across all migrations;
    // none may still contain 0.0015 or 0.90 outside the two helpers that hold
    // the defaults. Re-creating a function from an older migration would fail here.
    const dir = join(process.cwd(), 'supabase/migrations')
    const latest = new Map<string, string>()
    for (const f of readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort()) {
        const s = readFileSync(join(dir, f), 'utf8')
        for (const m of s.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_0-9]+)\s*\(/g)) {
            const first = s.indexOf('$$', m.index!)
            latest.set(m[1], s.slice(m.index!, s.indexOf('$$', first + 2)))
        }
    }
    it.each([...latest.keys()].filter(n => !['org_commission_rate', 'org_agent_share'].includes(n)))('%s', name => {
        const code = latest.get(name)!.replace(/--[^\n]*/g, '')
        expect(code).not.toMatch(/0\.0015|\b0\.90?\b(?!\d)/)
    })
    it('the stamp backfill and defaults are 0.15% / 90%', () => {
        const sql = readFileSync(join(dir, '20261222000000_commission_terms.sql'), 'utf8')
        expect(sql).toContain("UPDATE public.cases SET commission_rate = 0.0015, agent_share = 0.90\nWHERE stage = 'Closed Won'")
        expect(sql).toContain("'commissionRate'), 0.0015)")
        expect(sql).toContain("'agentShare'), 0.90)")
    })
})
