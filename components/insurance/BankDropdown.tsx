'use client'

import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { getJson } from '@/lib/shared/getJson'

interface Bank { id: string; name: string }

let cache: Bank[] | null = null
let inflight: Promise<Bank[]> | null = null

// Only a SUCCESSFUL load is cached. A failed one used to be stored as an empty
// list, leaving every bank dropdown empty until a full page reload (audit X.1).
function loadBanks(): Promise<Bank[]> {
    if (cache) return Promise.resolve(cache)
    if (inflight) return inflight
    inflight = getJson<{ data?: Bank[] }>('/api/insurance/banks')
        .then(json => { cache = json.data ?? []; return cache })
        .finally(() => { inflight = null })
    return inflight
}

interface Props {
    value: string
    onChange: (value: string) => void
    placeholder?: string
    showHdb?: boolean
}

export default function InsuranceBankDropdown({ value, onChange, placeholder = 'Select a bank…', showHdb }: Props) {
    const [banks, setBanks] = useState<Bank[]>(cache ?? [])
    const [loading, setLoading] = useState(!cache)
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        if (cache) return
        let active = true
        loadBanks()
            .then(data => { if (active) setBanks(data) })
            .catch(() => { if (active) setFailed(true) })
            .finally(() => { if (active) setLoading(false) })
        return () => { active = false }
    }, [attempt])

    return (
        <div className="relative">
            <select
                value={value}
                onChange={e => onChange(e.target.value)}
                disabled={loading}
                className={`w-full appearance-none pl-3 pr-8 py-2.5 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7] focus:ring-2 focus:ring-[#03a9e7]/12 transition-all ${loading ? 'text-slate-400' : 'text-slate-700'}`}
            >
                <option value="">{loading ? 'Loading banks…' : failed ? 'Couldn’t load banks' : placeholder}</option>
                {showHdb && <option value="HDB">HDB</option>}
                {/* Keep the saved bank visible even when the list couldn't load. */}
                {value && value !== 'HDB' && !banks.some(b => b.name === value) && <option value={value}>{value}</option>}
                {banks.map(b => (
                    <option key={b.id} value={b.name}>{b.name}</option>
                ))}
            </select>
            <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            {failed && (
                <button type="button" onClick={() => { setFailed(false); setLoading(true); setAttempt(a => a + 1) }}
                    className="mt-1 text-xs font-semibold text-red-600 underline">
                    Couldn’t load the bank list · Retry
                </button>
            )}
        </div>
    )
}
