import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ASK_KINDS, shouldCount, usageTotals } from '../knowledgeUsage'

it('the database allows exactly the answer types HUB counts', () => {
    const dir = 'supabase/migrations'
    const list = readdirSync(dir).sort().map(f => readFileSync(`${dir}/${f}`, 'utf8').match(/knowledge_usage_kind_check CHECK \(kind IN \(([^)]*)\)/)?.[1]).filter(Boolean).at(-1)!
    expect([...list.matchAll(/'(\w+)'/g)].map(m => m[1])).toEqual([...ASK_KINDS])
})

it('groups the answers, and shows no share without questions', () => {
    expect(usageTotals({ article: 5, live: 2, calc: 1, answer: 1, none: 1 })).toEqual({
        total: 10, instant: { count: 8, share: 80 }, ai: { count: 1, share: 10 }, unanswered: { count: 1, share: 10 },
    })
    expect(usageTotals({}).instant.share).toBeNull()
})

it("counts only agents' new questions on the live site", () => {
    const o = { admin: false, refill: false, environment: 'production' }
    expect(shouldCount(o)).toBe(true)
    expect([shouldCount({ ...o, admin: true }), shouldCount({ ...o, refill: true }), shouldCount({ ...o, environment: 'preview' }), shouldCount({ ...o, environment: undefined })]).toEqual([false, false, false, false])
})
