'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Briefcase, Building2, Check, Info, Loader2, Pencil, StickyNote, User } from 'lucide-react'
import CaseTypeSelector from '@/components/property/CaseTypeSelector'
import BankDropdown from '@/components/property/BankDropdown'
import { BackLink, CommissionPanel, Field, FieldError, NotesInput, NumberInput, SectionCard, TextInput } from '@/components/property/formFields'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import Skeleton from '@/components/shared/Skeleton'
import { calculateCommission } from '@/lib/property/commission'
import { refreshCases } from '@/lib/property/useCases'
import type { PropertyCaseStatus, PropertyCaseType } from '@/lib/types/property'

interface FormState {
    case_type: PropertyCaseType | null
    client_name: string
    client_mobile: string
    client_email: string
    bank_id: string
    interest_rate: string
    balance_tenure_months: string
    outstanding_loan_amount: string
    subsidy_amount: string
    notes: string
}
type FieldErrors = Partial<Record<keyof FormState, string>>

const EDITABLE_STATUSES: PropertyCaseStatus[] = ['draft', 'submitted']
const str = (v: unknown) => (v == null ? '' : String(v))
const num = (v: string) => (v ? parseFloat(v) : null)

export default function EditCasePage() {
    const caseId = useParams().id as string
    const router = useRouter()
    const casePage = `/property/cases/${caseId}`

    const [form, setForm] = useState<FormState | null>(null)
    // 'failed' can be retried; anything else is the reason this case can't be edited.
    const [blocked, setBlocked] = useState<{ failed: boolean; message: string } | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [errors, setErrors] = useState<FieldErrors>({})
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        let active = true
        fetch(`/api/property/cases/${caseId}`)
            .then(async r => {
                if (!active) return
                if (r.status === 403) return setBlocked({ failed: false, message: 'You don’t have access to this case.' })
                if (r.status === 404) return setBlocked({ failed: false, message: 'This case can’t be found.' })
                if (!r.ok) throw new Error()
                const c = (await r.json()).data
                if (!active) return
                if (!EDITABLE_STATUSES.includes(c.status)) return setBlocked({ failed: false, message: 'This case can no longer be edited. Contact TLC if something needs to change.' })
                setForm({
                    case_type: c.case_type ?? null,
                    client_name: str(c.client_name), client_mobile: str(c.client_mobile), client_email: str(c.client_email),
                    bank_id: str(c.bank_id), interest_rate: str(c.interest_rate), balance_tenure_months: str(c.balance_tenure_months),
                    outstanding_loan_amount: str(c.outstanding_loan_amount), subsidy_amount: str(c.subsidy_amount), notes: str(c.notes),
                })
            })
            .catch(() => { if (active) setBlocked({ failed: true, message: 'Couldn’t load this case.' }) })
        return () => { active = false }
    }, [caseId, attempt])

    function set<K extends keyof FormState>(key: K, value: FormState[K]) {
        setForm(f => f && { ...f, [key]: value })
        setErrors(e => ({ ...e, [key]: undefined }))
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault()
        if (!form) return
        const found: FieldErrors = {}
        if (!form.case_type) found.case_type = 'Please select a case type'
        if (!form.client_name.trim()) found.client_name = 'Client name is required'
        if (!form.client_mobile.trim()) found.client_mobile = 'Client mobile is required'
        setErrors(found)
        // Said next to the button too: the field itself is usually off the top of the screen.
        const first = Object.values(found)[0]
        setSubmitError(first ? `${first}.` : null)
        if (first) return

        setSaving(true)
        try {
            const res = await fetch(`/api/property/cases/${caseId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    case_type: form.case_type,
                    client_name: form.client_name.trim(),
                    client_mobile: form.client_mobile.trim(),
                    client_email: form.client_email.trim() || null,
                    bank_id: form.bank_id || null,
                    interest_rate: num(form.interest_rate),
                    balance_tenure_months: num(form.balance_tenure_months),
                    outstanding_loan_amount: num(form.outstanding_loan_amount),
                    subsidy_amount: num(form.subsidy_amount),
                    notes: form.notes.trim() || null,
                }),
            })
            const json = await res.json().catch(() => null)
            if (!res.ok) {
                setSubmitError(json?.error ?? 'Couldn’t save your changes. Please try again.')
                setSaving(false)
                return
            }
            refreshCases()
            router.push(`${casePage}?updated=true`) // stays on "Saving…" until the case opens
        } catch {
            setSubmitError('Couldn’t save your changes. Check your connection and try again.')
            setSaving(false)
        }
    }

    const loan = parseFloat(form?.outstanding_loan_amount ?? '') || 0
    const preview = loan > 0 ? calculateCommission(loan) : null

    return (
        <div className="max-w-3xl mx-auto flex flex-col gap-5">
            <div>
                <BackLink href={casePage}>Back to Case</BackLink>
                <h1 className="ios-page-title flex items-center gap-2 mt-1"><Pencil size={20} className="text-[#34d399]" /> Edit Case</h1>
                <p className="page-subtitle">Update case details before TLC begins review.</p>
            </div>

            {blocked && (blocked.failed
                ? <LoadFailed message={blocked.message} onRetry={() => { setBlocked(null); setAttempt(n => n + 1) }} />
                : (
                    <div className="card p-10 flex flex-col items-center text-center gap-3">
                        <Info size={26} className="text-slate-400" />
                        <p className="text-sm text-slate-600">{blocked.message}</p>
                        <Link href={casePage} className="btn-outline">Back to Case</Link>
                    </div>
                ))}

            {!blocked && !form && (
                <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading this case">
                    <Skeleton height={210} radius={14} /><Skeleton height={190} radius={14} /><Skeleton height={260} radius={14} />
                </div>
            )}

            {form && (
                <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
                    <SectionCard title="Case Type" icon={Briefcase}>
                        <CaseTypeSelector value={form.case_type} onChange={v => set('case_type', v)} />
                        {errors.case_type && <FieldError>{errors.case_type}</FieldError>}
                    </SectionCard>

                    <SectionCard title="Client Information" icon={User}>
                        <div className="grid sm:grid-cols-2 gap-4">
                            <Field label="Full Name" required error={errors.client_name}>
                                <TextInput value={form.client_name} onChange={v => set('client_name', v)} placeholder="Jane Tan" hasError={!!errors.client_name} />
                            </Field>
                            <Field label="Mobile Number" required error={errors.client_mobile}>
                                <TextInput type="tel" value={form.client_mobile} onChange={v => set('client_mobile', v)} placeholder="+65 9123 4567" hasError={!!errors.client_mobile} />
                            </Field>
                            <Field label="Email (optional)">
                                <TextInput type="email" value={form.client_email} onChange={v => set('client_email', v)} placeholder="jane@email.com" />
                            </Field>
                        </div>
                    </SectionCard>

                    <SectionCard title="Mortgage Details" icon={Building2}>
                        <div className="grid sm:grid-cols-2 gap-4">
                            <Field label="Bank"><BankDropdown value={form.bank_id} onChange={v => set('bank_id', v)} optional /></Field>
                            <Field label="Interest Rate (% p.a.)"><NumberInput value={form.interest_rate} onChange={v => set('interest_rate', v)} decimals={4} suffix="%" placeholder="e.g. 3.15" /></Field>
                            <Field label="Balance Tenure (months)"><NumberInput value={form.balance_tenure_months} onChange={v => set('balance_tenure_months', v)} decimals={0} placeholder="e.g. 240" /></Field>
                            <Field label="Outstanding Loan Amount (S$)"><NumberInput value={form.outstanding_loan_amount} onChange={v => set('outstanding_loan_amount', v)} group placeholder="e.g. 500,000" /></Field>
                            <Field label="Subsidy Amount (S$, optional)"><NumberInput value={form.subsidy_amount} onChange={v => set('subsidy_amount', v)} group placeholder="e.g. 2,000" /></Field>
                        </div>
                        {preview && <div className="mt-5"><CommissionPanel title="Estimated Commission" {...preview} /></div>}
                    </SectionCard>

                    <SectionCard title="Notes" icon={StickyNote}>
                        <NotesInput value={form.notes} onChange={v => set('notes', v)} placeholder="Any additional notes for the TLC team (optional)…" />
                    </SectionCard>

                    <div className="pb-6">
                        {submitError && <div role="alert"><InlineAlert type="error" message={submitError} onDismiss={() => setSubmitError(null)} /></div>}
                        <div className="flex gap-3">
                            <button type="submit" disabled={saving} className="btn-emerald btn-lg disabled:opacity-60">
                                {saving ? <><Loader2 size={16} className="animate-spin" /> Saving…</> : <><Check size={16} /> Save Changes</>}
                            </button>
                            <Link href={casePage} className="btn-outline btn-lg">Cancel</Link>
                        </div>
                    </div>
                </form>
            )}
        </div>
    )
}
