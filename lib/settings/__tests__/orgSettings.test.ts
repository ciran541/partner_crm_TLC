import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
    DEFAULT_SETTINGS, NUMBER_FIELDS, REMARK_MAX, parseSettings, applySettingsPatch, settingChanges,
} from '@/lib/settings/schema'
import {
    AUTO_REMARKS, autoRemark, lockInLimit, followUpLimit, defaultNewCaseFollowUp, defaultClosedWonFollowUp,
} from '@/lib/insurance/followUps'
import { isSoraStale } from '@/lib/insurance/rateSchedule'
import { validateIntake } from '@/lib/insurance/caseIntake'
import { PIPELINE_STAGES } from '@/lib/insurance/stages'

// Company settings must not change behaviour on their own: the defaults ARE
// today's rules, the SQL seed matches them, and every rule function gives the
// old answer when no settings are passed.

describe('defaults = the rules HUB had before settings', () => {
    it('remarks, months and days', () => {
        for (const stage of PIPELINE_STAGES) {
            expect(DEFAULT_SETTINGS.followUpRemarks[stage]).toBe(AUTO_REMARKS[stage] ?? '')
        }
        expect(DEFAULT_SETTINGS.followUpRemarks.Inactive).toBe('')
        expect(DEFAULT_SETTINGS.lockInLimitMonths).toBe(2)
        expect(DEFAULT_SETTINGS.lockInLeadMonths).toBe(3)
        expect(DEFAULT_SETTINGS.soraStaleAfterDays).toBe(5)
    })

    it('the migration seeds TLC with exactly the defaults', () => {
        const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261220000000_org_settings.sql'), 'utf8')
        const seed = sql.slice(sql.indexOf('INSERT INTO public.org_settings'), sql.indexOf('ON CONFLICT (org_id)'))
        for (const stage of PIPELINE_STAGES) {
            const remark = DEFAULT_SETTINGS.followUpRemarks[stage].replace(/'/g, "''")
            expect(seed).toMatch(new RegExp(`'${stage}',\\s+'${remark.replace(/[.?]/g, '\\$&')}'`))
        }
        for (const f of NUMBER_FIELDS) expect(seed).toMatch(new RegExp(`'${f.key}', ${DEFAULT_SETTINGS[f.key]}\\b`))
        // The SQL fallback remark (when a stage is missing) matches too.
        for (const [stage, remark] of Object.entries(AUTO_REMARKS)) {
            expect(sql).toMatch(new RegExp(`WHEN '${stage}'\\s+THEN '${remark!.replace(/[.?]/g, '\\$&')}'`))
        }
    })
})

describe('parseSettings', () => {
    it('falls back to defaults for missing, invalid or unknown values', () => {
        expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
        expect(parseSettings('x')).toEqual(DEFAULT_SETTINGS)
        expect(parseSettings({ lockInLimitMonths: 99, soraStaleAfterDays: 2.5, junk: 1 })).toEqual(DEFAULT_SETTINGS)
    })
    it('keeps valid stored values and merges partial remarks', () => {
        const s = parseSettings({ lockInLimitMonths: 4, followUpRemarks: { IPA: ' Chase IPA ', Bogus: 'x' } })
        expect(s.lockInLimitMonths).toBe(4)
        expect(s.followUpRemarks.IPA).toBe('Chase IPA')
        expect(s.followUpRemarks['Pending Docs']).toBe('Obtain Documents')
        expect(s.followUpRemarks).not.toHaveProperty('Bogus')
    })
})

describe('applySettingsPatch', () => {
    it('applies valid changes', () => {
        const next = applySettingsPatch(DEFAULT_SETTINGS, { lockInLeadMonths: 4, followUpRemarks: { 'Closed Won': '  Check in  ' } })
        expect(next).toMatchObject({ lockInLeadMonths: 4, followUpRemarks: { 'Closed Won': 'Check in', IPA: 'Obtain IPA' } })
    })
    it('refuses bad input with a readable message', () => {
        expect(applySettingsPatch(DEFAULT_SETTINGS, null)).toBe('Nothing to save')
        expect(applySettingsPatch(DEFAULT_SETTINGS, { lockInLimitMonths: 13 })).toMatch(/0 to 12/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { lockInLimitMonths: 1.5 })).toMatch(/whole number/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { bonusRate: 0.002 })).toMatch(/Unknown setting/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { followUpRemarks: { Won: 'x' } })).toMatch(/Unknown stage/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { followUpRemarks: { IPA: 'x'.repeat(REMARK_MAX + 1) } })).toMatch(/longer than/)
    })
})

