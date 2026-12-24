'use client'

import { useState } from 'react'
import Modal from '@/components/shared/Modal'
import { useOrgSettings } from '@/lib/settings/useOrgSettings'
import { activeLeadSources } from '@/lib/insurance/leadSources'
import { leadsChanged } from '@/lib/leads/leadStore'
import type { LeadPerson } from '@/lib/leads/leads'

const inp = 'w-full h-11 px-3 text-sm rounded-lg border border-slate-200 bg-white outline-none focus:border-[#03a9e7]'

/** Someone called or messaged: key them in, so every lead is in one place. */
export default function AddLeadModal({ people, me, onClose, onOpen }: { people: LeadPerson[]; me: string; onClose: () => void; onOpen: (id: string) => void }) {
    const sources = activeLeadSources(useOrgSettings().leadSources)
    const [f, setF] = useState({ name: '', mobile: '', email: '', lead_source: '', assigned_to: me, note: '' })
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [existing, setExisting] = useState<{ id: string; name: string | null } | null>(null)
    const set = (k: keyof typeof f, v: string) => { setF(x => ({ ...x, [k]: v })); if (k === 'mobile') setExisting(null) }

    const save = async () => {
        setBusy(true); setError(null)
        try {
            const res = await fetch('/api/insurance/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, assigned_to: f.assigned_to || null }) })
            const json = await res.json().catch(() => ({}))
            if (res.status === 409 && json.existing) { setExisting(json.existing); return }
            if (!res.ok) { setError(json.error ?? 'Could not add the lead.'); return }
            leadsChanged(); onOpen(json.id)
        } catch { setError('Network error. Please try again.') } finally { setBusy(false) }
    }
    const ready = f.name.trim() && (f.mobile.trim() || f.email.trim()) && f.lead_source && !busy

    return (
        <Modal title="Add lead" onClose={onClose}>
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready) void save() }}>
                <L label="Name"><input className={inp} value={f.name} onChange={e => set('name', e.target.value)} maxLength={120} /></L>
                <L label="Mobile"><input className={inp} type="tel" value={f.mobile} onChange={e => set('mobile', e.target.value)} placeholder="9123 4567" /></L>
                <L label="Email"><input className={inp} type="email" value={f.email} onChange={e => set('email', e.target.value)} placeholder="optional if you have the mobile" /></L>
                <L label="Where did they come from?">
                    <select className={inp} value={f.lead_source} onChange={e => set('lead_source', e.target.value)}>
                        <option value="" disabled>Choose…</option>
                        {sources.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                </L>
                <L label="Assign to">
                    <select className={inp} value={f.assigned_to} onChange={e => set('assigned_to', e.target.value)}>
                        {people.map(p => <option key={p.id} value={p.id}>{p.id === me ? `${p.name} (you)` : p.name}</option>)}
                    </select>
                </L>
                <L label="What do they need?"><textarea className={`${inp} h-auto min-h-20 py-2`} value={f.note} onChange={e => set('note', e.target.value)} maxLength={2000} placeholder="optional" /></L>
                {existing && (
                    <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        This mobile is already a lead{existing.name ? ` (${existing.name})` : ''}. <button type="button" className="font-bold underline" onClick={() => onOpen(existing.id)}>Open it</button>
                    </p>
                )}
                {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                <button type="submit" disabled={!ready} className="btn-primary w-full min-h-11 justify-center disabled:opacity-40">{busy ? 'Adding…' : 'Add lead'}</button>
            </form>
        </Modal>
    )
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
    return <label className="block"><span className="block text-xs font-semibold text-slate-500 mb-1.5">{label}</span>{children}</label>
}
