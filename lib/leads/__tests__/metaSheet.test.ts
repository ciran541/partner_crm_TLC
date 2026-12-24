import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { beforeEach, describe, expect, it } from 'vitest'
import { parseLead } from '@/lib/leads/payload'
import { SHEETS } from './sheets.fixture'

/** Runs scripts/google-apps-script/MetaLeads.gs on a pretend sheet, and reads what it sends with HUB's own reader. */
const code = readFileSync('scripts/google-apps-script/MetaLeads.gs', 'utf8')
const KEY = `hub_${'a'.repeat(64)}`
const NOW = Date.parse('2026-12-24T18:00:00+08:00')
const { headers } = SHEETS['Meta leads']
type Cell = string | number | Date | null

let cells: Cell[][], sent: Record<string, unknown>[], answer: (n: number) => { code: number; body?: string } | 'down'
let replies: (string | null)[], alerts: string[], yes: boolean, props: Record<string, string>, timers: string[], onSend: () => void
let gs: { setUp(): void; send(): { sent: number; refused: number; problem: string }; sendNewLeads(): void }

const day = (d: string) => new Date(`${d}T00:00:00+08:00`)
const sgt = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19)
const show = (v: Cell) => v == null ? '' : v instanceof Date ? sgt(v).slice(0, 10).split('-').reverse().join('/') : typeof v === 'number' && v > 1e9 ? '6.59E+09' : String(v)
const lead = (o: Record<string, Cell>): Cell[] => headers.map(h => o[h] ?? null)
const tan = { 'Enquiry Date': day('2026-12-24'), EnquiryTime: '14:20:00', 'Ad Name': 'Refi A', Status: 'NEW', NAME: 'Test One', EMAIL: 'one@example.com', PHONE: 'p:+6591110001', 'Loan Amount': '$400,000', 'CURRENT BANK': 'DBS' }
const hub = () => { const i = cells[0].indexOf('HUB'); return cells.slice(1).map(r => String(r[i] ?? '')) }

beforeEach(() => {
    sent = []; answer = () => ({ code: 201 }); replies = []; alerts = []; yes = true; props = {}; timers = []; onSend = () => {}
    const range = (r: number, c: number, h = 1, w = 1) => {
        const get = <T,>(f: (v: Cell) => T) => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => f(cells[r - 1 + i]?.[c - 1 + j] ?? null)))
        const self = { getDisplayValues: () => get(show), getValues: () => get(v => v ?? ''), setValue: (v: Cell) => { cells[r - 1][c - 1] = v; return self }, setFontWeight: () => self }
        return self
    }
    const width = () => Math.max(...cells.map(r => r.reduce((n: number, v, i) => v == null || v === '' ? n : i + 1, 0)))
    const sheet = { getName: () => 'Leads', getSheetId: () => 7, getLastColumn: width, getMaxColumns: () => 99, getLastRow: () => cells.length, getRange: range }
    const ui = {
        Button: { OK: 'ok', YES: 'yes' }, ButtonSet: {},
        prompt: () => { const r = replies.shift(); return { getSelectedButton: () => r == null ? 'cancel' : 'ok', getResponseText: () => r ?? '' } },
        alert: (...a: string[]) => { alerts.push(a.join(' ')); return yes ? 'yes' : 'no' },
    }
    const world = {
        SpreadsheetApp: { getUi: () => ui, getActiveSheet: () => sheet, getActiveSpreadsheet: () => ({ getSheets: () => [sheet], getSpreadsheetTimeZone: () => 'Asia/Singapore' }), flush: () => {} },
        PropertiesService: { getDocumentProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperties: (p: object) => Object.assign(props, p) }) },
        LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
        ScriptApp: { getProjectTriggers: () => timers.map(t => ({ getHandlerFunction: () => t })), deleteTrigger: () => { timers = [] }, newTrigger: (f: string) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => { timers.push(f) } }) }) }) },
        Utilities: { formatDate: sgt, DigestAlgorithm: {}, Charset: {}, computeDigest: (_a: unknown, t: string) => [...createHash('sha256').update(t).digest()].map(b => b > 127 ? b - 256 : b) },
        UrlFetchApp: {
            fetch: (_u: string, o: { payload: string; headers: Record<string, string>; followRedirects: boolean }) => {
                expect(o.followRedirects).toBe(false)
                const body = JSON.parse(o.payload)
                const empty = !Object.keys(body).length
                const a = o.headers['X-Hub-Key'] !== KEY ? { code: 401 } : empty ? { code: 400 } : (sent.push(body), onSend(), answer(sent.length))
                if (a === 'down') throw new Error('no connection')
                return { getResponseCode: () => a.code, getContentText: () => ('body' in a && a.body) || JSON.stringify({ ok: a.code < 300 }) }
            },
        },
    }
    vm.createContext(world); vm.runInContext(code, world)
    gs = world as unknown as typeof gs
    cells = [[...headers], lead({ ...tan, NAME: 'Old One', PHONE: '91110009' }), lead({ ...tan, NAME: 'Old Two', PHONE: '91110008' })]
})
const setUp = (key: string | null = KEY, from: string | null = '') => { replies = [key, from]; gs.setUp() }

