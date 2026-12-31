import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkTwoStep, hasTwoStepDevice, twoStepUrl, twoStepVerdict } from '../twoStep'
import { safeNextPath } from '../nextPath'

const NOW = Date.parse('2027-01-10T00:00:00Z')
const PAST = '2027-01-09T00:00:00Z'
const FUTURE = '2027-01-11T00:00:00Z'
const verdict = (level: unknown, hasDevice: boolean, requiredFrom?: string | null) => twoStepVerdict({ level, hasDevice, requiredFrom }, NOW)

describe('twoStepVerdict', () => {
    it('a session that gave the code is fine', () => {
        expect(verdict('aal2', true, PAST)).toBe('ok')
    })
    it('a device on the account means the code is needed, compulsory or not', () => {
        expect(verdict('aal1', true, null)).toBe('code')
        expect(verdict('aal1', true, FUTURE)).toBe('code')
    })
    it('compulsory with no device: set it up, but only once the date has passed', () => {
        expect(verdict('aal1', false, PAST)).toBe('setup')
        expect(verdict('aal1', false, FUTURE)).toBe('ok')
    })
    it('optional accounts and a database without the migration carry on as before', () => {
        expect(verdict('aal1', false, null)).toBe('ok')
        expect(verdict('aal1', false, undefined)).toBe('ok')
    })
    it('an unreadable session level counts as password only', () => {
        expect(verdict(undefined, true)).toBe('code')
        expect(verdict('something', false, PAST)).toBe('setup')
    })
})

describe('checkTwoStep', () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const client = (aal: string) => ({ auth: { getSession: async () => ({ data: { session: { access_token: `x.${b64({ aal })}.x` } } }) } }) as never
    const user = (status?: string) => ({ id: 'u', factors: status ? [{ id: 'f', status }] : undefined }) as never

    it('reads the level from the session and the devices from the user', async () => {
        expect(await checkTwoStep(client('aal1'), user('verified'), null)).toBe('code')
        expect(await checkTwoStep(client('aal2'), user('verified'), null)).toBe('ok')
        expect(await checkTwoStep(client('aal1'), user(), { two_step_from: '2020-01-01' })).toBe('setup')
    })
    it('a setup that was never finished does not lock anyone out', async () => {
        expect(hasTwoStepDevice(user('unverified'))).toBe(false)
        expect(await checkTwoStep(client('aal1'), user('unverified'), null)).toBe('ok')
    })
})

describe('where to go after the code', () => {
    const origin = 'https://hub.example'
    const back = (next: string) => safeNextPath(new URL(twoStepUrl(next), origin).searchParams.get('next'), origin, '/login')
    it('keeps the page and its query', () => {
        expect(back('/admin/payouts?agent=1&x=2')).toBe('/admin/payouts?agent=1&x=2')
    })
    it('never leaves HUB', () => {
        for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)']) expect(back(bad)).toBe('/login')
    })
})

describe('the database rule', () => {
    const sql = readFileSync('supabase/migrations/20270101000000_two_step_login.sql', 'utf8')
    it('covers admin rights and every table holding client data', () => {
        expect(sql).toMatch(/FUNCTION public\.is_admin_user\(\)[\s\S]*?AND public\.two_step_ok\(\)/)
        for (const t of ['cases', 'case_follow_ups', 'commission_payouts', 'property_cases', 'property_case_documents']) expect(sql).toContain(`'public.${t}'`)
        expect(sql).toContain(`'storage.objects'`)
    })
    it('no policy decides who is an admin by itself any more', () => {
        const policies = sql.match(/CREATE POLICY[\s\S]*?;/g) ?? []
        expect(policies.length).toBeGreaterThan(15)
        for (const p of policies) expect(p).not.toContain('super_admin')
    })
})
