'use client'

import { useCallback, useEffect, useState, type ElementType } from 'react'
import Link from 'next/link'
import { Activity, ArrowRight, BadgeCheck, Bell, Clock, DollarSign, Info, RefreshCw } from 'lucide-react'
import EmptyState from '@/components/shared/EmptyState'
import LoadFailed from '@/components/shared/LoadFailed'
import Skeleton from '@/components/shared/Skeleton'
import { formatDate } from '@/lib/utils/formatDate'
import { getJson } from '@/lib/shared/getJson'
import type { NotificationItem, NotificationType } from '@/app/api/property/notifications/route'

const TYPE_CONFIG: Record<NotificationType, { icon: ElementType; color: string; bg: string; label: string }> = {
    reminder: { icon: Clock, color: '#c2410c', bg: '#fff7ed', label: 'Reminder' },
    status_changed: { icon: Activity, color: '#2563eb', bg: '#eff6ff', label: 'Status Update' },
    commission_updated: { icon: DollarSign, color: '#047857', bg: '#ecfdf5', label: 'Commission' },
    lockin_confirmed: { icon: BadgeCheck, color: '#047857', bg: '#ecfdf5', label: 'Lock-in' },
    admin_update: { icon: Info, color: '#475569', bg: '#f1f5f9', label: 'Update' },
}

/** A reminder's date can be ahead of today, so it is shown as a date, never "Just now". */
function when(dateStr: string): string {
    const mins = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000)
    const hours = Math.floor(mins / 60), days = Math.floor(hours / 24)
    if (mins < 0 || days > 30) return formatDate(dateStr)
    if (days >= 1) return `${days}d ago`
    if (hours >= 1) return `${hours}h ago`
    return mins >= 1 ? `${mins}m ago` : 'Just now'
}

const fetchNotifications = () => getJson<{ notifications?: NotificationItem[] }>('/api/property/notifications').then(j => j.notifications ?? [])

export default function PropertyNotificationsPage() {
    // null = not loaded yet, which is not the same as "none".
    const [items, setItems] = useState<NotificationItem[] | null>(null)
    const [busy, setBusy] = useState(true)
    const [failed, setFailed] = useState(false)

    const load = useCallback(() => fetchNotifications()
        .then(list => { setItems(list); setFailed(false) })
        .catch(() => setFailed(true)) // what was already on screen stays
        .finally(() => setBusy(false)), [])
    useEffect(() => { load() }, [load])
    const refresh = () => { setBusy(true); load() }

    return (
        <div className="max-w-3xl flex flex-col gap-5">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="ios-page-title flex items-center gap-2"><Bell size={22} className="text-[#34d399]" /> Notifications</h1>
                        {!!items?.length && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{items.length}</span>}
                    </div>
                    <p className="page-subtitle">Lock-in reminders, commission updates, and case alerts.</p>
                </div>
                <button type="button" onClick={refresh} disabled={busy} className="min-h-10 px-2 flex items-center gap-1.5 text-sm font-medium on-navy-muted hover:underline disabled:opacity-60 shrink-0">
                    <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Refresh
                </button>
            </div>

            {failed && !busy && <LoadFailed message={items ? 'Couldn’t refresh. Showing what was loaded earlier.' : 'Couldn’t load your notifications.'} onRetry={refresh} />}

            {!items && busy && (
                <div className="card p-4 flex flex-col gap-3" aria-busy="true" aria-label="Loading your notifications">
                    {[0, 1, 2, 3].map(i => <Skeleton key={i} height={60} radius={10} />)}
                </div>
            )}

            {items?.length === 0 && (
                <EmptyState icon={Bell} iconColor="#059669" title="All caught up" description="Commission updates, status changes and lock-in reminders from TLC will appear here." />
            )}

            {!!items?.length && (
                <ul className="card divide-y divide-slate-100 overflow-hidden">
                    {items.map(n => {
                        const { icon: Icon, color, bg, label } = TYPE_CONFIG[n.type]
                        return (
                            <li key={`${n.type}-${n.id}`}>
                                <Link href={`/property/cases/${n.case_id}`} className="pressable flex items-start gap-3.5 px-4 py-4 hover:bg-slate-50">
                                    <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5" style={{ background: bg }}><Icon size={16} color={color} /></span>
                                    <span className="flex-1 min-w-0">
                                        <span className="inline-block text-[11px] font-bold px-1.5 py-0.5 rounded mb-1" style={{ color, background: bg }}>{label}</span>
                                        <span className="block text-sm font-semibold text-slate-800">{n.title}</span>
                                        <span className="block text-xs text-slate-500 mt-0.5 wrap-anywhere">{n.body}</span>
                                    </span>
                                    <span className="flex flex-col items-end gap-1.5 shrink-0">
                                        <span className="text-xs text-slate-500 whitespace-nowrap">{when(n.date)}</span>
                                        <ArrowRight size={14} className="text-slate-300" />
                                    </span>
                                </Link>
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}
