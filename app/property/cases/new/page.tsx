'use client'

import { useEffect, useRef, useState, type ElementType, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Briefcase, Building2, Check, ChevronLeft, ChevronRight, FileText, FileWarning, Loader2, Sparkles, User } from 'lucide-react'
import CaseTypeSelector from '@/components/property/CaseTypeSelector'
import BankDropdown from '@/components/property/BankDropdown'
import DocumentUploader from '@/components/property/DocumentUploader'
import { BackLink, CommissionPanel, Field, FieldError, NotesInput, NumberInput, Pills, Select, TextInput } from '@/components/property/formFields'
import InlineAlert from '@/components/shared/InlineAlert'
import { calculateCommission } from '@/lib/property/commission'
import { projectAtLockinMaturity } from '@/lib/property/amortization'
import { CASE_TYPE_LABELS, money } from '@/lib/property/caseDisplay'
import { loadBanks, useBanks, type Bank } from '@/lib/property/banks'
import { refreshCases } from '@/lib/property/useCases'
import { getJson } from '@/lib/shared/getJson'
import { formatDate } from '@/lib/utils/formatDate'
import { supabase } from '@/lib/supabase/client'
import {
    BANKER_DATA, RESIDENTIAL_PROPERTY_TYPES, COMMERCIAL_PROPERTY_TYPES,
    FLOATING_RATE_TYPES, type CaseCategory, type FloatingRateType,
} from '@/lib/property/bankerData'
import type { PropertyCaseType } from '@/lib/types/property'
// Type-only: importing a runtime value from extractLetterOfOffer would pull
// its pdf-parse dynamic import into the client bundle.
import type { ExtractedLo, MortgageFieldPrefill } from '@/lib/property/extractLetterOfOffer'

interface FormState {
    case_type: PropertyCaseType | null
    client_name: string
    client_mobile: string
    client_email: string
    // Step 3
    bank_id: string
    case_category: CaseCategory | ''
    banker_name: string
    property_type: string
    property_address: string
    outstanding_loan_amount: string
    /** In YEARS on this form (sent as months). */
    balance_tenure_months: string
    subsidy_amount: string
    lock_in_period: string
    free_conversion: string
    package_type: 'fixed' | 'floating' | ''
    fixed_years: string
    floating_rate_type: FloatingRateType
    year_rates: string[]
    letter_of_offer_date: string
    followup_preference: 'self' | 'tlc' | ''
    notes: string
}
type FieldErrors = Partial<Record<keyof FormState, string>>

const INITIAL_FORM: FormState = {
    case_type: null,
    client_name: '', client_mobile: '', client_email: '',
    bank_id: '', case_category: '', banker_name: '', property_type: '', property_address: '',
    outstanding_loan_amount: '', balance_tenure_months: '', subsidy_amount: '',
    lock_in_period: '', free_conversion: '',
    package_type: '', fixed_years: '', floating_rate_type: '1MSORA', year_rates: [],
    letter_of_offer_date: '', followup_preference: '', notes: '',
}
/** The package answers, cleared whenever something they depend on changes. */
const NO_PACKAGE = { lock_in_period: '', free_conversion: '', package_type: '', fixed_years: '', year_rates: [] as string[] } as const

const STEP_LABELS = ['Case Type', 'Client Info', 'Mortgage', 'Submit']
const FOLLOW_UP_OPTIONS = [
    { value: 'self', title: 'I will follow up with this client myself', subtitle: 'TLC will send me a reminder at the end of the lock-in period.', split: '90% to you / 10% to TLC' },
    { value: 'tlc', title: 'I will inform the client that TLC will be following up', subtitle: 'TLC will contact the client directly at the end of the lock-in period.', split: '30% to you / 70% to TLC' },
] as const

const yearsText = (n: string) => `${n} ${n === '1' ? 'year' : 'years'}`

// ── Letter of Offer ──────────────────────────────────────────────────────────

type Prefill = Partial<Pick<FormState, 'outstanding_loan_amount' | 'balance_tenure_months' | 'lock_in_period' | 'package_type' | 'fixed_years' | 'year_rates' | 'letter_of_offer_date'>> & { floating_rate_type?: FloatingRateType }

/** Fills blanks only: what the Letter of Offer says is a head start, never a correction of what the agent typed. */
function applyPrefill(f: FormState, p: Prefill | null): FormState {
    if (!p) return f
    return {
        ...f,
        outstanding_loan_amount: f.outstanding_loan_amount || p.outstanding_loan_amount || '',
        balance_tenure_months: f.balance_tenure_months || p.balance_tenure_months || '',
        letter_of_offer_date: f.letter_of_offer_date || p.letter_of_offer_date || '',
        // The rates belong to the lock-in period, so they come together or not at all.
        ...(!f.lock_in_period && p.lock_in_period && {
            lock_in_period: p.lock_in_period,
            package_type: p.package_type ?? '',
            fixed_years: p.fixed_years ?? '',
            floating_rate_type: p.floating_rate_type ?? f.floating_rate_type,
            year_rates: p.year_rates ?? Array(parseInt(p.lock_in_period) || 0).fill(''),
        }),
    }
}

