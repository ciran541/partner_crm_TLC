'use client'

import { useId, useRef, useState } from 'react'
import InlineAlert from '@/components/shared/InlineAlert'
import Spinner from '@/components/shared/Spinner'
import { cleanCode, verifyTwoStepCode } from '@/lib/auth/twoStepClient'

/** The 6-digit box. Checks by itself on the sixth digit. */
export default function TwoStepCodeForm({ deviceIds, onVerified, buttonLabel = 'Continue' }: {
    deviceIds: string[]
    onVerified: () => void | Promise<void>
    buttonLabel?: string
}) {
    const id = useId()
    const [code, setCode] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const running = useRef(false)

    const submit = async (value: string) => {
        if (value.length !== 6 || running.current) return
        running.current = true
        setBusy(true)
        setError(null)
        let problem: string | null
        try { problem = await verifyTwoStepCode(value, deviceIds) }
        catch { problem = 'Couldn’t check the code. Check your connection and try again.' }
        if (problem === null) { await onVerified(); return }
        running.current = false
        setError(problem)
        setCode('')
        setBusy(false)
    }

    return (
        <form onSubmit={e => { e.preventDefault(); void submit(code) }} className="flex flex-col gap-4">
            {error && <div role="alert"><InlineAlert type="error" message={error} /></div>}
            <div>
                <label htmlFor={id} className="form-label">6-digit code</label>
                <input
                    id={id} value={code} readOnly={busy} autoFocus required
                    inputMode="numeric" autoComplete="one-time-code" placeholder="000000"
                    onChange={e => { const v = cleanCode(e.target.value); setCode(v); void submit(v) }}
                    className="w-full h-14 rounded-xl border border-slate-300 bg-white text-center text-2xl font-semibold tracking-[0.4em] text-slate-900 outline-none focus:border-[#03a9e7] focus:ring-2 focus:ring-[#03a9e7]/20"
                />
            </div>
            <button type="submit" disabled={busy || code.length !== 6} className="btn-primary min-h-12 w-full justify-center disabled:opacity-60">
                {busy ? <Spinner size="sm" color="white" label="Checking…" /> : buttonLabel}
            </button>
        </form>
    )
}
