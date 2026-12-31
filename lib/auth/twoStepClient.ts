import { createClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase/client'

/** Browser side of two-step login (the rule is in twoStep.ts). */

export interface TwoStepDevice { id: string; name: string; addedAt: string }

/** The devices that are set up. Throws when they can't be loaded: never treat that as "none". */
export async function twoStepDevices(): Promise<TwoStepDevice[]> {
    const { data, error } = await supabase.auth.mfa.listFactors()
    if (error) throw error
    return data.totp.map(f => ({ id: f.id, name: f.friendly_name || 'Authenticator app', addedAt: f.created_at }))
}

/** This session has signed in with a password but still owes the code. */
export async function needsTwoStepCode(): Promise<boolean> {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    return data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2'
}

export const cleanCode = (raw: string) => raw.replace(/\D/g, '').slice(0, 6)

const WRONG_CODE = 'That code didn’t work. Use the newest code in your app, and check that your phone’s time is set automatically.'
const codeError = (e: { code?: string; status?: number }) =>
    e.code === 'mfa_verification_failed' ? WRONG_CODE
        : e.status === 429 ? 'Too many tries. Wait a few minutes, then try again.'
            : 'Couldn’t check the code. Check your connection and try again.'

/** Tries the code on each device, so nobody has to say which phone they are holding. Returns what went wrong, or null. */
export async function verifyTwoStepCode(code: string, deviceIds: string[]): Promise<string | null> {
    let problem = 'No authenticator app is set up on this account.'
    for (const factorId of deviceIds) {
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
        if (!error) return null
        problem = codeError(error)
        if (error.code !== 'mfa_verification_failed') break
    }
    return problem
}

export interface TwoStepEnrolment { id: string; qr: string; key: string; link: string }

/** Starts adding a device. It does nothing until its first code is verified. */
export async function startTwoStepSetup(): Promise<TwoStepEnrolment> {
    const { data: existing, error: listError } = await supabase.auth.mfa.listFactors()
    if (listError) throw listError
    // Setups that were started and never finished.
    for (const f of existing.all) if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id })

    const used = new Set(existing.totp.map(f => f.friendly_name))
    let n = 1
    while (used.has(`Device ${n}`)) n++
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Device ${n}`, issuer: 'TLC HUB' })
    if (error) throw error
    return { id: data.id, qr: data.totp.qr_code, key: data.totp.secret, link: data.totp.uri }
}

export async function removeTwoStepDevice(id: string): Promise<void> {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id })
    if (error) throw error
    await supabase.auth.refreshSession()
}

/**
 * Checks the current password on a separate, unsaved client. Signing in again on
 * the main one would replace a two-step session with a password-only session,
 * and Supabase then refuses the password change.
 */
export async function checkCurrentPassword(email: string, password: string): Promise<'ok' | 'wrong' | 'failed'> {
    const once = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'hub-password-check' },
    })
    const { error } = await once.auth.signInWithPassword({ email, password })
    if (error) return error.code === 'invalid_credentials' ? 'wrong' : 'failed'
    await once.auth.signOut({ scope: 'local' })
    return 'ok'
}
