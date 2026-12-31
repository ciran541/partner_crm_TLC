'use client'

import { useLayoutEffect, useRef, type ElementType, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertCircle, ArrowLeft, ChevronDown, DollarSign } from 'lucide-react'
import { money } from '@/lib/property/caseDisplay'
import { caretAfter, cleanNumber, groupNumber } from '@/lib/property/numberInput'

/** Form parts shared by New Case, Edit Case and Profile (Basic & Starter). */

const BASE = 'w-full min-h-11 px-3.5 py-2.5 text-sm rounded-lg border text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:ring-2 disabled:text-slate-400'
export const inputClass = (hasError = false) => `${BASE} ${hasError
    ? 'border-red-400 bg-red-50 focus:border-red-500 focus:ring-red-200'
    : 'border-slate-300 bg-white focus:border-[#059669] focus:ring-[#059669]/15'}`

/** Label + control + error. `group` is for buttons and pills, which can't sit inside a <label>. */
export function Field({ label, required = false, hint, error, group = false, children }: {
    label: string; required?: boolean; hint?: string; error?: string; group?: boolean; children: ReactNode
}) {
    const body = (
        <>
            <span className="form-label">{label}{required && <span className="text-red-500 ml-0.5" aria-hidden>*</span>}</span>
            {children}
            {hint && !error && <span className="block mt-1 text-xs text-slate-500">{hint}</span>}
            {error && <FieldError>{error}</FieldError>}
        </>
    )
    return group ? <div role="group" aria-label={label}>{body}</div> : <label className="block">{body}</label>
}

export function FieldError({ children }: { children: ReactNode }) {
    return <span role="alert" className="mt-1.5 text-xs text-red-600 flex items-center gap-1"><AlertCircle size={11} className="shrink-0" />{children}</span>
}

export function TextInput({ value, onChange, hasError, ...rest }: {
    value: string; onChange: (v: string) => void; hasError?: boolean
    placeholder?: string; type?: 'text' | 'email' | 'tel' | 'date'; maxLength?: number; autoComplete?: string
}) {
    return <input {...rest} type={rest.type ?? 'text'} value={value} onChange={e => onChange(e.target.value)} aria-invalid={hasError || undefined} className={inputClass(hasError)} />
}

/** `value` is the plain number as text; `group` shows thousands commas without storing them. */
export function NumberInput({ value, onChange, decimals = 2, group = false, suffix, placeholder, hasError, label }: {
    value: string; onChange: (v: string) => void; decimals?: number; group?: boolean; suffix?: string; placeholder?: string; hasError?: boolean
    /** Only when there is no <Field> around it. */
    label?: string
}) {
    const ref = useRef<HTMLInputElement>(null)
    const caret = useRef<number | null>(null)
    useLayoutEffect(() => {
        const el = ref.current
        if (!el || caret.current == null) return
        const at = caretAfter(el.value, caret.current)
        el.setSelectionRange(at, at)
        caret.current = null
    })
    return (
        <span className="relative block">
            <input ref={ref} type="text" inputMode={decimals ? 'decimal' : 'numeric'} autoComplete="off" aria-label={label} aria-invalid={hasError || undefined}
                value={group ? groupNumber(value) : value} placeholder={placeholder}
                onChange={e => {
                    const typed = e.target.value
                    caret.current = typed.slice(0, e.target.selectionStart ?? typed.length).replace(/,/g, '').length
                    onChange(cleanNumber(typed, decimals))
                }}
                className={`${inputClass(hasError)} ${suffix ? 'pr-9' : ''}`} />
            {suffix && <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400 pointer-events-none">{suffix}</span>}
        </span>
    )
}

export function Select({ value, onChange, disabled, hasError, label, children }: {
    value: string; onChange: (v: string) => void; disabled?: boolean; hasError?: boolean; label?: string; children: ReactNode
}) {
    return (
        <span className="relative block">
            <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled} aria-label={label} className={`${inputClass(hasError)} appearance-none pr-9 cursor-pointer`}>
                {children}
            </select>
            <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        </span>
    )
}

export function Pills({ options, value, onChange }: { options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
    return (
        <div className="flex flex-wrap gap-2">
            {options.map(o => {
                const on = value === o.value
                return (
                    <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)}
                        className={`min-h-11 min-w-11 px-4 text-sm font-semibold rounded-lg border transition-colors ${on ? 'bg-[#059669] border-[#059669] text-white' : 'bg-white border-slate-300 text-slate-600 hover:border-[#059669]'}`}>
                        {o.label}
                    </button>
                )
            })}
        </div>
    )
}

/** Notes box with its counter. */
export function NotesInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
    return (
        <>
            <textarea value={value} onChange={e => onChange(e.target.value)} maxLength={500} rows={3} placeholder={placeholder} aria-label="Notes" className={`${inputClass()} resize-none`} />
            <p className="text-right text-xs text-slate-500 mt-1">{value.length}/500</p>
        </>
    )
}

/** Back link above the title, readable on the navy page. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
    return <Link href={href} className="inline-flex items-center gap-1.5 min-h-10 text-sm font-medium on-navy-muted hover:underline"><ArrowLeft size={15} /> {children}</Link>
}

export function SectionCard({ title, icon: Icon, children }: { title: string; icon?: ElementType; children: ReactNode }) {
    return (
        <section className="card p-5 sm:p-6">
            <h2 className="section-label flex items-center gap-2 mb-4">{Icon && <Icon size={14} className="text-[#059669]" />}{title}</h2>
            {children}
        </section>
    )
}

/** The green commission panel: agent's share first, then the rest. */
export function CommissionPanel({ title, agent, gross, tlc, grossLabel = 'Gross', children }: {
    title: string; agent: number; gross: number; tlc?: number; grossLabel?: string; children?: ReactNode
}) {
    return (
        <div className="rounded-xl p-5 text-white" style={{ background: 'linear-gradient(135deg, #047857 0%, #065f46 100%)' }}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-200 flex items-center gap-1.5 mb-3"><DollarSign size={13} /> {title}</p>
            <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
                <div>
                    <p className="text-xs text-emerald-200 mb-1">Your Share (90%)</p>
                    <p className="text-[28px] font-extrabold tracking-tight leading-none">{money(agent)}</p>
                </div>
                <div>
                    <p className="text-xs text-emerald-200 mb-1">{grossLabel}</p>
                    <p className="text-lg font-bold leading-none text-white/90">{money(gross)}</p>
                </div>
                {tlc != null && (
                    <div>
                        <p className="text-xs text-emerald-200 mb-1">TLC Share (10%)</p>
                        <p className="text-lg font-bold leading-none text-white/75">{money(tlc)}</p>
                    </div>
                )}
            </div>
            {children && <div className="mt-4 pt-3 border-t border-white/15 text-xs text-emerald-100">{children}</div>}
        </div>
    )
}
