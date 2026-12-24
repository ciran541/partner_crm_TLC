import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { SHEETS } from './sheets.fixture'
import { SETTABLE_STATUSES } from '@/lib/leads/leads'
import { buildRows, guessRoles, guessStatus, roleProblems, sheetDateOrder, statusWords, suggestSource, type LeadCell } from '@/lib/leads/upload'
import { dateOrder, readClock, readWhen } from '@/lib/leads/when'
import { leadPrefill } from '@/lib/leads/prefill'
import { readSheet } from '@/lib/insurance/sheetImport'

const NOW = Date.parse('2026-12-24T12:00:00+08:00')
const opts = { order: 'dmy' as const, statuses: {}, noStatus: 'contacted' as const }
const iso = (t: string, o?: 'dmy' | 'mdy') => { const w = readWhen(t, o); return w && `${new Date(w.ms).toISOString()} ${w.precision}` }

describe("TLC's own sheets", () => {
    it.each(Object.entries(SHEETS))('%s: person and date found, every other answer kept', (_name, { headers, row }) => {
        const roles = guessRoles(headers, [row])
        expect(roleProblems(roles)).toEqual([])
        const { rows, noContact, noDate } = buildRows(headers, [row], [2], roles, opts, NOW)
        expect([noContact, noDate, rows.length]).toEqual([[], 0, 1])
        expect(rows[0]).toMatchObject({ name: expect.stringMatching(/^Test \w+$/), mobile: expect.stringMatching(/9111000\d$/), email: expect.stringMatching(/@example\.com$/), precision: 'time' })
        expect(rows[0].received_at.slice(11, 16)).toBe('06:20')   // 2:20 pm in Singapore
        const used = new Set(['name', 'first_name', 'last_name', 'mobile', 'email', 'date', 'time'])
        expect(rows[0].answers).toHaveLength(headers.filter((_h, i) => row[i] != null && !used.has(roles[i])).length)
    })
    it('open as the right case type', () => {
        const type = (n: string) => {
            const { headers, row } = SHEETS[n]
            const [r] = buildRows(headers, [row], [2], guessRoles(headers, [row]), opts, NOW).rows
            return leadPrefill({ name: 'A', mobile: r.mobile, email: null, lead_source: null }, [{ id: '', source_name: n, contact: {}, received_at: r.received_at, answers: r.answers }], ['DBS']).case_type
        }
        expect(Object.keys(SHEETS).map(type)).toEqual(['Refinancing', 'Refinancing', 'Purchase', 'Decouple', 'Purchase', 'Equity Loan', 'Refinancing'])
    })
})

describe('dates', () => {
    it('reads what sheets really contain, as Singapore time', () => {
        for (const t of ['05/03/2025 14:20', '5-3-2025 2:20 PM', '2025-03-05 14:20:00', '5 Mar 2025 14:20', 'Mar 5, 2025, 2:20:00 PM', 'Wed Mar 05 2025 14:20:00 GMT+0800 (Singapore Standard Time)', '2025-03-05T06:20:00.000Z', '45721.597222222'])
            expect(iso(t), t).toBe('2025-03-05T06:20:00.000Z time')
        expect(iso('5/3/25')).toBe('2025-03-04T16:00:00.000Z day')
        expect(iso('3/5/2025 14:20', 'mdy')).toBe('2025-03-05T06:20:00.000Z time')
    })
    it('never guesses', () => { for (const t of ['', 'yesterday', '31/02/2025', '13/13/2025', '5 March', '05/03/2025 25:00', '750000', '91234567']) expect(readWhen(t), t).toBeNull() })
    it('clocks', () => { expect(['14:20', '2.20pm', '12:05 am', '13:00 pm', '9'].map(readClock)).toEqual([51_600_000, 51_600_000, 300_000, null, null]) })
    it('day first or month first: only when the sheet proves it', () => {
        expect(dateOrder(['03/04/2025', '25/04/2025'])).toBe('dmy')
        expect(dateOrder(['03/04/2025 9:00', '04/25/2025 9:00'])).toBe('mdy')
        expect(dateOrder(['03/04/2025'])).toBeNull()
        expect(dateOrder(['2025-04-03'])).toBe('none')
    })
})

