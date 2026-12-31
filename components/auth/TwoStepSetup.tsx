'use client'

import { useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import InlineAlert from '@/components/shared/InlineAlert'
import Spinner from '@/components/shared/Spinner'
import TwoStepCodeForm from '@/components/auth/TwoStepCodeForm'
import { startTwoStepSetup, type TwoStepEnrolment } from '@/lib/auth/twoStepClient'

/** Adds one authenticator app: get the app, scan (or copy the key, for people setting up on the same iPad), type the first code. */
export default function TwoStepSetup({ onDone }: { onDone: () => void | Promise<void> }) {
    const [enrolment, setEnrolment] = useState<TwoStepEnrolment | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [copied, setCopied] = useState(false)

    const start = async () => {
        setBusy(true)
        setError(null)
        try { setEnrolment(await startTwoStepSetup()) }
        catch { setError('Couldn’t start the setup. Check your connection and try again.') }
        setBusy(false)
    }

    const copy = async () => {
        if (!enrolment) return
        try { await navigator.clipboard.writeText(enrolment.key); setCopied(true) }
        catch { setError('Couldn’t copy. Press and hold the key to copy it.') }
    }

    if (!enrolment) {
        return (
            <div className="flex flex-col gap-4">
                {error && <div role="alert"><InlineAlert type="error" message={error} /></div>}
                <p className="text-sm text-slate-600 leading-relaxed">
                    You need an authenticator app on your phone: <b>Google Authenticator</b>, <b>Microsoft Authenticator</b> or the <b>Passwords</b> app on an iPhone. They are free.
                </p>
                <button type="button" onClick={start} disabled={busy} className="btn-primary min-h-12 w-full justify-center disabled:opacity-60">
                    {busy ? <Spinner size="sm" color="white" label="Preparing…" /> : 'I have an app, continue'}
                </button>
            </div>
        )
    }

    return (
        <div className="flex flex-col gap-5">
            {error && <div role="alert"><InlineAlert type="error" message={error} /></div>}
            <div>
                <p className="text-sm font-semibold text-slate-800">1. Scan this with the app</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={enrolment.qr} alt="QR code for your authenticator app" className="w-48 h-48 mx-auto my-3 rounded-lg border border-slate-200 bg-white p-2" />
                <details className="text-sm text-slate-600">
                    <summary className="cursor-pointer min-h-11 flex items-center font-medium text-[#0369a1]">Can’t scan, or the app is on this device?</summary>
                    <div className="flex flex-col gap-3 pt-1">
                        <a href={enrolment.link} className="btn-outline min-h-11 justify-center"><ExternalLink size={15} /> Open in my authenticator app</a>
                        <p>Or add an account by hand in the app, with this key:</p>
                        <div className="flex items-center gap-2">
                            <code className="flex-1 min-w-0 wrap-anywhere rounded-lg bg-slate-100 px-3 py-2 text-slate-800 select-all">{enrolment.key}</code>
                            <button type="button" onClick={copy} aria-label="Copy the key" className="w-11 h-11 shrink-0 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600">
                                {copied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
                            </button>
                        </div>
                    </div>
                </details>
            </div>
            <div>
                <p className="text-sm font-semibold text-slate-800 mb-3">2. Type the code the app shows</p>
                <TwoStepCodeForm deviceIds={[enrolment.id]} onVerified={onDone} buttonLabel="Turn on" />
            </div>
        </div>
    )
}
