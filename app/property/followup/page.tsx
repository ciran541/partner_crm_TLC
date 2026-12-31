'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, CalendarCheck, CalendarClock, CalendarDays, CheckCircle2, Clock, TrendingUp } from 'lucide-react'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import Skeleton from '@/components/shared/Skeleton'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import { getJson } from '@/lib/shared/getJson'
import { todaySgt } from '@/lib/shared/dates'
import { money } from '@/lib/property/caseDisplay'
import { dueLabel, FOLLOW_UP_TABS, followUpTab, groupFollowUps, urgentFollowUpTab, type FollowUpTab } from '@/lib/property/followUpTabs'

/**
 * Follow Up (Basic & Starter): cases the agent chose to follow up themselves.
 * Same look as Premium's Action Centre (tabs, one on screen at a time), but
 * its own rules: a follow-up can be marked done, and none is mandatory.
 */

interface FollowUpCase {
    id: string
    client_name: string
    client_mobile: string
    follow_up_date: string
    lock_in_period?: number
    package_type?: string
    banker_name?: string
    projected_agent_income?: number
    agent_commission_amount?: number
    banks?: { id: string; name: string } | null
}

const fmt = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })

const TABS: Record<FollowUpTab, { label: string; empty: string; tone: string }> = {
    overdue: { label: 'Overdue', empty: 'No overdue follow-ups.', tone: 'text-red-600' },
    today: { label: 'Today', empty: 'Nothing left for today.', tone: 'text-amber-600' },
    upcoming: { label: 'Upcoming', empty: 'No upcoming follow-ups.', tone: 'text-emerald-600' },
}

