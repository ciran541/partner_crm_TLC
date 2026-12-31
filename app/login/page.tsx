'use client'

import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase/client'
import { Lock, Mail, ArrowRight } from 'lucide-react'
import Spinner from '@/components/shared/Spinner'
import InlineAlert from '@/components/shared/InlineAlert'
import { saveLinkedAccount } from '@/lib/auth/accountSwitcher'
import { homeRoute, isAdmin } from '@/lib/permissions'
import { twoStepUrl } from '@/lib/auth/twoStep'
import { needsTwoStepCode } from '@/lib/auth/twoStepClient'

/**
 * The ONE login page for every plan (Premium, Basic, Starter) and for admins.
 * Nobody has to know which door to use: after sign-in the profile decides where
 * they land (homeRoute()). Keeping agents inside their own app does not depend
 * on this page — middleware, the app layouts and every API route check
 * app_type / role themselves.
 *
 * The old /insurance/login and /property/login addresses redirect here
 * (next.config.ts), so bookmarks and iPad home-screen icons keep working.
 *
 * Query params:
 *   ?reason=suspended / ?error=account_disabled — account not active
 *   ?reason=elsewhere — signed out because the agent signed in on another device
 *   ?registered=true — just finished signup
 *   ?add=1 — account switcher's "Add another login": don't bounce an
 *            already-signed-in user away, they're adding a second account.
 */

const SUSPENDED = 'Your account is pending activation. Please contact your admin.'
const ELSEWHERE = 'You were signed out because your account was signed in on another device. HUB can be used on one device at a time.'

