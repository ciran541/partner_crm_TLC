import { describe, it, expect } from 'vitest'
import { daysFromTodaySgt, oldPaymentDateWarning, todaySgt } from '@/lib/shared/dates'
import { todaySgt as fromPromotions } from '@/lib/insurance/promotions'

// Audit X.2: "today" is the Singapore calendar day, not UTC.
describe('todaySgt', () => {
    it('is already tomorrow in Singapore at 16:00 UTC', () => {
        expect(todaySgt(new Date('2026-12-08T16:00:00Z'))).toBe('2026-12-09')
    })
    it('is still today in Singapore at 15:59 UTC', () => {
        expect(todaySgt(new Date('2026-12-08T15:59:59Z'))).toBe('2026-12-08')
    })
    it('gets the month right on the 1st before 8am SGT (UTC still says last month)', () => {
        const sevenAmSgtOnThe1st = new Date('2026-12-31T23:00:00Z')
        expect(sevenAmSgtOnThe1st.toISOString().slice(0, 10)).toBe('2026-12-31')   // the old way
        expect(todaySgt(sevenAmSgtOnThe1st)).toBe('2027-01-01')
    })
    it('is the same function the older imports use', () => {
        expect(fromPromotions).toBe(todaySgt)
    })
})

describe('daysFromTodaySgt', () => {
    it('counts Singapore calendar days', () => {
        const at = new Date('2026-12-08T17:00:00Z')   // 01:00 on 9 Dec in Singapore
        expect(daysFromTodaySgt(-7, at)).toBe('2026-12-02')
        expect(daysFromTodaySgt(0, at)).toBe('2026-12-09')
    })
})

// Audit 1.6: an old payment date is allowed, but flagged.
describe('oldPaymentDateWarning', () => {
    const now = new Date('2026-12-14T04:00:00Z') // 14 Dec SGT
    it('is quiet up to 60 days back', () => {
        expect(oldPaymentDateWarning('2026-12-14', now)).toBeNull()
        expect(oldPaymentDateWarning('2026-10-15', now)).toBeNull()
        expect(oldPaymentDateWarning('', now)).toBeNull()
    })
    it('warns beyond 60 days', () => {
        expect(oldPaymentDateWarning('2026-10-14', now)).toMatch(/more than 60 days/)
        expect(oldPaymentDateWarning('2002-01-01', now)).not.toBeNull()
    })
})
