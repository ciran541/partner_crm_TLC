'use client'

import { CalendarClock, MessageCircle, Phone, UserCheck } from 'lucide-react'
import { todaySgt } from '@/lib/insurance/promotions'
import { stageLabel } from '@/lib/insurance/stages'
import { internationalMobile, showMobile, timeAgo, type LeadPerson, type LeadRow, type SettableStatus } from '@/lib/leads/leads'
import StatusSelect, { CasePill } from './StatusSelect'

const th = 'px-3 py-2.5 text-left text-xs font-semibold text-slate-500 whitespace-nowrap'
const icon = 'w-11 h-11 rounded-lg inline-flex items-center justify-center text-[#0369a1] hover:bg-sky-100'
const dm = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })

/** The rows. Narrow screens drop columns and show the same facts under the name instead. */
export default function LeadTable({ rows, people, me, picked, onPick, onOpen, onChange }: {
    rows: LeadRow[]; people: LeadPerson[]; me: string
    picked: ReadonlySet<string>; onPick: (s: ReadonlySet<string>) => void
    onOpen: (id: string) => void
    onChange: (l: LeadRow, c: { status?: SettableStatus; assigned_to?: string | null }) => void
}) {
    const all = rows.every(r => picked.has(r.id))
    const toggle = (id: string) => { const s = new Set(picked); if (!s.delete(id)) s.add(id); onPick(s) }
    const today = todaySgt()
    return (
        <table className="w-full table-fixed">
            <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                    <th className="w-12 max-sm:hidden"><Tick label="Choose all" checked={all} onChange={() => onPick(all ? new Set() : new Set(rows.map(r => r.id)))} /></th>
                    <th className={`${th} max-sm:pl-4`}>Lead</th>
                    <th className={`${th} hidden xl:table-cell w-[21%]`}>Looking for</th>
                    <th className={`${th} hidden md:table-cell w-[17%] xl:w-[13%]`}>Source</th>
                    <th className={`${th} w-40 md:w-48`}>Status</th>
                    <th className={`${th} hidden lg:table-cell w-36`}>Assigned to</th>
                    <th className={`${th} hidden sm:table-cell w-28`}>Enquired</th>
                    <th className="hidden sm:table-cell w-14 lg:w-26"><span className="sr-only">Contact</span></th>
                </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
                {rows.map(l => {
                    const name = l.name || 'No name given'
                    const wa = internationalMobile(l.mobile)
                    return (
                        <tr key={l.id} onClick={() => onOpen(l.id)} className={`cursor-pointer align-middle ${picked.has(l.id) ? 'bg-sky-50' : 'hover:bg-slate-50'}`}>
                            <td className="max-sm:hidden" onClick={e => e.stopPropagation()}><Tick label={`Choose ${name}`} checked={picked.has(l.id)} onChange={() => toggle(l.id)} /></td>
                            <td className="px-3 py-2.5 max-sm:pl-4">
                                <button type="button" onClick={e => { e.stopPropagation(); onOpen(l.id) }} className="flex items-center gap-2 max-w-full text-left">
                                    {l.unread && <span role="img" aria-label="Not opened yet" className="w-2 h-2 rounded-full shrink-0 bg-[#03a9e7]" />}
                                    <span className={`text-sm text-[#052d4a] truncate ${l.unread ? 'font-bold' : 'font-semibold'}`}>{name}</span>
                                </button>
                                <p className="text-xs text-slate-500 truncate">{l.mobile ? showMobile(l.mobile) : l.email ?? 'No contact details'}</p>
                                {(l.is_client || l.enquiry_count > 1) && (
                                    <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs">
                                        {l.is_client && <span className="inline-flex items-center gap-1 font-semibold text-amber-700"><UserCheck size={12} /> Existing client</span>}
                                        {l.enquiry_count > 1 && <span className="text-slate-500">{l.enquiry_count} enquiries</span>}
                                    </p>
                                )}
                                {l.wants && <p className="xl:hidden text-xs text-slate-600 truncate mt-0.5">{l.wants}</p>}
                                <p className="md:hidden text-xs text-slate-500 truncate mt-0.5">{l.source_name}<span className="sm:hidden"> · {timeAgo(l.last_enquiry_at)}</span></p>
                            </td>
                            <td className="hidden xl:table-cell px-3 py-2.5 text-sm text-slate-700">{l.wants ?? <span className="text-slate-400">–</span>}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-sm text-slate-700 wrap-anywhere">{l.source_name}</td>
                            <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                                {l.case_id ? <CasePill text={`Case: ${l.case_stage ? stageLabel(l.case_stage) : 'open'}`} />
                                    : <StatusSelect status={l.status} name={name} onChange={s => onChange(l, { status: s })} />}
                                {l.follow_up_date && <p className={`mt-1 text-xs font-semibold flex items-center gap-1 ${l.follow_up_date <= today ? 'text-red-600' : 'text-slate-500'}`}><CalendarClock size={12} /> {dm(l.follow_up_date)}</p>}
                            </td>
                            <td className="hidden lg:table-cell px-3 py-2.5" onClick={e => e.stopPropagation()}>
                                <select aria-label={`${name} is assigned to`} disabled={!!l.case_id} value={l.assigned_to ?? ''} onChange={e => onChange(l, { assigned_to: e.target.value || null })}
                                    className={`h-9 w-full rounded-lg border border-transparent hover:border-slate-200 bg-transparent text-sm outline-none focus:border-[#03a9e7] ${l.assigned_to ? 'text-slate-700' : 'text-slate-400'}`}>
                                    <option value="">Unassigned</option>
                                    {l.assigned_to && !people.some(p => p.id === l.assigned_to) && <option value={l.assigned_to}>No access now</option>}
                                    {people.map(p => <option key={p.id} value={p.id}>{p.id === me ? 'Me' : p.name}</option>)}
                                </select>
                            </td>
                            <td className="hidden sm:table-cell px-3 py-2.5 text-xs text-slate-500">{timeAgo(l.last_enquiry_at)}</td>
                            <td className="hidden sm:table-cell pr-2 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                {l.mobile && <a href={`tel:${l.mobile}`} aria-label={`Call ${name}`} className={icon}><Phone size={17} /></a>}
                                {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${name}`} className={`${icon} max-lg:hidden`}><MessageCircle size={17} /></a>}
                            </td>
                        </tr>
                    )
                })}
            </tbody>
        </table>
    )
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
    return <label className="w-12 h-11 flex items-center justify-center cursor-pointer"><input type="checkbox" aria-label={label} className="w-4.5 h-4.5" checked={checked} onChange={onChange} /></label>
}
