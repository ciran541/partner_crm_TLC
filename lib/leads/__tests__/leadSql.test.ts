import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { LEAD_STATUSES, OPEN_STATUSES } from '@/lib/leads/leads'
import { intakeToCaseRow, validateIntake } from '@/lib/insurance/caseIntake'

it('lead_convert() inserts exactly the columns a new case has', () => {
    const dir = 'supabase/migrations'
    const sql = readdirSync(dir).sort().map(f => readFileSync(`${dir}/${f}`, 'utf8')).filter(s => s.includes('FUNCTION public.lead_convert(')).at(-1)!
    const cols = sql.slice(sql.indexOf('FUNCTION public.lead_convert(')).match(/INSERT INTO cases \(([^)]*)\)/)![1].split(',').map(c => c.trim()).sort()
    const v = validateIntake({ client_name: 'A', client_mobile: '91234567' })
    expect(v.ok && [...Object.keys(intakeToCaseRow(v.value, 'u')), 'agent_share'].sort()).toEqual(cols)
})

it('the database allows exactly the statuses HUB offers', () => {
    const dir = 'supabase/migrations'
    const all = readdirSync(dir).sort().map(f => readFileSync(`${dir}/${f}`, 'utf8'))
    const words = (re: RegExp) => [...all.map(s => s.match(re)?.[1]).filter(Boolean).at(-1)!.matchAll(/'(\w+)'/g)].map(m => m[1])
    expect(words(/leads_status_check CHECK \(status IN \(([^)]*)\)/)).toEqual(LEAD_STATUSES)
    expect(words(/FUNCTION public\.lead_is_open[\s\S]*?IN \(([^)]*)\)/)).toEqual(OPEN_STATUSES)
})
