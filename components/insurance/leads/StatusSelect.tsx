'use client'

import { ChevronDown } from 'lucide-react'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { LEAD_VIEWS, STATUS_LABELS, SETTABLE_STATUSES, statusTone, type LeadStatus, type SettableStatus } from '@/lib/leads/leads'

const TONE = {
    new: 'bg-sky-100 text-[#075985]', progress: 'bg-violet-100 text-violet-800', won: 'bg-emerald-100 text-emerald-800',
    lost: 'bg-rose-100 text-rose-800', invalid: 'bg-slate-200 text-slate-700',
}

/** Settable statuses, in the same groups as the views. */
export function StatusOptions() {
    return <>{LEAD_VIEWS.map(v => {
        const own = 'statuses' in v ? SETTABLE_STATUSES.filter(s => (v.statuses as readonly LeadStatus[]).includes(s)) : []
        return own.length > 0 && <optgroup key={v.key} label={v.label}>{own.map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</optgroup>
    })}</>
}

/** Closed Won here pays nobody: a deal HUB should track has to become a case. */
export const confirmStatus = async (s: SettableStatus) => s !== 'closed_won' || askConfirm({
    title: 'Closed Won without a case?', tone: 'warn', confirmLabel: 'Mark as Closed Won',
    message: 'Use this for old deals only. For a new deal, use “Convert to case”, so HUB tracks its commission and lock-in.',
})

/** The status as a coloured pill that is also the dropdown. A case's lead shows the case's own stage instead. */
export default function StatusSelect({ status, name, disabled, onChange, large }: {
    status: LeadStatus; name: string; disabled?: boolean; large?: boolean; onChange: (s: SettableStatus) => void
}) {
    // The words are drawn under a see-through dropdown, so a long status wraps instead of being cut off.
    return (
        <span className={`relative inline-flex items-center max-w-full rounded-2xl font-semibold leading-tight has-focus-visible:ring-2 has-focus-visible:ring-[#03a9e7] ${TONE[statusTone(status)]} ${large ? 'text-sm min-h-11 pl-4 pr-10' : 'text-xs min-h-9 py-1 pl-3 pr-8'} ${disabled ? 'opacity-60' : ''}`}>
            {STATUS_LABELS[status]}
            <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-70" />
            <select aria-label={`Status of ${name}`} disabled={disabled} value={status}
                onChange={async e => { const s = e.target.value as SettableStatus; if (await confirmStatus(s)) onChange(s) }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer">
                {status === 'converted' && <option value="converted" disabled>{STATUS_LABELS.converted}</option>}
                <StatusOptions />
            </select>
        </span>
    )
}

export function CasePill({ text }: { text: string }) {
    return <span className={`inline-flex items-center min-h-9 px-3 py-1 rounded-2xl text-xs leading-tight font-semibold ${TONE.won}`}>{text}</span>
}