describe('settingChanges (Audit Log wording)', () => {
    it('lists only what changed, in admin words', () => {
        const next = applySettingsPatch(DEFAULT_SETTINGS, { lockInLimitMonths: 3, followUpRemarks: { Inactive: 'Re-engage' } })
        expect(settingChanges(DEFAULT_SETTINGS, next as typeof DEFAULT_SETTINGS)).toEqual([
            { label: 'Latest follow-up before lock-in ends', from: '2 months', to: '3 months' },
            { label: 'Remark for Inactive', from: '(none)', to: 'Re-engage' },
        ])
        expect(settingChanges(DEFAULT_SETTINGS, DEFAULT_SETTINGS)).toEqual([])
    })
})

describe('rule functions take the company value, default unchanged', () => {
    it('autoRemark', () => {
        expect(autoRemark('IPA')).toBe('Obtain IPA')
        expect(autoRemark('IPA', { IPA: 'Chase IPA' })).toBe('Chase IPA')
        expect(autoRemark('IPA', { IPA: '' })).toBe('')                 // company turned it off
        expect(autoRemark('IPA', { 'Closed Won': 'x' })).toBe('Obtain IPA') // not mentioned → default
    })
    it('lock-in limit and default follow-up', () => {
        expect(lockInLimit('2028-12-31', '2026-11-30')).toBe('2028-10-31')
        expect(lockInLimit('2028-12-31', '2026-11-30', 4)).toBe('2028-08-31')
        const inactive = { stage: 'Inactive', lock_in_end_date: '2028-12-31' }
        expect(followUpLimit(inactive, '2026-11-30')).toBe('2028-10-31')
        expect(followUpLimit(inactive, '2026-11-30', undefined, 1)).toBe('2028-11-30')
        expect(defaultNewCaseFollowUp('2028-12-31', '2026-11-30')).toBe('2028-09-30')
        expect(defaultNewCaseFollowUp('2028-12-31', '2026-11-30', 6)).toBe('2028-06-30')
        expect(defaultClosedWonFollowUp('2026-11-30', '2028-12-31', '2026-11-30', 1)).toBe('2028-11-30')
    })
    it('SORA staleness', () => {
        const sixDaysAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)
        expect(isSoraStale(sixDaysAgo)).toBe(true)
        expect(isSoraStale(sixDaysAgo, 10)).toBe(false)
    })
    it('case intake uses the company limit and says it', () => {
        const raw = { client_name: 'Tan', client_mobile: '91234567', stage: 'Inactive', lock_in_end_date: '31/12/2028', follow_up_date: '15/11/2028' }
        expect(validateIntake(raw).ok).toBe(false)                       // default 2 months: limit 31/10/2028
        expect(validateIntake(raw, [], { lockInLimitMonths: 1 }).ok).toBe(true)  // 1 month: limit 30/11/2028
        const r = validateIntake(raw, [], { lockInLimitMonths: 1 })
        expect(r.ok).toBe(true)
        const tight = validateIntake(raw, [], { lockInLimitMonths: 3 })
        expect(tight.ok ? '' : tight.errors.join(' ')).toMatch(/3 months before the lock-in ends/)
    })
})
