import { describe, expect, it } from 'vitest'
import { dueLabel, followUpTab, groupFollowUps, urgentFollowUpTab } from '../followUpTabs'

const today = '2026-12-24'
const c = (id: string, follow_up_date: string) => ({ id, follow_up_date })

describe('Follow Up tabs', () => {
    it('a follow-up due today is Today, not Overdue', () => {
        expect(followUpTab('2026-12-24', today)).toBe('today')
        expect(followUpTab('2026-12-23', today)).toBe('overdue')
        expect(followUpTab('2026-12-25', today)).toBe('upcoming')
    })

    it('reads timestamps by their date', () => {
        expect(followUpTab('2026-12-24T00:00:00+00:00', today)).toBe('today')
    })

    it('groups every case once, soonest first', () => {
        const g = groupFollowUps([c('a', '2027-02-01'), c('b', '2026-12-20'), c('d', '2026-12-24'), c('e', '2026-11-01'), c('f', '2026-12-30')], today)
        expect(g.overdue.map(x => x.id)).toEqual(['e', 'b'])
        expect(g.today.map(x => x.id)).toEqual(['d'])
        expect(g.upcoming.map(x => x.id)).toEqual(['f', 'a'])
    })

    it('picks the most urgent tab that has cases', () => {
        expect(urgentFollowUpTab(groupFollowUps([c('a', '2027-02-01'), c('b', '2026-12-24')], today))).toBe('today')
        expect(urgentFollowUpTab(groupFollowUps([c('b', '2026-12-24')], today), 'today')).toBeNull()
        expect(urgentFollowUpTab(groupFollowUps([], today))).toBeNull()
    })

    it('says how far away the date is', () => {
        expect(dueLabel('2026-12-24', today)).toBe('Due today')
        expect(dueLabel('2026-12-23', today)).toBe('1 day overdue')
        expect(dueLabel('2027-01-05', today)).toBe('in 12 days')
    })
})