function LoginInner() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [success, setSuccess] = useState<string | null>(null)
    const [loading, setLoading] = useState(false)

    useEffect(() => {
        const suspended = searchParams.get('reason') === 'suspended' || searchParams.get('error') === 'account_disabled'
        if (suspended) setError(SUSPENDED)
        else if (searchParams.get('reason') === 'elsewhere') setError(ELSEWHERE)
        if (searchParams.get('registered') === 'true') setSuccess('Account created — you can sign in now.')

        // Already signed in (e.g. opened /login from a bookmark): go straight home.
        // Not when adding a second account, and not when we were just sent here
        // because the account is disabled or was signed in elsewhere — that
        // would bounce back and forth.
        if (searchParams.get('add') === '1' || suspended || searchParams.get('reason') === 'elsewhere') return
        let active = true
        supabase.auth.getSession().then(async ({ data: { session } }) => {
            if (!active || !session) return
            const { data: profile } = await supabase
                .from('profiles')
                .select('role, app_type, status, subscription_tier')
                .eq('id', session.user.id)
                .single()
            if (active && profile && profile.status !== 'disabled') {
                router.replace(homeRoute(profile.role, profile.app_type, profile.subscription_tier))
            }
        })
        return () => { active = false }
    }, [searchParams, router])

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)
        setError(null)
        setSuccess(null)

        try {
            const { data, error: signInError } = await supabase.auth.signInWithPassword({ email, password })
            if (signInError) {
                // Disabled accounts are also banned in Supabase Auth (see
                // /api/admin/update-user), so sign-in itself fails — show the
                // same message as the status check below, not "User is banned".
                if (signInError.code === 'user_banned') throw new Error(SUSPENDED)
                throw signInError
            }
            if (!data.user) throw new Error('No user returned')

            const { data: profile } = await supabase
                .from('profiles')
                .select('app_type, status, role, name, subscription_tier')
                .eq('id', data.user.id)
                .single()

            if (!profile) {
                await supabase.auth.signOut()
                throw new Error('We couldn\'t find your TLC HUB account. Please contact your admin.')
            }

            if (profile.status === 'disabled') {
                await supabase.auth.signOut()
                throw new Error(SUSPENDED)
            }

            // Password accepted, code still owed. The rest of sign-in happens after it.
            if (await needsTwoStepCode()) {
                router.push(twoStepUrl(homeRoute(profile.role, profile.app_type, profile.subscription_tier)))
                return
            }

            // Agents are signed in on one device at a time: this signs out their
            // other sessions. Admins are deliberately exempt (desktop + phone).
            if (!isAdmin(profile.role)) {
                await fetch('/api/auth/register-session', { method: 'POST' })
            }

            if (data.session) {
                saveLinkedAccount({
                    userId: data.user.id,
                    email: data.user.email ?? email,
                    name: profile.name ?? null,
                    role: profile.role,
                    appType: profile.app_type,
                    accessToken: data.session.access_token,
                    refreshToken: data.session.refresh_token,
                })
            }

            router.push(homeRoute(profile.role, profile.app_type, profile.subscription_tier))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.')
            setLoading(false)
        }
    }

    const inputStyle: React.CSSProperties = {
        width: '100%', padding: '11px 14px 11px 42px',
        fontSize: 14, borderRadius: 10,
        border: '1px solid #d1d5db', background: 'white',
        outline: 'none', color: '#0f172a',
        transition: 'border-color 0.15s, box-shadow 0.15s',
        boxSizing: 'border-box',
    }
    const focus = (e: React.FocusEvent<HTMLInputElement>) => {
        e.target.style.borderColor = '#03a9e7'
        e.target.style.boxShadow = '0 0 0 3px rgba(3,169,231,0.12)'
    }
    const blur = (e: React.FocusEvent<HTMLInputElement>) => {
        e.target.style.borderColor = '#d1d5db'
        e.target.style.boxShadow = 'none'
    }
    const iconStyle: React.CSSProperties = { position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }

    return (
        <div
            style={{
                minHeight: '100dvh',
                background: 'linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                padding: 'calc(48px + env(safe-area-inset-top)) 16px calc(48px + env(safe-area-inset-bottom))',
            }}
        >
            <div style={{ maxWidth: 440, width: '100%', margin: '0 auto' }}>
                <div style={{ textAlign: 'center', marginBottom: 32 }}>
                    <img
                        src="/brand/tlc-logo.png"
                        alt="TLC"
                        style={{ width: 56, height: 56, borderRadius: 14, margin: '0 auto 16px', display: 'block', boxShadow: '0 4px 12px rgba(5,45,74,0.15)' }}
                    />
                    <h1 style={{ fontSize: 26, fontWeight: 800, color: '#052d4a', letterSpacing: '-0.02em', marginBottom: 6 }}>
                        Welcome back
                    </h1>
                    <p style={{ fontSize: 14, color: '#64748b' }}>Sign in to TLC HUB.</p>
                </div>

                <div className="card-elevated" style={{ padding: '36px 32px' }}>
                    {error && (
                        <div style={{ marginBottom: 20 }}>
                            <InlineAlert type="error" message={error} onDismiss={() => setError(null)} />
                        </div>
                    )}

                    {success && (
                        <div style={{ marginBottom: 20 }}>
                            <InlineAlert type="success" message={success} onDismiss={() => setSuccess(null)} />
                        </div>
                    )}

                    <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                        <div>
                            <label className="form-label" htmlFor="login-email">Email Address</label>
                            <div style={{ position: 'relative' }}>
                                <Mail size={16} color="#94a3b8" style={iconStyle} />
                                <input
                                    id="login-email"
                                    required
                                    type="email"
                                    autoComplete="email"
                                    value={email}
                                    onChange={e => setEmail(e.target.value)}
                                    placeholder="Enter your email"
                                    style={inputStyle}
                                    onFocus={focus}
                                    onBlur={blur}
                                />
                            </div>
                        </div>

                        <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                <label className="form-label" htmlFor="login-password" style={{ margin: 0 }}>Password</label>
                                <Link href="/forgot-password" style={{ fontSize: 13, color: '#03a9e7', fontWeight: 500, textDecoration: 'none' }}>
                                    Forgot password?
                                </Link>
                            </div>
                            <div style={{ position: 'relative' }}>
                                <Lock size={16} color="#94a3b8" style={iconStyle} />
                                <input
                                    id="login-password"
                                    required
                                    type="password"
                                    autoComplete="current-password"
                                    value={password}
                                    onChange={e => setPassword(e.target.value)}
                                    placeholder="Enter your password"
                                    style={inputStyle}
                                    onFocus={focus}
                                    onBlur={blur}
                                />
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            style={{
                                width: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 8,
                                padding: '12px 24px',
                                borderRadius: 10,
                                border: 'none',
                                background: loading ? '#7dd3f8' : '#03a9e7',
                                color: 'white',
                                fontSize: 15,
                                fontWeight: 600,
                                cursor: loading ? 'not-allowed' : 'pointer',
                                transition: 'background 0.15s',
                            }}
                        >
                            {loading
                                ? <Spinner size="sm" color="white" label="Signing in…" />
                                : <><span>Sign In</span><ArrowRight size={16} /></>
                            }
                        </button>
                    </form>
                </div>

                <div style={{ marginTop: 24, textAlign: 'center' }}>
                    <p style={{ fontSize: 13, color: '#94a3b8' }}>
                        &copy; {new Date().getFullYear()} The Loan Connection. All rights reserved.
                    </p>
                </div>
            </div>
        </div>
    )
}

export default function LoginPage() {
    return <Suspense><LoginInner /></Suspense>
}
