import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import fixture from './reminderEmail.fixture.json'
import { DEFAULT_SETTINGS, applySettingsPatch, parseSettings, settingChanges, newSourceCode, type OrgSettings } from '@/lib/settings/schema'
import {
    LEAD_SOURCES, activeLeadSources, isLeadSource, leadSourceLabel, matchLeadSource, pickableLeadSources,
} from '@/lib/insurance/leadSources'
import { clientLoanReminderContent, DEFAULT_REMINDER_TEMPLATE, unknownPlaceholders } from '@/lib/email/clientLoanReminderContent'
import { senderFrom, teamSignoff } from '@/lib/email/sender'
import { sourceBreakdown } from '@/lib/insurance/dashboardStats'
import { PRIORITY_BANK_OPTIONS } from '@/lib/insurance/rateFilters'
import { validateIntake } from '@/lib/insurance/caseIntake'

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261221000000_settings_batch2.sql'), 'utf8')
const ok = (r: OrgSettings | string): OrgSettings => { if (typeof r === 'string') throw new Error(r); return r }

describe('client reminder email: default template = the email HUB sent before', () => {
    it.each(fixture.map((f, i) => [i, f] as const))('sample %i renders byte-for-byte the same', (_, f) => {
        expect(clientLoanReminderContent(f.params)).toEqual(f.out)
        expect(clientLoanReminderContent(f.params, DEFAULT_REMINDER_TEMPLATE, 'The Loan Connection')).toEqual(f.out)
    })
    it('uses the company wording and name, escaping what clients typed', () => {
        const t = { ...DEFAULT_REMINDER_TEMPLATE, subject: 'Hello {first_name}', body: 'Hi {first_name} from {company_name}' }
        const out = clientLoanReminderContent(fixture[2].params, t, 'Acme & Co')
        expect(out.subject).toBe("Hello O'Brien")
        expect(out.html).toContain('Hi O&#39;Brien from Acme &amp; Co')
        expect(out.text.split('\n').at(-3)).toBe('Acme & Co')
    })
    it('flags unknown placeholders', () => {
        expect(unknownPlaceholders(DEFAULT_REMINDER_TEMPLATE.body + DEFAULT_REMINDER_TEMPLATE.footer)).toEqual([])
        expect(unknownPlaceholders('Hi {firstname} {first_name}')).toEqual(['firstname'])
    })
})

describe('email sender name', () => {
    it('is unchanged for TLC and safe for any typed name', () => {
        expect(senderFrom(undefined, 'a@b.sg')).toBe('The Loan Connection <a@b.sg>')
        expect(senderFrom('The Loan Connection', 'a@b.sg')).toBe('The Loan Connection <a@b.sg>')
        expect(senderFrom('Acme, Mortgages', 'a@b.sg')).toBe('"Acme, Mortgages" <a@b.sg>')
        expect(senderFrom('Evil\r\nBcc: x <y>', 'a@b.sg')).toBe('"Evil Bcc: x y" <a@b.sg>')
        expect(teamSignoff('The Loan Connection')).toBe('The TLC Team')
        expect(teamSignoff('Acme & Co')).toBe('Acme &amp; Co')
    })
})

