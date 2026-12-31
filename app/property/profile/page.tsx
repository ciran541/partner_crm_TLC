'use client'

import { Suspense, useCallback, useEffect, useState, type ElementType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { BadgeCheck, Building2, Calendar, CalendarCheck, CalendarX, Check, ChevronDown, Loader2, Lock, LogOut, Mail, Pencil, Phone, Shield, User, X } from 'lucide-react'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import Skeleton from '@/components/shared/Skeleton'
import TwoStepCard from '@/components/auth/TwoStepCard'
import { checkCurrentPassword } from '@/lib/auth/twoStepClient'
import { Field, SectionCard, TextInput, inputClass } from '@/components/property/formFields'
import { accountLabel, isAdmin } from '@/lib/permissions'
import { signOutProperty } from '@/lib/property/signOut'
import { getJson } from '@/lib/shared/getJson'
import { supabase } from '@/lib/supabase/client'
import { formatDate } from '@/lib/utils/formatDate'
import type { AppType, SubscriptionTier, UserRole } from '@/lib/types/shared'

interface ProfileData {
    id: string
    name: string
    full_name: string | null
    mobile: string | null
    cea_registration_no: string | null
    agency_name: string | null
    joined_at: string | null
    email: string | null
    role: UserRole
    status: string
    app_type: AppType
    subscription_tier?: SubscriptionTier | null
}
interface FormState { full_name: string; mobile: string; cea_registration_no: string; agency_name: string }
type Notice = { type: 'success' | 'error'; message: string }

const toForm = (p: ProfileData): FormState => ({
    full_name: p.full_name ?? '', mobile: p.mobile ?? '', cea_registration_no: p.cea_registration_no ?? '', agency_name: p.agency_name ?? '',
})

const CALENDAR_ERRORS: Record<string, string> = {
    access_denied: 'You denied calendar access. Connect again to enable sync.',
    token_exchange: 'Failed to complete Google authorisation. Please try again.',
    no_code: 'Google did not return an authorisation code. Please try again.',
    state_mismatch: 'That connection link wasn’t started from this page. Tap Connect here to try again.',
    save_failed: 'Google approved, but HUB couldn’t save the connection. Please try again.',
}
/** What Google's connection page sent us back with, if anything. */
function calendarNotice(params: URLSearchParams): Notice | null {
    if (params.get('calendar') === 'connected') return { type: 'success', message: 'Google Calendar connected. Follow-up dates will now appear in your calendar.' }
    const err = params.get('calendar_error')
    return err ? { type: 'error', message: CALENDAR_ERRORS[err] ?? 'Google Calendar connection failed. Please try again.' } : null
}

export default function PropertyProfilePage() {
    return <Suspense fallback={<Shell><ProfileSkeleton /></Shell>}><ProfileContent /></Suspense>
}

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <div className="max-w-2xl flex flex-col gap-5">
            <div>
                <h1 className="ios-page-title flex items-center gap-2"><User size={22} className="text-[#34d399]" /> Profile</h1>
                <p className="page-subtitle">Manage your profile and account details.</p>
            </div>
            {children}
        </div>
    )
}

function ProfileSkeleton() {
    return (
        <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your profile">
            <Skeleton height={112} radius={14} /><Skeleton height={250} radius={14} /><Skeleton height={190} radius={14} />
        </div>
    )
}

