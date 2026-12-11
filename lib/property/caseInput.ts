import { z } from 'zod'

/**
 * Input checks for Basic & Starter case writes (audit 7.1). The routes compute
 * commission on the server from these figures, so a negative, text or NaN loan
 * used to become a negative/odd commission, and a malformed date crashed the
 * request. These schemas check types and ranges only: they accept everything
 * the New Case form sends, and the routes keep their existing behaviour.
 */

/** Number fields arrive as numbers (New Case form) or numeric strings (edit form). '' / null = cleared. */
function numberField(max: number, opts: { int?: boolean } = {}) {
    return z.preprocess(
        v => {
            if (v === '' || v === null) return null
            if (typeof v === 'string') {
                const t = v.trim().replace(/,/g, '')
                return /^\d+(\.\d+)?$/.test(t) ? Number(t) : v
            }
            return v
        },
        (opts.int ? z.number().int() : z.number()).finite().min(0).max(max).nullable(),
    )
}

const text = (max: number) => z.string().max(max)
const optionalText = (max: number) => z.union([z.string().max(max), z.null()])

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-31')
    .refine(s => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'That date doesn’t exist')

export const PROPERTY_CASE_TYPES = ['new_purchase', 'refinance', 'decoupling', 'equity'] as const

const money = numberField(999_999_999)
const shared = {
    client_email: optionalText(200),
    property_address: optionalText(500),
    bank_id: z.union([z.string().uuid(), z.literal(''), z.null()]),
    interest_rate: numberField(20),
    balance_tenure_months: numberField(600, { int: true }),
    outstanding_loan_amount: money,
    subsidy_amount: money,
    notes: optionalText(5000),
}

/** POST /api/property/cases */
export const createPropertyCaseSchema = z.object({
    case_type: z.enum(PROPERTY_CASE_TYPES, { message: 'Case type is required' }),
    client_name: text(200).refine(s => s.trim().length > 0, 'Client name is required'),
    client_mobile: text(50).refine(s => s.trim().length > 0, 'Client mobile is required'),
    ...shared,
    lock_in_period: numberField(10, { int: true }),
    free_conversion: numberField(50, { int: true }),
    fixed_years: numberField(10, { int: true }),
    case_category: z.union([z.enum(['residential', 'commercial']), z.literal('')]),
    banker_name: optionalText(100),
    property_type: optionalText(100),
    package_type: z.union([z.enum(['fixed', 'floating']), z.literal('')]),
    floating_rate_type: optionalText(50),
    year_rates: z.array(z.string().max(20)).max(50),
    letter_of_offer_date: z.union([DATE, z.literal('')]),
    followup_preference: z.union([z.enum(['self', 'tlc']), z.literal('')]),
}).partial({
    client_email: true, property_address: true, bank_id: true, interest_rate: true, balance_tenure_months: true,
    outstanding_loan_amount: true, subsidy_amount: true, notes: true, lock_in_period: true, free_conversion: true,
    fixed_years: true, case_category: true, banker_name: true, property_type: true, package_type: true,
    floating_rate_type: true, year_rates: true, letter_of_offer_date: true, followup_preference: true,
})

/** PATCH /api/property/cases/[id]: every field optional; undefined = not changed. */
export const updatePropertyCaseSchema = z.object({
    case_type: z.enum(PROPERTY_CASE_TYPES),
    client_name: text(200).refine(s => s.trim().length > 0, 'Client name can’t be empty'),
    client_mobile: text(50).refine(s => s.trim().length > 0, 'Client mobile can’t be empty'),
    ...shared,
}).partial()

/** First problem as one readable line, for the 400 response. */
export function firstIssue(err: z.ZodError): string {
    const i = err.issues[0]
    if (!i) return 'Invalid request'
    const field = i.path.join('.')
    return field ? `${field.replace(/_/g, ' ')}: ${i.message}` : i.message
}

/**
 * Audit 7.2: a document must be a file in the case owner's own storage folder
 * (`<owner>/<case>/…` or `<owner>/precase/…`), never a path that points at
 * another agent's file. The route signs it with the service role, so this check
 * is what keeps one agent from attaching (and reading) another agent's file.
 */
export function isOwnDocumentPath(path: unknown, ownerId: string): path is string {
    if (typeof path !== 'string' || path.length > 500) return false
    if (path.includes('..') || path.includes('\\') || path.startsWith('/')) return false
    return path.startsWith(`${ownerId}/`) && path.length > ownerId.length + 1
}
