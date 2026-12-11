'use client'

import { useEffect, useState } from 'react'
import { getJson } from '@/lib/shared/getJson'

// Module-level cache so the bank list is fetched once per session and shared
// across every workflow that renders a MultiBankSelect.
let bankCache: { id: string; name: string }[] | null = null

/** Multi-select bank chips — used to capture the banks a client holds
 *  priority / privilege status with (refinancing, equity loan, decoupling). */
export default function MultiBankSelect({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
    const [banks, setBanks] = useState<{ id: string; name: string }[]>(bankCache ?? [])
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        if (bankCache) { setBanks(bankCache); return }
        // A failed load used to leave "Loading banks…" on screen for good (audit X.1).
        getJson<{ data?: { id: string; name: string }[] }>('/api/insurance/banks')
            .then(json => { bankCache = json.data ?? []; setBanks(bankCache) })
            .catch(() => setFailed(true))
    }, [attempt])

    const toggle = (name: string) => {
        const set = new Set(value)
        if (set.has(name)) set.delete(name); else set.add(name)
        onChange([...set])
    }

    if (failed) {
        return (
            <button type="button" onClick={() => { setFailed(false); setAttempt(a => a + 1) }} className="text-[12px] font-semibold text-red-600 underline">
                Couldn’t load the bank list · Retry
            </button>
        )
    }
    if (!banks.length) return <p className="text-[12px] text-slate-400">Loading banks…</p>
    return (
        <div className="flex flex-wrap gap-2">
            {banks.map(b => (
                <button key={b.id} type="button" onClick={() => toggle(b.name)}
                    className={`px-3 py-1.5 rounded-lg border text-sm font-medium transition-all ${
                        value.includes(b.name)
                            ? 'bg-[#052d4a] border-[#052d4a] text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-[#03a9e7] hover:text-[#03a9e7]'
                    }`}>
                    {b.name}
                </button>
            ))}
        </div>
    )
}