function ProfileContent() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const [profile, setProfile] = useState<ProfileData | null>(null)
    const [failed, setFailed] = useState(false)
    const [notice, setNotice] = useState<Notice | null>(() => calendarNotice(searchParams))
    const [form, setForm] = useState<FormState | null>(null) // null = not editing
    const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
    const [saveError, setSaveError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)

    const load = useCallback(() => {
        getJson<{ data: ProfileData }>('/api/property/profile').then(j => setProfile(j.data)).catch(() => setFailed(true))
    }, [])
    useEffect(() => { load() }, [load])

    const fromGoogle = searchParams.has('calendar') || searchParams.has('calendar_error')
    useEffect(() => { if (fromGoogle) router.replace('/property/profile') }, [fromGoogle, router])

    const clearNotice = useCallback(() => setNotice(null), [])
    const edit = (key: keyof FormState) => (v: string) => { setForm(f => f && { ...f, [key]: v }); setErrors(e => ({ ...e, [key]: undefined })) }
    const closeEdit = () => { setForm(null); setErrors({}); setSaveError(null) }

    async function handleSave(e: React.FormEvent) {
        e.preventDefault()
        setSaving(true)
        setSaveError(null)
        setErrors({})
        try {
            const res = await fetch('/api/property/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
            const json = await res.json().catch(() => null)
            if (!res.ok) {
                if (json?.fields) setErrors(json.fields)
                else setSaveError(json?.error ?? 'Couldn’t save your profile. Please try again.')
                return
            }
            setProfile(json.data)
            closeEdit()
            setNotice({ type: 'success', message: 'Profile updated.' })
        } catch {
            setSaveError('Couldn’t save your profile. Check your connection and try again.')
        } finally {
            setSaving(false)
        }
    }

    if (failed) return <Shell><LoadFailed message="Couldn’t load your profile." onRetry={() => { setFailed(false); load() }} /></Shell>
    if (!profile) return <Shell><ProfileSkeleton /></Shell>

    const displayName = profile.full_name || profile.name || profile.email?.split('@')[0] || 'Agent'

    return (
        <Shell>
            {notice && <div className="-mb-4"><InlineAlert type={notice.type} message={notice.message} onDismiss={clearNotice} /></div>}

            <div className="card p-5 sm:p-6 flex items-start gap-4">
                <span className="w-14 h-14 rounded-full bg-[#059669] text-white text-xl font-bold flex items-center justify-center shrink-0">{displayName.charAt(0).toUpperCase()}</span>
                <div className="flex-1 min-w-0">
                    <h2 className="text-lg font-bold text-slate-800 truncate">{displayName}</h2>
                    <p className="text-sm text-slate-500 truncate">{profile.email}</p>
                    <div className="flex flex-wrap gap-2 mt-2">
                        {profile.cea_registration_no && <span className="status-badge bg-emerald-50 text-emerald-700"><BadgeCheck size={11} /> CEA {profile.cea_registration_no}</span>}
                        {profile.agency_name && <span className="status-badge bg-slate-100 text-slate-600"><Building2 size={11} /> {profile.agency_name}</span>}
                    </div>
                </div>
                {!form && <button type="button" onClick={() => { setNotice(null); setForm(toForm(profile)) }} className="btn-outline btn-sm min-h-10 shrink-0"><Pencil size={13} /> Edit</button>}
            </div>

            {form ? (
                <SectionCard title="Edit Profile" icon={Pencil}>
                    <form onSubmit={handleSave} noValidate className="flex flex-col gap-4">
                        <div className="grid sm:grid-cols-2 gap-4">
                            <Field label="Full Name" required error={errors.full_name}><TextInput value={form.full_name} onChange={edit('full_name')} placeholder="e.g. Jane Tan" hasError={!!errors.full_name} /></Field>
                            <Field label="Mobile Number" required error={errors.mobile}><TextInput type="tel" value={form.mobile} onChange={edit('mobile')} placeholder="+65 9123 4567" hasError={!!errors.mobile} /></Field>
                            <Field label="CEA Registration No." required error={errors.cea_registration_no}><TextInput value={form.cea_registration_no} onChange={edit('cea_registration_no')} placeholder="e.g. R012345A" hasError={!!errors.cea_registration_no} /></Field>
                            <Field label="Agency Name" error={errors.agency_name}><TextInput value={form.agency_name} onChange={edit('agency_name')} placeholder="e.g. PropNex Realty" hasError={!!errors.agency_name} /></Field>
                        </div>
                        {saveError && <div role="alert" className="-mb-4"><InlineAlert type="error" message={saveError} onDismiss={() => setSaveError(null)} /></div>}
                        <div className="flex gap-3">
                            <button type="submit" disabled={saving} className="btn-emerald disabled:opacity-60">{saving ? <><Loader2 size={15} className="animate-spin" /> Saving…</> : <><Check size={15} /> Save Changes</>}</button>
                            <button type="button" onClick={closeEdit} disabled={saving} className="btn-ghost">Cancel</button>
                        </div>
                    </form>
                </SectionCard>
            ) : (
                <SectionCard title="Agent Details" icon={User}>
                    <div className="grid sm:grid-cols-2 gap-4">
                        <Row icon={User} label="Full Name" value={profile.full_name} empty="Not set" />
                        <Row icon={Phone} label="Mobile" value={profile.mobile} empty="Not set" />
                        <Row icon={BadgeCheck} label="CEA Registration" value={profile.cea_registration_no} empty="Not set (required)" highlight />
                        <Row icon={Building2} label="Agency" value={profile.agency_name} empty="Not set" />
                    </div>
                </SectionCard>
            )}

            <SectionCard title="Account" icon={Shield}>
                <div className="grid sm:grid-cols-2 gap-4">
                    <Row icon={Mail} label="Email" value={profile.email} />
                    <Row icon={Shield} label="Plan" value={accountLabel(profile.role, profile.app_type, profile.subscription_tier)} />
                    <Row icon={Calendar} label="Joined" value={profile.joined_at ? formatDate(profile.joined_at) : null} />
                </div>
            </SectionCard>

            <GoogleCalendarCard onNotice={setNotice} />
            <TwoStepCard compulsory={isAdmin(profile.role)} />
            <PasswordCard email={profile.email ?? ''} onSaved={() => setNotice({ type: 'success', message: 'Password changed.' })} />

            <button type="button" onClick={async () => { await signOutProperty(); router.push('/login') }}
                className="card pressable w-full min-h-12 flex items-center justify-center gap-2 text-sm font-semibold text-red-600">
                <LogOut size={16} /> Sign Out
            </button>
        </Shell>
    )
}