describe('lead sources as a company list', () => {
    const custom = applySettingsPatch(DEFAULT_SETTINGS, {
        leadSources: [
            ...DEFAULT_SETTINGS.leadSources.map(s => (s.value === 'social_media' ? { ...s, label: 'Social', active: false } : s)),
            { value: '', label: 'Roadshow 2027', includes: 'Mall roadshows', active: true },
        ],
    })
    const list = ok(custom).leadSources

    it('defaults to the built-in list, all shown', () => {
        expect(DEFAULT_SETTINGS.leadSources.map(s => s.value)).toEqual(LEAD_SOURCES.map(s => s.value))
        expect(activeLeadSources(DEFAULT_SETTINGS.leadSources)).toHaveLength(LEAD_SOURCES.length)
    })
    it('adds a source with a permanent custom code', () => {
        expect(list.at(-1)).toEqual({ value: 'custom_roadshow_2027', label: 'Roadshow 2027', includes: 'Mall roadshows', active: true })
        expect(newSourceCode('Roadshow 2027', ['custom_roadshow_2027'])).toBe('custom_roadshow_2027_2')
    })
    it('hidden: still valid and named on old cases, not offered or matched for new ones', () => {
        expect(isLeadSource('social_media', list)).toBe(true)
        expect(leadSourceLabel('social_media', list)).toBe('Social')
        expect(activeLeadSources(list).some(s => s.value === 'social_media')).toBe(false)
        expect(pickableLeadSources('social_media', list).some(s => s.value === 'social_media')).toBe(true)
        expect(matchLeadSource('Facebook', list)).toBeNull()                  // keyword for a hidden source
        expect(matchLeadSource('Roadshow 2027', list)).toBe('custom_roadshow_2027')
        expect(matchLeadSource('custom_roadshow_2027', list)).toBe('custom_roadshow_2027')
    })
    it('import: an unknown or hidden source becomes Others with the text kept', () => {
        const r = validateIntake({ client_name: 'A', client_mobile: '91234567', lead_source: 'Facebook' }, [], { leadSources: list })
        expect(r.ok && r.value.lead_source).toBe('others')
        expect(r.ok && r.value.lead_source_other).toBe('Facebook')
    })
    it('built-in behaviour is unchanged without a list', () => {
        expect(matchLeadSource('Facebook')).toBe('social_media')
        expect(matchLeadSource('Website / Search')).toBe('website_search')
        expect(leadSourceLabel(null)).toBe('Not set')
    })
    it('refuses what would break cases', () => {
        const without = DEFAULT_SETTINGS.leadSources.filter(s => s.value !== 'referral')
        expect(applySettingsPatch(DEFAULT_SETTINGS, { leadSources: without })).toMatch(/can't be removed/)
        const hideOthers = DEFAULT_SETTINGS.leadSources.map(s => (s.value === 'others' ? { ...s, active: false } : s))
        expect(applySettingsPatch(DEFAULT_SETTINGS, { leadSources: hideOthers })).toMatch(/can't be hidden/)
        const dupe = [...DEFAULT_SETTINGS.leadSources, { value: '', label: 'others', includes: '', active: true }]
        expect(applySettingsPatch(DEFAULT_SETTINGS, { leadSources: dupe })).toMatch(/Two lead sources/)
        const forged = [...DEFAULT_SETTINGS.leadSources, { value: 'made_up', label: 'X', includes: '', active: true }]
        expect(applySettingsPatch(DEFAULT_SETTINGS, { leadSources: forged })).toMatch(/Unknown lead source code/)
    })
    it('a damaged stored list still yields every built-in', () => {
        const parsed = parseSettings({ leadSources: [{ value: 'referral', label: 'Friends' }, { value: 'BAD CODE', label: 'x' }, 'junk'] })
        expect(parsed.leadSources[0]).toMatchObject({ value: 'referral', label: 'Friends' })
        expect(parsed.leadSources.map(s => s.value).sort()).toEqual(LEAD_SOURCES.map(s => s.value).sort())
    })
    it('audit wording', () => {
        const labels = settingChanges(DEFAULT_SETTINGS, ok(custom)).map(c => c.label)
        expect(labels).toEqual(expect.arrayContaining(['Lead source renamed', 'Lead source Social', 'Lead source added']))
    })
    it('Dashboard follows the company order, keeps hidden sources with cases, Not set last', () => {
        const data = {
            months: [], closed: [], won_by_year: [],
            leads: [
                { month: '2026-03', source: 'social_media', activated: 2, won: 0, lost: 0, open: 2 },
                { month: '2026-03', source: 'custom_roadshow_2027', activated: 1, won: 0, lost: 0, open: 1 },
                { month: '2026-03', source: 'not_set', activated: 5, won: 0, lost: 0, open: 5 },
            ],
        } as unknown as Parameters<typeof sourceBreakdown>[0]
        const rows = sourceBreakdown(data, 2026, list)
        expect(rows.map(r => r.label)).toEqual(['Social', 'Roadshow 2027', 'Not set'])
    })
})

describe('company name', () => {
    it('validates and records the change', () => {
        expect(applySettingsPatch(DEFAULT_SETTINGS, { companyName: '  ' })).toMatch(/required/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { companyName: 'A <b>' })).toMatch(/can’t contain/)
        const next = ok(applySettingsPatch(DEFAULT_SETTINGS, { companyName: 'Acme Mortgages' }))
        expect(settingChanges(DEFAULT_SETTINGS, next)).toEqual([{ label: 'Company name', from: 'The Loan Connection', to: 'Acme Mortgages' }])
    })
    it('reminder template edits are checked', () => {
        expect(applySettingsPatch(DEFAULT_SETTINGS, { reminderEmail: { subject: 'Hi {name}' } })).toMatch(/unknown placeholder \{name\}/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { reminderEmail: { body: '' } })).toMatch(/can’t be empty/)
        expect(ok(applySettingsPatch(DEFAULT_SETTINGS, { reminderEmail: { subject: 'Review time, {first_name}' } })).reminderEmail.subject).toBe('Review time, {first_name}')
    })
})

describe('SQL twins match the code', () => {
    it('the DB accepts exactly the built-in codes plus the company list', () => {
        const start = sql.indexOf('SELECT ARRAY[')
        const codes = sql.slice(start, sql.indexOf(']', start))
        for (const s of LEAD_SOURCES) expect(codes).toContain(`'${s.value}'`)
        expect(codes.match(/'[a-z_]+'/g)).toHaveLength(LEAD_SOURCES.length)
    })
    it('Priority Banking seed = the list the Rates page used', () => {
        const seed = sql.slice(sql.indexOf('UPDATE public.banks SET priority_banking'))
        const names = [...seed.matchAll(/'([^']+)'/g)].map(m => m[1])
        expect(names).toEqual([...PRIORITY_BANK_OPTIONS])
    })
})
