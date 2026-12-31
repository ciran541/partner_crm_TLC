import { afterEach, describe, expect, it, vi } from 'vitest'

// A pretend database: just enough of the query builder for these functions.
type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
function from(name: string) {
    const tests: ((r: Row) => boolean)[] = []
    let patch: Row | null = null
    const q = {
        select: () => q, limit: () => q, order: () => q,
        eq: (k: string, v: unknown) => { tests.push(r => (r[k] ?? null) === v); return q },
        is: (k: string, v: unknown) => { tests.push(r => (r[k] ?? null) === v); return q },
        not: (k: string, _op: string, v: unknown) => { tests.push(r => (r[k] ?? null) !== v); return q },
        in: (k: string, v: unknown[]) => { tests.push(r => v.includes(r[k])); return q },
        update: (p: Row) => { patch = p; return q },
        then: (done: (r: { data: Row[]; error: null }) => unknown) => {
            const rows = tables[name].filter(r => tests.every(t => t(r)))
            if (patch) rows.forEach(r => Object.assign(r, patch))
            return Promise.resolve({ data: rows.map(r => ({ ...r })), error: null }).then(done)
        },
    }
    return q
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from }) }))
vi.mock('@/lib/ai/freeFirst', () => ({ callFreeFirst: vi.fn() }))

import { checkRunsOut, citesPage, recheckReason, watchedUrls } from '../knowledgeRecheck'
import { checkPage, settlePages } from '../officialSources'

const ABSD = 'https://www.iras.gov.sg/taxes/stamp-duty/for-property/buying-or-acquiring-property/additional-buyer%27s-stamp-duty-(absd)'
const BSD = 'https://www.iras.gov.sg/taxes/stamp-duty/for-property/buying-or-acquiring-property/buyer%27s-stamp-duty-(bsd)'

describe('citesPage', () => {
    it('knows one page however its link is written', () => {
        expect(citesPage(ABSD.replace('%27', "'"), ABSD)).toBe(true)
        expect(citesPage(`IRAS, see ${ABSD.replace('www.', '')}/?x=1#rates`, ABSD)).toBe(true)
        expect(citesPage(`https://www.mas.gov.sg/a, ${ABSD}`, ABSD)).toBe(true)
    })
    it('never confuses two pages', () => {
        expect(citesPage(BSD, ABSD)).toBe(false)
        expect(citesPage('IRAS website', ABSD)).toBe(false)
        expect(citesPage(null, ABSD)).toBe(false)
    })
})

describe('recheckReason', () => {
    const a = { status: 'published', checked_on: '2026-11-28', source: null as string | null }
    it('lasts a year with a watched page, 90 days with another source, 180 with none', () => {
        expect(checkRunsOut({ ...a, source: ABSD }, [ABSD])).toBe('2027-11-28')
        expect(checkRunsOut({ ...a, source: ABSD }, [])).toBe('2027-02-26')
        expect(checkRunsOut(a, [ABSD])).toBe('2027-05-27')
    })
    it('is due on the day it runs out, not before', () => {
        expect(recheckReason(a, [], '2027-05-26')).toBeNull()
        expect(recheckReason(a, [], '2027-05-27')).toBe('due')
    })
    it('a changed page comes first, and drafts are never due', () => {
        expect(recheckReason({ ...a, source_changed_at: '2026-12-30T01:00:00Z' }, [], '2026-12-30')).toBe('changed')
        expect(recheckReason({ ...a, checked_on: null }, [], '2026-12-30')).toBe('unchecked')
        expect(recheckReason({ ...a, status: 'draft', checked_on: null }, [], '2026-12-30')).toBeNull()
    })
    it('a page HUB cannot open protects nothing', () => {
        expect(watchedUrls([{ url: 'a', status: 'ok' }, { url: 'b', status: 'blocked' }, { url: 'c', status: 'new' }, { url: 'd', status: 'changed' }])).toEqual(['a', 'd'])
    })
})

describe('when an official page changes', () => {
    afterEach(() => vi.unstubAllGlobals())
    const page = (rate: string) => `<main><h1>Additional Buyer's Stamp Duty</h1><p>${`Foreigners buying any residential property pay ${rate}. `.repeat(12)}</p></main>`
    const site = { id: 's', domain: 'iras.gov.sg', name: 'IRAS', bots_allowed: true, note: null }
    const read = async (html: string) => {
        vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(u.endsWith('robots.txt') ? '' : html, { headers: { 'content-type': u.endsWith('robots.txt') ? 'text/plain' : 'text/html' } })))
        return checkPage({ ...tables.official_pages[0], site } as unknown as Parameters<typeof checkPage>[0])
    }
    const get = (id: string) => tables.knowledge_articles.find(a => a.id === id)!

    it("hides HUB's drafts, marks TLC's own but keeps them live, and settles once all are checked", async () => {
        const art = (id: string, o: Row) => ({ id, status: 'published', official_page_id: null, source: null, source_changed_at: null, checked_on: '2026-11-28', ...o })
        tables.official_pages = [{ id: 'p', url: ABSD, status: 'ok', fingerprint: 'old rules', fail_count: 0, title: null }]
        tables.knowledge_articles = [
            art('hub', { official_page_id: 'p', source: ABSD }),
            art('tlc', { source: ABSD.replace('%27', "'") }),
            art('bsd', { source: BSD }),
            art('fees', {}),
        ]
        expect((await read(page('65%'))).outcome).toBe('changed')
        expect(get('hub')).toMatchObject({ status: 'draft', checked_on: null })
        expect(get('tlc')).toMatchObject({ status: 'published', checked_on: '2026-11-28' })
        expect(get('tlc').source_changed_at).toBeTruthy()
        expect([get('bsd').source_changed_at, get('fees').source_changed_at]).toEqual([null, null])

        // One of two checked: the page still needs attention.
        Object.assign(get('hub'), { status: 'published', source_changed_at: null })
        await settlePages({ official_page_id: 'p', source: ABSD })
        expect(tables.official_pages[0].status).toBe('changed')
        get('tlc').source_changed_at = null
        await settlePages({ official_page_id: null, source: get('tlc').source as string })
        expect(tables.official_pages[0].status).toBe('ok')

        // The same page read again marks nothing.
        expect((await read(page('65%'))).outcome).toBe('unchanged')
        expect(get('tlc').source_changed_at).toBeNull()
    })
})