const BANK_ALIASES: Record<string, string> = {
    'united overseas bank': 'UOB',
    'oversea-chinese banking': 'OCBC',
    'oversea chinese banking': 'OCBC',
    'development bank of singapore': 'DBS',
    'standard chartered': 'SCB',
    'bank of china': 'BOC',
    'hongkong and shanghai': 'HSBC',
    'hong kong and shanghai': 'HSBC',
    citibank: 'CITI',
}

function matchBank(name: string, list: Bank[]): Bank | null {
    const norm = name.toLowerCase().replace(/\./g, '').trim()
    const direct = list.find(b => norm.includes(b.name.toLowerCase()) || b.name.toLowerCase().includes(norm))
    if (direct) return direct
    const code = Object.entries(BANK_ALIASES).find(([phrase]) => norm.includes(phrase))?.[1]
    return list.find(b => b.name.toUpperCase() === code) ?? null
}

/** Browser → Storage directly, so a large file never meets the server's request-size limit. */
async function uploadFile(file: File, folder: string): Promise<string> {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new Error('Your session expired. Please sign in again.')
    const ext = file.name.split('.').pop() || 'bin'
    const path = `${user.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const { error } = await supabase.storage.from('property-documents').upload(path, file)
    if (error) throw new Error('Could not upload that file. Please try again.')
    return path
}

// ── Page parts ───────────────────────────────────────────────────────────────

function StepBar({ current }: { current: number }) {
    return (
        <ol className="card px-4 py-4 sm:px-6 flex items-start" aria-label="Steps">
            {STEP_LABELS.map((label, i) => {
                const done = i < current, now = i === current
                return (
                    <li key={label} aria-current={now ? 'step' : undefined} className={`flex items-start ${i < STEP_LABELS.length - 1 ? 'flex-1' : ''}`}>
                        <span className="flex flex-col items-center gap-1 w-16">
                            <span className={`w-8 h-8 rounded-full border-2 flex items-center justify-center text-[13px] font-bold transition-colors ${done ? 'bg-[#059669] border-[#059669] text-white' : now ? 'bg-[#052d4a] border-[#052d4a] text-white' : 'bg-white border-slate-200 text-slate-500'}`}>
                                {done ? <Check size={14} /> : i + 1}
                            </span>
                            <span className={`text-[11px] font-semibold whitespace-nowrap ${done ? 'text-emerald-700' : now ? 'text-[#052d4a]' : 'text-slate-500'}`}>{label}</span>
                        </span>
                        {i < STEP_LABELS.length - 1 && <span className={`flex-1 h-0.5 rounded mt-4 ${done ? 'bg-[#059669]' : 'bg-slate-200'}`} />}
                    </li>
                )
            })}
        </ol>
    )
}

function StepCard({ step, icon: Icon, title, subtitle, children }: { step: number; icon: ElementType; title: string; subtitle?: string; children: ReactNode }) {
    return (
        <section className="card p-5 sm:p-7">
            <div className="flex items-center gap-3.5 mb-6">
                <span className="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0"><Icon size={22} className="text-[#059669]" /></span>
                <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Step {step} of 4</p>
                    <h2 className="text-lg font-extrabold text-slate-900 leading-tight">{title}</h2>
                    {subtitle && <p className="text-[13px] text-slate-500 mt-0.5">{subtitle}</p>}
                </div>
            </div>
            {children}
        </section>
    )
}

const Divider = ({ children }: { children: ReactNode }) => <h3 className="section-label border-t border-slate-100 pt-5 mt-6 mb-3.5">{children}</h3>

function StepNav({ onBack, onNext, hint }: { onBack?: () => void; onNext?: () => void; hint?: string }) {
    return (
        <div className="flex items-center justify-between gap-3 mt-7">
            {onBack ? <button type="button" onClick={onBack} className="btn-ghost"><ChevronLeft size={15} /> Back</button> : <span />}
            {onNext ? <button type="button" onClick={onNext} className="btn-emerald">Next <ChevronRight size={15} /></button>
                : hint && <p className="text-[13px] font-medium text-slate-500 text-right">{hint}</p>}
        </div>
    )
}

function Summary({ title, rows }: { title: string; rows: [string, string | false | null | undefined][] }) {
    return (
        <div className="mb-5">
            <h3 className="section-label mb-2.5">{title}</h3>
            <dl className="rounded-lg bg-slate-50 px-4 py-3 flex flex-col gap-2">
                {rows.filter(([, v]) => v).map(([label, value]) => (
                    <div key={label} className="flex gap-3 text-[13px]">
                        <dt className="w-32 shrink-0 text-slate-500">{label}</dt>
                        <dd className="font-semibold text-slate-900 min-w-0 wrap-anywhere">{value}</dd>
                    </div>
                ))}
            </dl>
        </div>
    )
}

/** Brings a section into view when it opens. */
function useRevealScroll(show: boolean) {
    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (show) requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }, [show])
    return ref
}
const REVEAL = 'scroll-mt-20 md:scroll-mt-4'

// ── Page ─────────────────────────────────────────────────────────────────────

export default function NewCasePage() {
    const router = useRouter()
    const { banks } = useBanks()
    const [step, setStep] = useState(0)
    const [form, setForm] = useState<FormState>(INITIAL_FORM)
    const [errors, setErrors] = useState<FieldErrors>({})
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [submitting, setSubmitting] = useState(false)
    /** The case is saved but its document didn't attach: the id to try again with. */
    const [unattached, setUnattached] = useState<string | null>(null)

    const [file, setFile] = useState<File | null>(null)
    /** Where a file already sits in Storage. Kept WITH its file, so a replaced file is never attached from the old path. */
    const [stored, setStored] = useState<{ file: File; path: string } | null>(null)
    const [reading, setReading] = useState(false)
    const [readError, setReadError] = useState<string | null>(null)
    const [readNotes, setReadNotes] = useState<string[] | null>(null)
    const [prefill, setPrefill] = useState<Prefill | null>(null)
    /** Goes up with every new file, so a slow answer about an earlier one is ignored. */
    const readRun = useRef(0)
    /** The form as it is now, for the read that finishes many seconds after it started. */
    const latest = useRef(form)
    useEffect(() => { latest.current = form }, [form])

    function set<K extends keyof FormState>(key: K, value: FormState[K]) {
        setForm(f => ({ ...f, [key]: value }))
        setErrors(e => ({ ...e, [key]: undefined }))
    }
    // Each answer clears the ones that depend on it.
    const changeBank = (id: string) => setForm(f => ({ ...f, ...NO_PACKAGE, bank_id: id, case_category: '', banker_name: '', property_type: '' }))
    const changeCategory = (v: string) => setForm(f => ({ ...f, ...NO_PACKAGE, case_category: v as CaseCategory, banker_name: '', property_type: '' }))
    const changeBanker = (v: string) => setForm(f => ({ ...f, ...NO_PACKAGE, banker_name: v, property_type: '' }))
    const changePropertyType = (v: string) => setForm(f => {
        const next = { ...f, ...NO_PACKAGE, property_type: v }
        return v ? applyPrefill(next, prefill) : next // the loan fields open now
    })
    const changeLockIn = (v: string) => setForm(f => ({ ...f, lock_in_period: v, package_type: '', fixed_years: '', year_rates: Array(parseInt(v) || 0).fill('') }))
    const changePackageType = (v: string) => setForm(f => ({ ...f, package_type: v as 'fixed' | 'floating', fixed_years: '', year_rates: Array(parseInt(f.lock_in_period) || 0).fill('') }))
    const changeFixedYears = (v: string) => setForm(f => ({ ...f, fixed_years: v, year_rates: Array(parseInt(f.lock_in_period) || 0).fill('') }))
    const changeYearRate = (i: number, v: string) => setForm(f => ({ ...f, year_rates: f.year_rates.map((r, n) => (n === i ? v : r)) }))

    function pickFile(next: File | null, read: boolean) {
        const run = ++readRun.current
        setFile(next)
        setReading(false)
        setReadError(null)
        setReadNotes(null)
        setPrefill(null)
        if (next && read) readLetter(next, run)
    }

    /** Advisory only: every filled field stays editable and nothing is saved until Submit. */
    async function readLetter(letter: File, run: number) {
        const current = () => run === readRun.current
        setReading(true)
        try {
            const path = await uploadFile(letter, 'precase')
            if (!current()) return
            setStored({ file: letter, path }) // Submit attaches this copy instead of uploading again

            const json = await getJson<{ data: ExtractedLo; mortgageFields: MortgageFieldPrefill }>('/api/property/cases/extract-lo', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path, mime: letter.type }),
                signal: AbortSignal.timeout(75000),
            })
            const list = json.data.bank ? await loadBanks().catch(() => []) : []
            if (!current()) return

            const { data, mortgageFields: m } = json
            const notes = [...data.notes]
            const match = data.bank ? matchBank(data.bank, list) : null
            const chosen = latest.current.bank_id
            if (data.bank && !match) notes.push(`Bank "${data.bank}" didn’t match any listed bank. Please select it yourself.`)
            else if (match && chosen && chosen !== match.id) notes.push(`The Letter of Offer shows "${data.bank}" but a different bank is selected. Please check it.`)
            if (data.subsidy) notes.push(`The Letter of Offer mentions a subsidy: "${data.subsidy}". Enter the amount below if it applies.`)

            const found: Prefill = {
                ...(data.total_loan_amount > 0 && { outstanding_loan_amount: String(data.total_loan_amount) }),
                ...(data.tenure_years > 0 && { balance_tenure_months: String(data.tenure_years) }),
                ...(data.lockin_years != null && data.lockin_years > 0 && { lock_in_period: String(data.lockin_years) }),
                ...(m.package_type && { package_type: m.package_type }),
                ...(m.fixed_years && { fixed_years: m.fixed_years }),
                ...(m.floating_rate_type && { floating_rate_type: m.floating_rate_type }),
                ...(m.year_rates.length > 0 && { year_rates: m.year_rates }),
                ...(data.lo_date && { letter_of_offer_date: data.lo_date }),
            }
            if (match && !chosen) changeBank(match.id)
            setForm(f => {
                const next = { ...f, property_address: f.property_address || data.property_address || '' }
                return f.property_type ? applyPrefill(next, found) : next
            })
            setPrefill(found)
            setReadNotes(notes)
        } catch (err) {
            if (!current()) return
            const timedOut = err instanceof DOMException && err.name === 'TimeoutError'
            setReadError(timedOut ? 'Reading that file took too long. You can fill in the details yourself.' : err instanceof Error ? err.message : 'Could not read that file.')
        } finally {
            if (current()) setReading(false)
        }
    }

    // ── Worked out from the answers ───────────────────────────────────────────
    const bankName = banks.find(b => b.id === form.bank_id)?.name ?? ''
    const lockIn = parseInt(form.lock_in_period) || 0
    const fixedYears = parseInt(form.fixed_years) || 0
    const loan = parseFloat(form.outstanding_loan_amount) || 0
    const tenureMonths = (parseInt(form.balance_tenure_months) || 0) * 12
    const commission = loan > 0 ? calculateCommission(loan) : null

    const fullyFixed = form.package_type === 'fixed' && fixedYears === lockIn && lockIn > 0
    const hasFloating = lockIn > 0 && !fullyFixed
    const avgFixedRate = fullyFixed && form.year_rates.length > 0
        ? form.year_rates.reduce((s, r) => s + (parseFloat(r) || 0), 0) / form.year_rates.length
        : 2.5
    const future = loan > 0 && lockIn > 0 && tenureMonths > lockIn * 12
        ? projectAtLockinMaturity({ outstandingLoanAmount: loan, annualInterestRate: hasFloating ? 2.5 : avgFixedRate, balanceTenureMonths: tenureMonths, lockinMaturityMonths: lockIn * 12 })
        : null

    const yearOptions = Array.from({ length: form.case_category === 'commercial' ? 3 : 5 }, (_, i) => String(i + 1))
    const bankers = form.case_category && bankName ? BANKER_DATA[bankName]?.[form.case_category] ?? [] : []
    const propertyTypes = form.case_category === 'commercial' ? COMMERCIAL_PROPERTY_TYPES : RESIDENTIAL_PROPERTY_TYPES

    // Each part of step 3 opens when the one before it is answered.
    const showCategory = !!form.bank_id
    const showBanker = showCategory && !!form.case_category
    const showPropertyType = showBanker && !!form.banker_name
    const showLoan = showPropertyType && !!form.property_type
    const showPackage = showLoan && !!form.outstanding_loan_amount && !!form.balance_tenure_months && lockIn > 0
    const showYearRates = showPackage && (form.package_type === 'floating' || (form.package_type === 'fixed' && fixedYears > 0))
    const step3Done = showYearRates && form.year_rates.length === lockIn && form.year_rates.every(r => r.trim() !== '')

    const step3Hint = !showCategory ? 'Select the bank to continue.'
        : !showBanker ? 'Choose Residential or Commercial to continue.'
        : !showPropertyType ? (bankers.length ? 'Select the banker to continue.' : '')
        : !showLoan ? 'Select the property type to continue.'
        : !showPackage ? 'Fill in the loan amount, tenure and lock-in period to continue.'
        : !showYearRates ? (form.package_type === 'fixed' ? 'Choose how many years are fixed to continue.' : 'Choose the package type to continue.')
        : 'Fill in the rate for every year to continue.'

    const topRef = useRef<HTMLDivElement>(null)
    const categoryRef = useRevealScroll(showCategory)
    const bankerRef = useRevealScroll(showBanker)
    const propertyTypeRef = useRevealScroll(showPropertyType)
    const loanRef = useRevealScroll(showLoan)
    // Filled from the Letter of Offer, everything opens at once: stay on the loan amount so it gets checked first.
    const packageRef = useRevealScroll(showPackage && !prefill?.lock_in_period)

    function goTo(next: number) {
        setErrors({})
        setSubmitError(null)
        setStep(next)
        requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }

    function handleNext() {
        const found: FieldErrors = {}
        if (step === 0 && !form.case_type) found.case_type = 'Please select a case type'
        if (step === 1) {
            if (!form.client_name.trim()) found.client_name = 'Client name is required'
            if (!form.client_mobile.trim()) found.client_mobile = 'Mobile number is required'
            if (!form.client_email.trim()) found.client_email = 'Email is required'
        }
        if (Object.keys(found).length) setErrors(found)
        else goTo(step + 1)
    }

    // ── Submit ────────────────────────────────────────────────────────────────

    /** Returns false instead of throwing: by now the case exists, so this must never look like "not submitted". */
    async function attachDocument(caseId: string, doc: File): Promise<boolean> {
        try {
            const path = stored?.file === doc ? stored.path : await uploadFile(doc, caseId)
            setStored({ file: doc, path })
            await getJson(`/api/property/cases/${caseId}/documents`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_url: path, file_name: doc.name, file_type: doc.type }),
            })
            return true
        } catch {
            return false
        }
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault()
        if (step !== 3) return handleNext() // Enter on an earlier step
        if (submitting) return
        if (!form.followup_preference) return setSubmitError('Please choose who will follow up before submitting.')
        if (!file) return setSubmitError('Please attach a Letter of Offer or supporting document before submitting.')
        setSubmitting(true)
        setSubmitError(null)

        let caseId: string
        try {
            const res = await fetch('/api/property/cases', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    case_type: form.case_type,
                    client_name: form.client_name.trim(),
                    client_mobile: form.client_mobile.trim(),
                    client_email: form.client_email.trim(),
                    ...(form.property_address.trim() && { property_address: form.property_address.trim() }),
                    ...(form.bank_id && { bank_id: form.bank_id }),
                    ...(form.case_category && { case_category: form.case_category }),
                    ...(form.banker_name && { banker_name: form.banker_name }),
                    ...(form.property_type && { property_type: form.property_type }),
                    ...(form.outstanding_loan_amount && { outstanding_loan_amount: parseFloat(form.outstanding_loan_amount) }),
                    ...(form.balance_tenure_months && { balance_tenure_months: parseInt(form.balance_tenure_months, 10) * 12 }),
                    ...(form.subsidy_amount && { subsidy_amount: parseFloat(form.subsidy_amount) }),
                    ...(form.lock_in_period && { lock_in_period: parseInt(form.lock_in_period, 10) }),
                    ...(form.free_conversion && { free_conversion: parseInt(form.free_conversion, 10) }),
                    ...(form.package_type && { package_type: form.package_type }),
                    ...(form.fixed_years && { fixed_years: parseInt(form.fixed_years, 10) }),
                    ...(form.floating_rate_type && { floating_rate_type: form.floating_rate_type }),
                    ...(form.year_rates.length > 0 && { year_rates: form.year_rates }),
                    ...(form.letter_of_offer_date && { letter_of_offer_date: form.letter_of_offer_date }),
                    followup_preference: form.followup_preference,
                    ...(form.notes.trim() && { notes: form.notes.trim() }),
                }),
            })
            const json = await res.json().catch(() => null)
            if (!res.ok || !json?.data?.id) {
                setSubmitError(json?.error ?? 'Couldn’t submit this case. Please try again.')
                setSubmitting(false)
                return
            }
            caseId = json.data.id
        } catch {
            setSubmitError('We couldn’t confirm that this case was submitted. Check your Cases list before trying again.')
            setSubmitting(false)
            return
        }

        refreshCases()
        if (await attachDocument(caseId, file)) return router.push(`/property/cases/${caseId}?submitted=true`) // button stays busy until the case opens
        setUnattached(caseId)
        setSubmitting(false)
    }

    async function retryAttach() {
        if (!unattached || !file) return
        setSubmitting(true)
        if (await attachDocument(unattached, file)) return router.push(`/property/cases/${unattached}?submitted=true`)
        setSubmitting(false)
        setSubmitError('Still couldn’t attach it. Try again in a moment, or send it to the TLC team.')
    }

    if (unattached) {
        return (
            <div className="max-w-2xl mx-auto">
                <div className="card p-8 flex flex-col items-center text-center gap-3" role="alert">
                    <span className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center"><FileWarning size={26} className="text-amber-600" /></span>
                    <h1 className="text-lg font-bold text-slate-900">Case submitted, but the document didn’t attach</h1>
                    <p className="text-sm text-slate-600 max-w-md">{form.client_name.trim()}’s case is saved. <span className="wrap-anywhere">{file?.name}</span> still needs to be attached.</p>
                    {submitError && <p className="text-sm text-red-600">{submitError}</p>}
                    <div className="flex flex-wrap justify-center gap-3 mt-2">
                        <button type="button" onClick={retryAttach} disabled={submitting} className="btn-emerald disabled:opacity-60">
                            {submitting ? <><Loader2 size={15} className="animate-spin" /> Attaching…</> : 'Try again'}
                        </button>
                        <button type="button" onClick={() => router.push(`/property/cases/${unattached}?submitted=true&document=missing`)} disabled={submitting} className="btn-outline">Open the case</button>
                    </div>
                </div>
            </div>
        )
    }

    return (
        <div ref={topRef} className={`max-w-2xl mx-auto flex flex-col gap-5 ${REVEAL}`}>
            <div>
                <BackLink href="/property/cases">Back to Cases</BackLink>
                <h1 className="ios-page-title flex items-center gap-2 mt-1"><Briefcase size={22} className="text-[#34d399]" /> Submit a New Case</h1>
                <p className="page-subtitle">Fill in the details below to track your mortgage opportunity.</p>
            </div>

            <StepBar current={step} />

            <form onSubmit={handleSubmit} noValidate>
                {step === 0 && (
                    <StepCard step={1} icon={Briefcase} title="What type of case is this?">
                        <CaseTypeSelector value={form.case_type} onChange={v => { set('case_type', v); setTimeout(() => setStep(1), 280) }} />
                        {errors.case_type && <FieldError>{errors.case_type}</FieldError>}
                        <StepNav onNext={handleNext} />
                    </StepCard>
                )}

                {step === 1 && (
                    <StepCard step={2} icon={User} title="Client Information" subtitle="Who is the mortgage for?">
                        <div className="flex flex-col gap-4">
                            <Field label="Full Name" required error={errors.client_name}>
                                <TextInput value={form.client_name} onChange={v => set('client_name', v)} placeholder="Jane Tan" hasError={!!errors.client_name} />
                            </Field>
                            <Field label="Mobile Number" required error={errors.client_mobile}>
                                <TextInput type="tel" value={form.client_mobile} onChange={v => set('client_mobile', v)} placeholder="+65 9123 4567" hasError={!!errors.client_mobile} />
                            </Field>
                            <Field label="Email" required error={errors.client_email}>
                                <TextInput type="email" value={form.client_email} onChange={v => set('client_email', v)} placeholder="jane@email.com" hasError={!!errors.client_email} />
                            </Field>
                        </div>
                        <StepNav onBack={() => goTo(0)} onNext={handleNext} />
                    </StepCard>
                )}

                {step === 2 && (
                    <StepCard step={3} icon={Building2} title="Mortgage Details" subtitle="Each section opens as you complete the previous one.">
                        <div className="mb-6">
                            <p className="text-sm font-semibold text-slate-700 flex items-center gap-1.5"><Sparkles size={14} className="text-amber-600" /> Upload your Letter of Offer</p>
                            <p className="text-xs text-slate-500 mt-1 mb-3">We’ll try to fill in the details below from it. You can also skip this and enter everything yourself.</p>
                            <DocumentUploader selectedFile={file} onFileSelect={f => pickFile(f, true)} />
                            <div aria-live="polite">
                                {reading && <p className="flex items-center gap-2 mt-3 text-[13px] text-slate-600"><Loader2 size={14} className="animate-spin" /> Reading your Letter of Offer…</p>}
                                {readError && <div className="mt-3"><InlineAlert type="error" message={readError} onDismiss={() => setReadError(null)} /></div>}
                                {readNotes && (
                                    <div className="mt-3">
                                        <InlineAlert type="info" message="Read from your Letter of Offer. Please check every field below." />
                                        {readNotes.length > 0 && <ul className="-mt-2 list-disc pl-5 text-xs text-amber-800 flex flex-col gap-1">{readNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
                                    </div>
                                )}
                            </div>
                        </div>

                        <Field label="Bank" required><BankDropdown value={form.bank_id} onChange={changeBank} /></Field>

                        {showCategory && (
                            <div ref={categoryRef} className={REVEAL}>
                                <Divider>Category</Divider>
                                <Pills options={[{ value: 'residential', label: 'Residential' }, { value: 'commercial', label: 'Commercial' }]} value={form.case_category} onChange={changeCategory} />
                            </div>
                        )}

                        {showBanker && (
                            <div ref={bankerRef} className={REVEAL}>
                                <Divider>Banker</Divider>
                                {bankers.length === 0 ? (
                                    <InlineAlert type="warning" message={`No ${form.case_category} banker is listed for ${bankName || 'this bank'} yet. Please contact TLC to submit this case.`} />
                                ) : (
                                    <Select value={form.banker_name} onChange={changeBanker} label="Banker">
                                        <option value="">Select banker</option>
                                        {bankers.map(n => <option key={n} value={n}>{n}</option>)}
                                    </Select>
                                )}
                            </div>
                        )}

                        {showPropertyType && (
                            <div ref={propertyTypeRef} className={REVEAL}>
                                <Divider>Property</Divider>
                                <div className="flex flex-col gap-4">
                                    <Field label="Property Type" required>
                                        <Select value={form.property_type} onChange={changePropertyType}>
                                            <option value="">Select property type</option>
                                            {propertyTypes.map(t => <option key={t} value={t}>{t}</option>)}
                                        </Select>
                                    </Field>
                                    <Field label="Property Address (optional)">
                                        <TextInput value={form.property_address} onChange={v => set('property_address', v)} placeholder="123 Example Ave #01-01 Singapore 123456" />
                                    </Field>
                                </div>
                            </div>
                        )}

                        {showLoan && (
                            <div ref={loanRef} className={REVEAL}>
                                <Divider>Loan Details</Divider>
                                <div className="grid sm:grid-cols-2 gap-4">
                                    <Field label="Loan Amount (S$)" required><NumberInput value={form.outstanding_loan_amount} onChange={v => set('outstanding_loan_amount', v)} group placeholder="500,000" /></Field>
                                    <Field label="Tenure (years)" required><NumberInput value={form.balance_tenure_months} onChange={v => set('balance_tenure_months', v)} decimals={0} placeholder="20" /></Field>
                                    <Field label="Lock-in Period" required>
                                        <Select value={form.lock_in_period} onChange={changeLockIn}>
                                            <option value="">Select years</option>
                                            {yearOptions.map(y => <option key={y} value={y}>{yearsText(y)}</option>)}
                                        </Select>
                                    </Field>
                                    <Field label="Free Conversion">
                                        <Select value={form.free_conversion} onChange={v => set('free_conversion', v)}>
                                            <option value="">Select years</option>
                                            {yearOptions.map(y => <option key={y} value={y}>{yearsText(y)}</option>)}
                                        </Select>
                                    </Field>
                                    <Field label="Subsidy Provided (S$)"><NumberInput value={form.subsidy_amount} onChange={v => set('subsidy_amount', v)} group placeholder="e.g. 2,000" /></Field>
                                </div>
                                {commission && <div className="mt-5"><CommissionPanel title="Estimated Commission" agent={commission.agent} gross={commission.gross}>Estimate based on loan amount</CommissionPanel></div>}
                            </div>
                        )}

                        {showPackage && (
                            <div ref={packageRef} className={REVEAL}>
                                <Divider>Package Details</Divider>
                                <div className="flex flex-col gap-4">
                                    <Field label="Package Type" required group>
                                        <Pills options={[{ value: 'fixed', label: 'Fixed' }, { value: 'floating', label: 'Floating' }]} value={form.package_type} onChange={changePackageType} />
                                    </Field>
                                    {form.package_type === 'fixed' && (
                                        <Field label="Fixed for how many years?" required group>
                                            <Pills options={yearOptions.slice(0, lockIn).map(y => ({ value: y, label: y }))} value={form.fixed_years} onChange={changeFixedYears} />
                                        </Field>
                                    )}
                                    {showYearRates && (
                                        <Field label="Interest Rates by Year" required group>
                                            <div className="flex flex-col gap-2.5">
                                                {Array.from({ length: lockIn }, (_, i) => (
                                                    <div key={i} className="flex items-center gap-2.5">
                                                        <span className="w-10 shrink-0 text-[13px] font-semibold text-slate-600">Yr {i + 1}</span>
                                                        <span className="flex-1 min-w-0"><NumberInput value={form.year_rates[i] ?? ''} onChange={v => changeYearRate(i, v)} decimals={4} suffix="%" placeholder="0.00" label={`Year ${i + 1} rate`} /></span>
                                                        <span className="w-32 shrink-0">
                                                            {i < fixedYears ? <span className="text-[13px] font-bold text-[#052d4a] pl-3.5">Fixed</span> : (
                                                                <Select value={form.floating_rate_type} onChange={v => set('floating_rate_type', v as FloatingRateType)} label={`Year ${i + 1} benchmark`}>
                                                                    {FLOATING_RATE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                                                                </Select>
                                                            )}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </Field>
                                    )}
                                </div>
                            </div>
                        )}

                        {step3Done && (
                            <>
                                <Divider>Letter of Offer</Divider>
                                <Field label="Date of Letter of Offer"><TextInput type="date" value={form.letter_of_offer_date} onChange={v => set('letter_of_offer_date', v)} /></Field>
                            </>
                        )}

                        <StepNav onBack={() => goTo(1)} onNext={step3Done ? handleNext : undefined} hint={step3Hint} />
                    </StepCard>
                )}

                {step === 3 && (
                    <StepCard step={4} icon={FileText} title="Review & Submit" subtitle="Confirm your details, choose your follow-up preference, then submit.">
                        <Summary title="Client Details" rows={[['Name', form.client_name], ['Mobile', form.client_mobile], ['Email', form.client_email]]} />
                        <Summary title="Bank & Banker Details" rows={[
                            ['Case Type', form.case_type && CASE_TYPE_LABELS[form.case_type]],
                            ['Bank', bankName],
                            ['Category', form.case_category && (form.case_category === 'residential' ? 'Residential' : 'Commercial')],
                            ['Banker', form.banker_name],
                            ['Property Type', form.property_type],
                            ['Property Address', form.property_address.trim()],
                        ]} />
                        <Summary title="Package Details" rows={[
                            ['Loan Amount', loan > 0 && money(loan)],
                            ['Tenure', form.balance_tenure_months && yearsText(form.balance_tenure_months)],
                            ['Subsidy', form.subsidy_amount && money(parseFloat(form.subsidy_amount) || 0)],
                            ['Lock-in Period', form.lock_in_period && yearsText(form.lock_in_period)],
                            ['Free Conversion', form.free_conversion && yearsText(form.free_conversion)],
                            ['Package Type', form.package_type && (form.package_type === 'fixed' ? `Fixed (${form.fixed_years} yr fixed)` : 'Floating')],
                            ...form.year_rates.map((r, i): [string, string] => [`Year ${i + 1}`, i < fixedYears ? `${r}% Fixed` : `${r}% + ${form.floating_rate_type}`]),
                            ['Letter of Offer', form.letter_of_offer_date && formatDate(form.letter_of_offer_date)],
                        ]} />

                        {commission && (
                            <div className="mb-5">
                                <CommissionPanel title="Indicative Commission Payable" agent={commission.agent} gross={commission.gross} tlc={commission.tlc} grossLabel="Gross (0.15% × loan)">
                                    If the bank will be paying a different % of revenue, highlight to us in the notes below.
                                </CommissionPanel>
                            </div>
                        )}

                        {future && (
                            <div className="mb-6 rounded-xl border border-sky-200 bg-sky-50 p-5">
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-700 mb-3">Future Potential Commission (Refinancing)</h3>
                                <p className="text-xs text-sky-800 mb-3.5 leading-relaxed">
                                    {hasFloating
                                        ? <>As this package includes a floating rate, we use <strong>2.5% p.a.</strong> as a rough example to derive the estimated outstanding loan after lock-in.</>
                                        : <>Based on your {form.lock_in_period}-year fixed package at an average of {avgFixedRate.toFixed(2)}% p.a.</>}
                                </p>
                                <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
                                    <div>
                                        <p className="text-xs text-sky-700 mb-1">Est. Remaining Balance</p>
                                        <p className="text-[22px] font-extrabold tracking-tight leading-none text-sky-950">{money(future.projectedRemainingBalance)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-sky-700 mb-1">Gross Commission (0.15%)</p>
                                        <p className="text-lg font-bold leading-none text-sky-950">{money(future.projectedGrossCommission)}</p>
                                    </div>
                                    {form.followup_preference && (
                                        <div>
                                            <p className="text-xs text-sky-700 mb-1">Your Share ({form.followup_preference === 'self' ? '90%' : '30%'})</p>
                                            <p className="text-lg font-extrabold leading-none text-emerald-700">{money(Math.round(future.projectedGrossCommission * (form.followup_preference === 'self' ? 90 : 30)) / 100)}</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="mb-6" role="group" aria-label="Follow-up Preference">
                            <p className="text-sm font-bold text-slate-900">Follow-up Preference<span className="text-red-500 ml-0.5" aria-hidden>*</span></p>
                            <p className="text-xs text-slate-500 mt-1 mb-3">How would you like to handle client follow-up at the end of the lock-in period?</p>
                            <div className="flex flex-col gap-2.5">
                                {FOLLOW_UP_OPTIONS.map(o => {
                                    const on = form.followup_preference === o.value
                                    return (
                                        <button key={o.value} type="button" aria-pressed={on} onClick={() => { set('followup_preference', o.value); setSubmitError(null) }}
                                            className={`w-full text-left p-4 rounded-xl border-2 flex items-start gap-3 transition-colors ${on ? 'border-[#059669] bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                                            <span className={`mt-0.5 w-4.5 h-4.5 rounded-full border-2 shrink-0 flex items-center justify-center ${on ? 'border-[#059669] bg-[#059669]' : 'border-slate-300'}`}>{on && <span className="w-1.5 h-1.5 rounded-full bg-white" />}</span>
                                            <span className="flex-1 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3">
                                                <span className="flex-1">
                                                    <span className="block text-sm font-bold text-slate-900">{o.title}</span>
                                                    <span className="block text-xs text-slate-500 mt-0.5">{o.subtitle}</span>
                                                </span>
                                                <span className={`self-start shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full ${o.value === 'self' ? 'text-emerald-700 bg-emerald-100' : 'text-sky-700 bg-sky-100'}`}>{o.split}</span>
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>
                        </div>

                        <div className="mb-6">
                            <p className="text-sm font-bold text-slate-900">Document<span className="text-red-500 ml-0.5" aria-hidden>*</span></p>
                            <p className="text-xs text-slate-500 mt-1 mb-3">Attach a Letter of Offer or supporting document.</p>
                            <DocumentUploader selectedFile={file} onFileSelect={f => { pickFile(f, false); setSubmitError(null) }} />
                        </div>

                        <p className="text-sm font-bold text-slate-900 mb-2">Notes <span className="font-normal text-xs text-slate-500">(optional)</span></p>
                        <NotesInput value={form.notes} onChange={v => set('notes', v)} placeholder="Any additional notes for the TLC team…" />

                        {submitError && <div role="alert" className="mt-5 -mb-4"><InlineAlert type="error" message={submitError} onDismiss={() => setSubmitError(null)} /></div>}
                        <div className="flex items-center justify-between gap-3 mt-6">
                            <button type="button" onClick={() => goTo(2)} disabled={submitting} className="btn-ghost"><ChevronLeft size={15} /> Back</button>
                            <button type="submit" disabled={submitting} className="btn-emerald btn-lg disabled:opacity-60">
                                {submitting ? <><Loader2 size={16} className="animate-spin" /> Submitting…</> : <><Check size={16} /> Submit Case</>}
                            </button>
                        </div>
                        <p className="text-xs text-slate-500 text-center mt-4">Our team will review your case within 1–2 business days.</p>
                    </StepCard>
                )}
            </form>
        </div>
    )
}
