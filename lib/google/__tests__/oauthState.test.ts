import { describe, it, expect } from 'vitest'
import { checkOAuthState, makeOAuthState, oauthStateApp } from '@/lib/google/oauthState'

// Audit 6.6: the Calendar callback must refuse a `code` that wasn't started
// from this browser by this user (login-CSRF on the OAuth flow).
describe('Google Calendar OAuth state', () => {
    const me = '11111111-1111-1111-1111-111111111111'
    const other = '22222222-2222-2222-2222-222222222222'

    it('accepts the state that came back with this browser’s cookie, for the same user', () => {
        const { state, cookieValue } = makeOAuthState('insurance', me)
        expect(checkOAuthState(state, cookieValue, me)).toBe(true)
    })

    it('refuses a crafted link: no cookie in the victim’s browser', () => {
        const { state } = makeOAuthState('property', me)
        expect(checkOAuthState(state, undefined, me)).toBe(false)
    })

    it('refuses the attacker’s state with the victim’s own (different) cookie', () => {
        const attacker = makeOAuthState('property', other)
        const victim = makeOAuthState('property', me)
        expect(checkOAuthState(attacker.state, victim.cookieValue, me)).toBe(false)
    })

    it('refuses when a different user is signed in now (account switcher)', () => {
        const { state, cookieValue } = makeOAuthState('property', me)
        expect(checkOAuthState(state, cookieValue, other)).toBe(false)
    })

    it('refuses the old fixed states and malformed values', () => {
        const { cookieValue } = makeOAuthState('insurance', me)
        for (const bad of ['insurance', 'property', '', 'insurance.', 'insurance.xyz', 'other.' + 'a'.repeat(48)]) {
            expect(checkOAuthState(bad, cookieValue, me)).toBe(false)
        }
        expect(checkOAuthState(null, cookieValue, me)).toBe(false)
    })

    it('makes a new random value every time', () => {
        expect(makeOAuthState('property', me).state).not.toBe(makeOAuthState('property', me).state)
    })

    it('reads which app started the flow (only to choose the page to return to)', () => {
        expect(oauthStateApp(makeOAuthState('insurance', me).state)).toBe('insurance')
        expect(oauthStateApp(makeOAuthState('property', me).state)).toBe('property')
        expect(oauthStateApp(null)).toBe('property')
    })
})