describe('Meta lead sheet → HUB', () => {
    it('leads HUB already has are never sent; one that arrives later is', () => {
        setUp(); gs.sendNewLeads()
        expect(sent).toHaveLength(0)
        expect(hub()).toEqual(['Already in HUB', 'Already in HUB'])
        cells.push(lead(tan)); gs.sendNewLeads(); gs.sendNewLeads()
        expect(sent).toHaveLength(1)
        expect(hub()[2]).toMatch(/^Sent /)
        expect(timers).toEqual(['sendNewLeads'])
    })
    it('HUB reads the row correctly, without the team’s own Status', () => {
        setUp(); cells.push(lead(tan)); gs.send()
        expect(parseLead(sent[0], NOW)).toMatchObject({
            source: 'Facebook_Lead', name: 'Test One', mobileKey: '91110001', email: 'one@example.com', receivedAt: '2026-12-24T06:20:00.000Z', externalId: expect.stringMatching(/^sheet-[0-9a-f]{32}$/),
            answers: [{ label: 'Ad Name', value: 'Refi A' }, { label: 'Loan Amount', value: '$400,000' }, { label: 'CURRENT BANK', value: 'DBS' }].map(a => ({ ...a, label: expect.stringMatching(new RegExp(`^${a.label}$`, 'i')) })),
        })
    })
    it('a phone typed as a number, and a text date with an AM/PM time', () => {
        setUp(); cells.push(lead({ ...tan, PHONE: 6591110001, 'Enquiry Date': '24/12/2026', EnquiryTime: '2:20:00 PM' })); gs.send()
        expect(parseLead(sent[0], NOW)).toMatchObject({ mobileKey: '91110001', receivedAt: '2026-12-24T06:20:00.000Z' })
    })
    it('starts from the row given', () => {
        setUp(KEY, '3'); gs.send()
        expect(sent).toHaveLength(1)
        expect(hub()).toEqual(['Already in HUB', expect.stringMatching(/^Sent/)])
    })
    it.each([['HUB is down', () => 'down' as const], ['an error', () => ({ code: 500 })], ['a redirect', () => ({ code: 308 })], ['a web page that says 200', () => ({ code: 200, body: '<html>' })]])('%s: kept, then sent again with the same id', (_n, reply) => {
        setUp(); cells.push(lead(tan), lead({ ...tan, NAME: 'Test Two', PHONE: '91110002' }))
        answer = reply
        expect(() => gs.sendNewLeads()).toThrow(/sent again automatically/)
        expect(sent).toHaveLength(1)
        expect(hub()[2]).toMatch(/^Waiting/)
        answer = () => ({ code: 201 }); gs.sendNewLeads()
        expect(sent).toHaveLength(3)
        expect(sent[1]).toEqual(sent[0])
        expect(hub().slice(2).every(h => h.startsWith('Sent'))).toBe(true)
    })
    it('one row HUB can’t read does not hold up the others', () => {
        setUp(); cells.push(lead(tan), lead({ ...tan, NAME: 'Test Two' })); answer = n => ({ code: n === 1 ? 400 : 201 })
        expect(gs.send()).toMatchObject({ sent: 1, refused: 1, problem: '' })
    })
    it('a changed key stops everything and says so', () => {
        setUp(); cells.push(lead(tan)); props.KEY = `hub_${'b'.repeat(64)}`
        expect(() => gs.sendNewLeads()).toThrow(/key/)
        expect(hub()[2]).toMatch(/^Waiting/)
    })
    it('a sheet sorted while sending never marks the wrong lead as sent', () => {
        setUp(); cells.push(lead(tan), lead({ ...tan, NAME: 'Test Two', PHONE: '91110002' }))
        onSend = () => { onSend = () => {}; cells.splice(3, 2, cells[4], cells[3]) }
        gs.send(); expect(hub().slice(2)).toEqual(['', ''])
        gs.send(); expect(hub().slice(2).every(h => h.startsWith('Sent'))).toBe(true)
        expect(new Set(sent.map(s => s['Submission ID'])).size).toBe(2)
    })
    it('a deleted or cleared HUB column sends nothing', () => {
        setUp(); const i = cells[0].indexOf('HUB')
        cells.forEach(r => r.splice(i, 1))
        expect(() => gs.sendNewLeads()).toThrow(/column is missing/)
        cells = [[...headers, 'HUB'], ...Array.from({ length: 101 }, (_, n) => lead({ ...tan, PHONE: String(91110000 + n) }))]
        expect(() => gs.sendNewLeads()).toThrow(/cleared by mistake/)
        expect(sent).toHaveLength(0)
    })
    it('a row still being filled in waits for its phone or email', () => {
        setUp(); cells.push(lead({ NAME: 'Test One' })); gs.sendNewLeads()
        expect(sent).toHaveLength(0)
        cells[3][headers.indexOf('PHONE')] = '91110001'; gs.sendNewLeads()
        expect(sent).toHaveLength(1)
    })
    it('set up refuses a wrong key or row, and asks before sending many', () => {
        setUp('hello'); setUp(`hub_${'b'.repeat(64)}`); setUp(KEY, 'last'); setUp(null); setUp(KEY, null)
        cells.push(...Array.from({ length: 30 }, (_, n) => lead({ ...tan, PHONE: String(91110100 + n) })))
        yes = false; setUp(KEY, '2')
        expect(alerts.at(-1)).toContain('Send 32 leads?')
        expect([cells[0].includes('HUB'), timers, props]).toEqual([false, [], {}])
    })
    it('setting up twice keeps the marks and one timer', () => {
        setUp(); cells.push(lead(tan)); gs.send(); setUp('')
        expect(hub()).toEqual(['Already in HUB', 'Already in HUB', expect.stringMatching(/^Sent/)])
        expect(timers).toHaveLength(1)
    })
})