describe('rows', () => {
    const headers = ['Status', 'Timestamp', 'Name', 'Email', 'Mobile', 'Loan']
    const build = (rows: LeadCell[][], o = {}) => { const roles = guessRoles(headers, rows); return buildRows(headers, rows, rows.map((_, i) => i + 2), roles, { ...opts, ...o }, NOW) }
    it('newest first, so the latest row gives the status', () => {
        const b = build([['Called', '2024-01-01', 'Old', null, '91234567', 1], ['Not keen', '2025-01-01', 'New', null, '+65 9123 4567', 2]], { statuses: { called: 'contacted', 'not keen': 'lost_not_interested' } })
        expect(b.rows.map(r => [r.name, r.status])).toEqual([['New', 'lost_not_interested'], ['Old', 'contacted']])
        expect(b.people).toEqual([{ k: '91234567', e: null }])
        expect(b.rows[0].answers).toEqual([{ label: 'Status', value: 'Not keen' }, { label: 'Loan', value: '2' }])
    })
    it('rows nobody can be reached on are reported, not saved', () => {
        const b = build([[null, '2024-01-01', 'A', 'none', '12', null], [null, '2024-01-01', 'B', 'b@x.sg', 'n/a', null]])
        expect(b.noContact).toEqual([2])
        expect(b.rows[0].answers).toEqual([{ label: 'Mobile', value: 'n/a' }])
    })
    it('an undated row never looks like a fresh lead, and keeps what was written', () => {
        const b = build([[null, '2024-01-01', 'A', null, '91234567', null], [null, 'last week', 'B', null, '81234567', null], [null, '2031-01-01', 'C', null, '81234568', null]])
        expect(b.noDate).toBe(2)
        expect(new Set(b.rows.map(r => r.received_at)).size).toBe(1)
        expect(b.rows.find(r => r.name === 'B')).toMatchObject({ precision: 'none', answers: [{ label: 'Timestamp', value: 'last week' }] })
    })
    it('counts people like the database: a shared email with two mobiles is two people', () => {
        const at = '2024-01-01'
        expect(build([[null, at, 'A', 'x@x.sg', '91234567', null], [null, at, 'B', 'x@x.sg', '81234567', null], [null, at, 'A', 'x@x.sg', null, null], [null, at, 'C', 'c@x.sg', null, null]]).people).toHaveLength(3)
    })
    it('date order and status words', () => {
        const rows: LeadCell[][] = [['Called', '03/04/2025', 'A', null, '91234567', null], ['called ', '05/04/2025', 'B', null, '91234568', null], ['New', null, 'C', null, '91234569', null]]
        const roles = guessRoles(headers, rows)
        expect(sheetDateOrder(rows, roles)).toBeNull()
        expect(statusWords(rows, roles)).toEqual([{ key: 'called', word: 'Called', count: 2 }, { key: 'new', word: 'New', count: 1 }])
    })
    it('says what is missing', () => {
        expect(roleProblems(['name', 'answer'])).toHaveLength(1)
        expect(roleProblems(['mobile', 'mobile'])).toHaveLength(1)
        expect(roleProblems(['email', 'time'])).toHaveLength(1)
    })
})

it('status words', () => {
    expect(['Called', 'No answer', 'NOT INTERESTED', 'Not keen', 'Wrong number', 'New', 'Not called', 'Interested', 'Closed', 'xyz'].map(guessStatus))
        .toEqual(['contacted', 'contacted', 'lost_not_interested', 'lost_not_interested', 'lost_uncontactable', 'new', 'new', 'contacted', null, null])
    // TLC's own dropdown, word for word (their sheet spells Competitor "Compeitor").
    expect(['NEW', 'ASSIGNED', 'CONTACTED', 'REFERRED', 'CLOSED WON', 'CLOSED LOST - Reprice', 'CLOSED LOST - Not Interested', 'CLOSED LOST - Not Eligible', 'CLOSED LOST - Compeitor', 'CLOSED LOST - Uncontactable', 'Fake', 'Not Qualified', 'Did not send enquiry', 'Duplicate'].map(guessStatus))
        .toEqual(SETTABLE_STATUSES)
})
it('suggests the source from the file or tab', () => {
    expect(suggestSource('Website leads - Decoupling calculator.csv', undefined)).toBe('Decoupling calculator')
    expect(suggestSource('BUC calculator - Sheet1.csv', undefined)).toBe('BUC calculator')
    expect(suggestSource('BUC calculator (2).xlsx', 'Sheet1')).toBe('BUC calculator')
    expect(suggestSource('All leads.xlsx', 'Meta leads')).toBe('Meta leads')
})

it('Excel: keeps times, link addresses and percentages, and can open another tab; cases read as before', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Meta')
    ws.addRow(['Enquiry Date', 'EnquiryTime', 'Name', 'Mobile', 'Rate', 'PDF', 'PDF 2', 'Timestamp'])
    ws.addRow([new Date(Date.UTC(2025, 2, 5)), new Date(Date.UTC(1899, 11, 30, 14, 20)), 'A', 91234567, 0.026, { text: 'Report', hyperlink: 'https://x.sg/a.pdf' }, { formula: 'HYPERLINK("https://x.sg/b.pdf","Open")', result: 'Open' }, new Date(Date.UTC(2025, 2, 5, 14, 20, 0))])
    ws.getCell('E2').numFmt = '0.0%'
    wb.addWorksheet('BUC').addRows([['Name', 'Mobile'], ['B', '81234567']])
    const buf = (await wb.xlsx.writeBuffer()) as ArrayBuffer
    const seen = await readSheet(buf, 'x.xlsx', { asSeen: true })
    expect(seen.ok && [seen.rows[0], seen.tabs]).toEqual([['2025-03-05', '14:20:00', 'A', 91234567, '2.6%', 'https://x.sg/a.pdf', 'https://x.sg/b.pdf', '2025-03-05 14:20:00'], ['Meta', 'BUC']])
    const other = await readSheet(buf, 'x.xlsx', { asSeen: true, tab: 'BUC' })
    expect(other.ok && other.rows).toEqual([['B', '81234567']])
    const cases = await readSheet(buf, 'x.xlsx')
    expect(cases.ok && [cases.rows[0][0], cases.rows[0][5], cases.rows[0][7]]).toEqual(['2025-03-05', 'Report', '2025-03-05'])
})
