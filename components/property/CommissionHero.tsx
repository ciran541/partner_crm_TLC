'use client'

import type { ReactNode } from 'react'
import { COMMISSION_STATUS_CONFIG, money, type Earnings } from '@/lib/property/caseDisplay'
import type { PropertyCommissionStatus } from '@/lib/types/property'

const PARTS: PropertyCommissionStatus[] = ['pending', 'confirmed', 'paid']

/**
 * The agent's commission: the total and the three parts it is made of (they
 * always add up). `earnings` null = not every case is loaded yet: dashes, never
 * a total that is too low. Used by the Dashboard and Earnings.
 */
export default function CommissionHero({ earnings, note, action }: { earnings: Earnings | null; note?: string; action?: ReactNode }) {
    const show = (n?: number) => (n == null ? '–' : money(n))
    return (
        <section className="card p-5 sm:p-6" style={{ borderLeft: '4px solid #059669' }}>
            <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                    <p className="metric-label">Total commission (your share)</p>
                    <p className="metric-value mt-2 text-[#0f172a]">{show(earnings?.total)}</p>
                    {note && <p className="text-xs text-slate-500 mt-2">{note}</p>}
                </div>
                {action}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-5">
                {PARTS.map(p => {
                    const cfg = COMMISSION_STATUS_CONFIG[p]
                    return (
                        <div key={p} className="rounded-xl bg-slate-50 border border-slate-100 px-4 py-3 flex sm:block items-center justify-between gap-3">
                            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.dot }} /> {cfg.label}
                            </p>
                            <p className="text-lg sm:text-xl font-extrabold sm:mt-1.5 leading-none tracking-tight" style={{ color: earnings ? cfg.color : '#cbd5e1' }}>
                                {show(earnings?.[p])}
                            </p>
                        </div>
                    )
                })}
            </div>
        </section>
    )
}