function Row({ icon: Icon, label, value, empty = '—', highlight = false }: { icon: ElementType; label: string; value?: string | null; empty?: string; highlight?: boolean }) {
    return (
        <div className="flex items-start gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-slate-50 flex items-center justify-center shrink-0"><Icon size={15} className="text-slate-500" /></span>
            <div className="min-w-0">
                <p className="text-xs text-slate-500 font-medium">{label}</p>
                <p className={`text-sm wrap-anywhere ${value ? 'text-slate-800 font-medium' : highlight ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>{value || empty}</p>
            </div>
        </div>
    )
}

function GoogleCalendarCard({ onNotice }: { onNotice: (n: Notice) => void }) {
    // null = not known yet. A failed check must never read as "not connected".
    const [connected, setConnected] = useState<boolean | null>(null)
    const [failed, setFailed] = useState(false)
    const [busy, setBusy] = useState(false)

    const check = useCallback(() => {
        getJson<{ connected?: boolean }>('/api/property/google/status').then(j => setConnected(!!j.connected)).catch(() => setFailed(true))
    }, [])
    useEffect(() => { check() }, [check])

    async function disconnect() {
        setBusy(true)
        try {
            const res = await fetch('/api/property/google/disconnect', { method: 'POST' })
            if (!res.ok) throw new Error()
            setConnected(false)
            onNotice({ type: 'success', message: 'Google Calendar disconnected.' })
        } catch {
            onNotice({ type: 'error', message: 'Couldn’t disconnect Google Calendar. Please try again.' })
        } finally {
            setBusy(false)
        }
    }

    return (
        <SectionCard title="Integrations" icon={CalendarCheck}>
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3 flex-1 min-w-52">
                    <span className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                        {connected ? <CalendarCheck size={16} className="text-[#059669]" /> : <CalendarX size={16} className="text-slate-400" />}
                    </span>
                    <div>
                        <p className="text-sm font-semibold text-slate-800">Google Calendar</p>
                        <p className={`text-xs mt-0.5 ${failed ? 'text-red-600' : 'text-slate-500'}`}>
                            {failed ? 'Couldn’t check whether your calendar is connected.'
                                : connected === null ? 'Checking…'
                                : connected ? 'Connected. Follow-up dates sync to your calendar automatically.'
                                : 'Connect to add follow-up dates to your Google Calendar automatically.'}
                        </p>
                    </div>
                </div>
                {failed ? <button type="button" onClick={() => { setFailed(false); check() }} className="btn-outline btn-sm min-h-10">Try again</button>
                    : connected === true ? (
                        <button type="button" onClick={disconnect} disabled={busy} className="min-h-10 px-3 rounded-lg border border-red-200 text-sm font-medium text-red-600 flex items-center gap-1.5 hover:bg-red-50 disabled:opacity-60">
                            {busy ? <Loader2 size={13} className="animate-spin" /> : <X size={13} />} Disconnect
                        </button>
                    ) : connected === false && (
                        // A full page visit on purpose: this address sends the agent on to Google.
                        <a href="/api/property/google/auth" className="btn-emerald"><CalendarCheck size={14} /> Connect</a>
                    )}
            </div>
        </SectionCard>
    )
}

const NO_PASSWORDS = { current: '', next: '', confirm: '' }

function PasswordCard({ email, onSaved }: { email: string; onSaved: () => void }) {
    const [open, setOpen] = useState(false)
    const [form, setForm] = useState(NO_PASSWORDS)
    const [error, setError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const toggle = () => { setOpen(v => !v); setError(null); setForm(NO_PASSWORDS) }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault()
        if (form.next.length < 6) return setError('New password must be at least 6 characters.')
        if (form.next !== form.confirm) return setError('New passwords do not match.')
        setError(null)
        setSaving(true)
        try {
            const current = await checkCurrentPassword(email, form.current)
            if (current !== 'ok') return setError(current === 'wrong' ? 'Current password is incorrect.' : 'Couldn’t check your current password. Please try again.')
            const { error: failed } = await supabase.auth.updateUser({ password: form.next })
            if (failed) return setError(failed.message)
            toggle()
            onSaved()
        } finally {
            setSaving(false)
        }
    }

    const field = (key: keyof typeof NO_PASSWORDS, label: string, placeholder: string) => (
        <Field label={label}>
            <input type="password" required autoComplete={key === 'current' ? 'current-password' : 'new-password'} value={form[key]} placeholder={placeholder}
                onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} className={inputClass()} />
        </Field>
    )

    return (
        <div className="card overflow-hidden">
            <button type="button" onClick={toggle} aria-expanded={open} className="w-full flex items-center gap-3 p-5 sm:p-6 text-left hover:bg-slate-50 transition-colors">
                <span className="w-9 h-9 rounded-lg bg-slate-50 flex items-center justify-center shrink-0"><Lock size={15} className="text-slate-500" /></span>
                <span className="flex-1">
                    <span className="block text-sm font-semibold text-slate-800">Change Password</span>
                    <span className="block text-xs text-slate-500 mt-0.5">Update your login password</span>
                </span>
                <ChevronDown size={18} className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <form onSubmit={handleSubmit} className="px-5 sm:px-6 pb-6 pt-5 border-t border-slate-100 flex flex-col gap-4">
                    {field('current', 'Current Password', 'Enter your current password')}
                    {field('next', 'New Password', 'At least 6 characters')}
                    {field('confirm', 'Confirm New Password', 'Re-enter new password')}
                    {error && <div role="alert" className="-mb-4"><InlineAlert type="error" message={error} onDismiss={() => setError(null)} /></div>}
                    <div className="flex gap-3">
                        <button type="submit" disabled={saving} className="btn-emerald disabled:opacity-60">{saving ? <><Loader2 size={15} className="animate-spin" /> Saving…</> : <><Check size={15} /> Update Password</>}</button>
                        <button type="button" onClick={toggle} disabled={saving} className="btn-ghost">Cancel</button>
                    </div>
                </form>
            )}
        </div>
    )
}
