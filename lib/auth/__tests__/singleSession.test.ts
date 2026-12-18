import { describe, expect, it, vi, beforeEach } from 'vitest'
import { checkSingleSession, sessionFacts, sessionVerdict } from '../singleSession'

// A Supabase-shaped access token (only the payload matters: getUser() has already verified it).
const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const token = (payload: object) => `${b64url({ alg: 'HS256' })}.${b64url(payload)}.sig`

const S1 = '11111111-1111-1111-1111-111111111111'
const S2 = '22222222-2222-2222-2222-222222222222'
const T = 1_765_700_000 // seconds

describe('sessionFacts', () => {
    it('reads the session id and the sign-in time (latest amr)', () => {
        const f = sessionFacts(token({ session_id: S1, iat: T + 3000, amr: [{ method: 'password', timestamp: T }, { method: 'totp', timestamp: T + 60 }] }))
        expect(f).toEqual({ sessionId: S1, authAt: (T + 60) * 1000 })
    })
    it('ignores iat (it changes on every refresh)', () => {
        expect(sessionFacts(token({ session_id: S1, iat: T + 9999, amr: [{ method: 'password', timestamp: T }] }))!.authAt).toBe(T * 1000)
    })
    it('handles base64url characters in the payload', () => {
        const f = sessionFacts(token({ session_id: S1, amr: [{ method: 'password', timestamp: T }], note: '??>>~~' }))
        expect(f?.sessionId).toBe(S1)
    })
    it('null when it cannot tell', () => {
        expect(sessionFacts(null)).toBeNull()
        expect(sessionFacts('garbage')).toBeNull()
        expect(sessionFacts(token({ session_id: S1 }))).toBeNull()               // no amr
        expect(sessionFacts(token({ amr: [{ timestamp: T }] }))).toBeNull()       // no session id
    })
})

describe('sessionVerdict', () => {
    const at = (s: number) => new Date(s * 1000).toISOString()
    it('current when it is the recorded session', () => {
        expect(sessionVerdict({ active_session_id: S1, active_session_at: at(T) }, { sessionId: S1, authAt: T * 1000 })).toBe('current')
    })
    it('claim when nothing is recorded yet', () => {
        expect(sessionVerdict({ active_session_id: null, active_session_at: null }, { sessionId: S1, authAt: T * 1000 })).toBe('claim')
    })
    it('a later sign-in takes over', () => {
        expect(sessionVerdict({ active_session_id: S1, active_session_at: at(T) }, { sessionId: S2, authAt: (T + 1) * 1000 })).toBe('claim')
    })
    it('an earlier sign-in is replaced (also on a tie)', () => {
        expect(sessionVerdict({ active_session_id: S2, active_session_at: at(T + 100) }, { sessionId: S1, authAt: T * 1000 })).toBe('replaced')
        expect(sessionVerdict({ active_session_id: S2, active_session_at: at(T) }, { sessionId: S1, authAt: T * 1000 })).toBe('replaced')
    })
})

describe('checkSingleSession', () => {
    const fetchMock = vi.fn()
    const signOut = vi.fn()
    const client = (accessToken: string | null) => ({
        auth: {
            getSession: async () => ({ data: { session: accessToken ? { access_token: accessToken } : null } }),
            signOut,
        },
    }) as never
    const agent = (id: string | null, atSec: number | null) => ({ role: 'agent' as const, active_session_id: id, active_session_at: atSec ? new Date(atSec * 1000).toISOString() : null })
    const tok = (sid: string, sec: number) => token({ session_id: sid, amr: [{ method: 'password', timestamp: sec }] })

    beforeEach(() => {
        fetchMock.mockReset(); signOut.mockReset()
        signOut.mockResolvedValue({ error: null })
        vi.stubGlobal('fetch', fetchMock)
    })

    it('admins are exempt', async () => {
        expect(await checkSingleSession(client(tok(S1, T)), 'u', { role: 'admin', active_session_id: S2, active_session_at: new Date((T + 99) * 1000).toISOString() })).toBe('ok')
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('before the migration (no columns) it does nothing', async () => {
        expect(await checkSingleSession(client(tok(S1, T)), 'u', { role: 'agent' })).toBe('ok')
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('the active session passes with no database call', async () => {
        expect(await checkSingleSession(client(tok(S1, T)), 'u', agent(S1, T))).toBe('ok')
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('an older session is replaced', async () => {
        expect(await checkSingleSession(client(tok(S1, T)), 'u', agent(S2, T + 50))).toBe('replaced')
        expect(signOut).not.toHaveBeenCalled()
    })

    it('a newer session claims and signs the others out', async () => {
        fetchMock.mockResolvedValue({ ok: true, json: async () => true })
        expect(await checkSingleSession(client(tok(S2, T + 50)), 'u', agent(S1, T))).toBe('ok')
        const body = JSON.parse(fetchMock.mock.calls[0][1].body)
        expect(body).toEqual({ p_user: 'u', p_session: S2, p_auth_at: new Date((T + 50) * 1000).toISOString() })
        expect(signOut).toHaveBeenCalledWith({ scope: 'others' })
    })

    it('losing the claim race means replaced', async () => {
        fetchMock.mockResolvedValue({ ok: true, json: async () => false })
        expect(await checkSingleSession(client(tok(S2, T + 50)), 'u', agent(S1, T))).toBe('replaced')
        expect(signOut).not.toHaveBeenCalled()
    })

    it('fails open when the claim cannot be checked', async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
        expect(await checkSingleSession(client(tok(S2, T + 50)), 'u', agent(S1, T))).toBe('ok')
        fetchMock.mockRejectedValue(new Error('network'))
        expect(await checkSingleSession(client(tok(S2, T + 50)), 'u', agent(S1, T))).toBe('ok')
        expect(await checkSingleSession(client(null), 'u', agent(S1, T))).toBe('ok')
    })
})
