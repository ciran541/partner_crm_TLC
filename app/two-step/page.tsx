'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import LoadFailed from '@/components/shared/LoadFailed'
import Spinner from '@/components/shared/Spinner'
import TwoStepCodeForm from '@/components/auth/TwoStepCodeForm'
import TwoStepSetup from '@/components/auth/TwoStepSetup'
import { removeLinkedAccount } from '@/lib/auth/accountSwitcher'
import { safeNextPath } from '@/lib/auth/nextPath'
import { needsTwoStepCode, twoStepDevices } from '@/lib/auth/twoStepClient'
import { supabase } from '@/lib/supabase/client'

/**
 * The second step of signing in, for every plan and for admins. Middleware
 * sends people here when their session still owes the code ("code"), or when
 * two-step login is compulsory for them and not set up yet ("setup").
 * ?next= is the page to open afterwards; without it /login picks their home.
 */
type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'setup' } | { kind: 'code'; deviceIds: string[] }

function TwoStepInner() {
    const router = useRouter()
    const next = useSearchParams().get('next')
    const [state, setState] = useState<State>({ kind: 'loading' })

    // A full page load, so the server sees the new session cookies.
    const leave = useCallback(() => { window.location.assign(safeNextPath(next, window.location.origin, '/login')) }, [next])

    const load = useCallback(async () => {
        try {
            const { data: { session } } = await supabase.auth.getSession()
            if (!session) { router.replace('/login'); return }
            const devices = await twoStepDevices()
            if (devices.length === 0) setState({ kind: 'setup' })
            else if (await needsTwoStepCode()) setState({ kind: 'code', deviceIds: devices.map(d => d.id) })
            else leave()
        } catch {
            setState({ kind: 'failed' })
        }
    }, [router, leave])
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the session has been read
    useEffect(() => { void load() }, [load])

    const done = async () => {
        // Same fast path as the login page: signs an agent's other devices out now.
        await fetch('/api/auth/register-session', { method: 'POST' }).catch(() => {})
        leave()
    }

    const signOut = async () => {
        const { data: { session } } = await supabase.auth.getSession()
        if (session) removeLinkedAccount(session.user.id)
        await supabase.auth.signOut({ scope: 'local' })
        window.location.assign('/login')
    }

    return (
        <div className="min-h-dvh flex flex-col justify-center px-4 py-12" style={{ background: 'linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%)' }}>
            <div className="w-full max-w-110 mx-auto">
                <div className="text-center mb-8">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/brand/tlc-logo.png" alt="TLC" className="w-14 h-14 rounded-xl mx-auto mb-4" />
                    <h1 className="text-2xl font-extrabold text-[#052d4a]">{state.kind === 'setup' ? 'Set up two-step login' : 'Enter your code'}</h1>
                    <p className="text-sm text-slate-500 mt-1.5">
                        {state.kind === 'setup'
                            ? 'Your account needs a second step after the password. It takes about two minutes.'
                            : 'Open your authenticator app and type the code for TLC HUB.'}
                    </p>
                </div>
                <div className="card-elevated p-7 sm:p-8">
                    {state.kind === 'loading' && <div className="flex justify-center py-4"><Spinner size="md" color="#03a9e7" label="Loading…" /></div>}
                    {state.kind === 'failed' && <LoadFailed message="Couldn’t load this page." onRetry={() => { setState({ kind: 'loading' }); void load() }} />}
                    {state.kind === 'code' && (
                        <>
                            <TwoStepCodeForm deviceIds={state.deviceIds} onVerified={done} />
                            <p className="text-sm text-slate-500 mt-5">Lost your phone? Ask an admin to reset your two-step login.</p>
                        </>
                    )}
                    {state.kind === 'setup' && <TwoStepSetup onDone={done} />}
                </div>
                <div className="text-center mt-5">
                    <button type="button" onClick={signOut} className="min-h-11 px-4 text-sm font-medium text-slate-500 hover:text-slate-700">Sign in with a different account</button>
                </div>
            </div>
        </div>
    )
}

export default function TwoStepPage() {
    return <Suspense><TwoStepInner /></Suspense>
}