export default function FollowUpPage() {
    // null = the server hasn't answered yet: never shown as "none".
    const [cases, setCases] = useState<FollowUpCase[] | null>(null)
    const [failed, setFailed] = useState(false)
    const [picked, setPicked] = useState<FollowUpTab | null>(null)
    const [alert, setAlert] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [savingId, setSavingId] = useState<string | null>(null)

    const load = useCallback(() => {
        getJson<{ data?: FollowUpCase[] }>('/api/property/followup')
            .then(json => {
                const rows = json.data ?? []
                setCases(rows)
                setFailed(false)
                // Opens on the most urgent tab, once; after that only a tap changes it.
                setPicked(p => p ?? urgentFollowUpTab(groupFollowUps(rows, todaySgt())) ?? 'overdue')
            })
            .catch(() => setFailed(true))
    }, [])
    useEffect(() => { load() }, [load])

    const today = todaySgt()
    const groups = cases && groupFollowUps(cases, today)
    const tab = picked ?? 'overdue'

    async function save(id: string, body: { completed: true } | { follow_up_date: string }): Promise<boolean> {
        setSavingId(id)
        setAlert(null)
        try {
            const res = await fetch(`/api/property/cases/${id}/followup`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            return res.ok
        } catch {
            return false
        } finally {
            setSavingId(null)
        }
    }

    async function markDone(c: FollowUpCase) {
        // There is no undo, so one stray tap must not lose the client.
        const ok = await askConfirm({
            title: `Mark ${c.client_name}’s follow-up as done?`,
            message: 'It leaves this list, and its reminder is removed from your calendar. To follow up again later, change the date instead.',
            confirmLabel: 'Mark done',
        })
        if (!ok) return
        if (await save(c.id, { completed: true })) {
            setCases(prev => prev && prev.filter(x => x.id !== c.id))
            setAlert({ type: 'success', message: 'Follow-up marked as done.' })
        } else {
            setAlert({ type: 'error', message: 'Couldn’t mark it as done. Please try again.' })
        }
    }

    async function saveDate(c: FollowUpCase, date: string) {
        if (await save(c.id, { follow_up_date: date })) {
            setCases(prev => prev && prev.map(x => (x.id === c.id ? { ...x, follow_up_date: date } : x)))
            setEditingId(null)
            const to = followUpTab(date, today)
            setAlert({ type: 'success', message: to === tab ? 'Follow-up date updated.' : `Follow-up date updated. Moved to ${TABS[to].label}.` })
        } else {
            setAlert({ type: 'error', message: 'Couldn’t update the date. Please try again.' })
        }
    }

    return (
        <div className="max-w-3xl mx-auto space-y-6">
            <div>
                <h1 className="ios-page-title flex items-center gap-2"><Clock size={22} className="text-[#34d399]" /> Follow Up</h1>
                <p className="page-subtitle">Clients you chose to follow up with yourself.</p>
            </div>

            {(groups ? cases.length > 0 : !failed) && (
                <Tabs groups={groups} active={groups ? tab : null} onPick={t => { setEditingId(null); setPicked(t) }} />
            )}

            {/* Floats, so saving deep in a long list neither hides it nor moves the list. */}
            {alert && (
                <div className="fixed bottom-24 md:bottom-4 inset-x-4 z-50 mx-auto max-w-md" role="status">
                    <InlineAlert type={alert.type} message={alert.message} onDismiss={() => setAlert(null)} />
                </div>
            )}

            {failed && <LoadFailed message={cases ? 'Couldn’t refresh. Showing what was loaded earlier.' : 'Couldn’t load your follow-ups.'} onRetry={load} />}

            {!groups ? (
                !failed && (
                    <div className="space-y-2.5" aria-busy="true" aria-label="Loading follow-ups">
                        {[0, 1, 2, 3].map(i => <Skeleton key={i} height={110} radius={14} />)}
                    </div>
                )
            ) : cases.length === 0 ? (
                <NoFollowUps />
            ) : (
                <div className="space-y-2.5" role="tabpanel" aria-label={TABS[tab].label}>
                    {groups[tab].length === 0
                        ? <TabEmpty tab={tab} groups={groups} onPick={setPicked} />
                        : groups[tab].map(c => (
                            <FollowUpCard key={c.id} c={c} today={today}
                                editing={editingId === c.id}
                                saving={savingId === c.id}
                                onEdit={() => { setAlert(null); setEditingId(editingId === c.id ? null : c.id) }}
                                onSaveDate={date => saveDate(c, date)}
                                onMarkDone={() => markDone(c)} />
                        ))}
                </div>
            )}
        </div>
    )
}

/** A count that isn't known yet shows a dash, never 0. */
function Tabs({ groups, active, onPick }: { groups: Record<FollowUpTab, FollowUpCase[]> | null; active: FollowUpTab | null; onPick: (t: FollowUpTab) => void }) {
    return (
        <div role="tablist" aria-label="Follow-ups" className="flex gap-1 p-1 rounded-2xl bg-white border border-slate-200">
            {FOLLOW_UP_TABS.map(t => {
                const on = t === active
                const n = groups?.[t].length
                return (
                    <button key={t} type="button" role="tab" aria-selected={on} disabled={!groups} onClick={() => onPick(t)}
                        className={`flex-1 min-h-15 px-3 rounded-xl text-center whitespace-nowrap transition-colors ${on ? 'bg-[#059669] text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                        <span className="block text-xs font-semibold">{TABS[t].label}</span>
                        <span className={`block text-xl font-extrabold leading-tight ${on ? '' : n ? TABS[t].tone : 'text-slate-300'}`}>{n ?? '–'}</span>
                    </button>
                )
            })}
        </div>
    )
}

function NoFollowUps() {
    return (
        <div className="card p-8 text-center space-y-2">
            <CalendarCheck size={28} className="text-emerald-500 mx-auto" />
            <p className="font-semibold text-slate-700">No follow-ups</p>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
                Cases where you chose to follow up yourself appear here once they have a Letter of Offer date and a lock-in period.
            </p>
            <Link href="/property/cases" className="min-h-11 inline-flex items-center gap-1.5 text-sm font-bold text-[#059669]">
                View all cases <ArrowRight size={14} />
            </Link>
        </div>
    )
}

/** A cleared tab: says so, and offers the next one with clients in it. */
function TabEmpty({ tab, groups, onPick }: { tab: FollowUpTab; groups: Record<FollowUpTab, FollowUpCase[]>; onPick: (t: FollowUpTab) => void }) {
    const next = urgentFollowUpTab(groups, tab)
    return (
        <div className="card p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-700">{TABS[tab].empty}</p>
            {next && (
                <button type="button" onClick={() => onPick(next)}
                    className="min-h-11 px-4 rounded-full bg-[#059669] text-white text-sm font-bold inline-flex items-center gap-1.5">
                    Go to {TABS[next].label} ({groups[next].length}) <ArrowRight size={14} />
                </button>
            )}
        </div>
    )
}

const ACTION = 'min-h-10 px-3.5 text-xs font-bold rounded-full border flex items-center gap-1.5 transition-colors disabled:opacity-50'

function FollowUpCard({ c, today, editing, saving, onEdit, onSaveDate, onMarkDone }: {
    c: FollowUpCase; today: string; editing: boolean; saving: boolean
    onEdit: () => void; onSaveDate: (date: string) => void; onMarkDone: () => void
}) {
    const [date, setDate] = useState(c.follow_up_date.slice(0, 10))
    const tab = followUpTab(c.follow_up_date, today)
    const income = c.projected_agent_income ?? c.agent_commission_amount
    const packageName = c.package_type ? c.package_type.charAt(0).toUpperCase() + c.package_type.slice(1) : ''
    const details = [
        c.banks?.name,
        c.banker_name,
        c.lock_in_period ? `${c.lock_in_period}yr ${packageName}`.trim() : null,
        c.client_mobile,
    ].filter(Boolean).join(' · ')

    return (
        <div className="card p-4" style={{ borderLeft: `3px solid ${tab === 'overdue' ? '#ef4444' : tab === 'today' ? '#f59e0b' : '#059669'}` }}>
            <Link href={`/property/cases/${c.id}`} className="text-sm font-bold text-slate-800 hover:text-[#059669] wrap-anywhere">
                {c.client_name}
            </Link>
            <p className={`text-xs mt-1 flex items-center gap-1 font-semibold ${tab === 'overdue' ? 'text-red-600' : tab === 'today' ? 'text-amber-600' : 'text-slate-500'}`}>
                <CalendarDays size={12} className="shrink-0" /> {fmt(c.follow_up_date)} · {dueLabel(c.follow_up_date, today)}
            </p>
            {details && <p className="text-xs text-slate-500 mt-1">{details}</p>}
            {income ? (
                <p className="text-[11px] font-semibold text-[#059669] mt-1 flex items-center gap-1">
                    <TrendingUp size={11} /> Potential income: {money(income)}
                </p>
            ) : null}

            {editing && (
                <form className="mt-3 p-3 rounded-xl bg-slate-50 flex items-end gap-2 flex-wrap"
                    onSubmit={e => { e.preventDefault(); if (date) onSaveDate(date) }}>
                    <label className="flex-1 min-w-40">
                        <span className="form-label">New follow-up date</span>
                        <input type="date" value={date} onChange={e => setDate(e.target.value)} required className="form-input" />
                    </label>
                    <button type="submit" disabled={saving || !date} className="btn-emerald min-h-11 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
                </form>
            )}

            <div className="flex gap-2 mt-3 flex-wrap items-center">
                <button type="button" onClick={() => { setDate(c.follow_up_date.slice(0, 10)); onEdit() }} disabled={saving}
                    className={`${ACTION} ${editing ? 'border-slate-300 text-slate-500' : 'border-[#059669] text-[#059669] hover:bg-emerald-50'}`}>
                    <CalendarClock size={13} /> {editing ? 'Close' : 'Adjust Date'}
                </button>
                {!editing && (
                    <button type="button" onClick={onMarkDone} disabled={saving}
                        className={`${ACTION} border-slate-200 text-slate-600 hover:bg-slate-50`}>
                        <CheckCircle2 size={13} /> {saving ? 'Saving…' : 'Mark Done'}
                    </button>
                )}
                <Link href={`/property/cases/${c.id}`} className="ml-auto min-h-10 px-2 text-xs font-semibold text-slate-500 hover:text-slate-700 flex items-center gap-1">
                    View<span className="hidden sm:inline -ml-0.5"> case</span> <ArrowRight size={12} />
                </Link>
            </div>
        </div>
    )
}
