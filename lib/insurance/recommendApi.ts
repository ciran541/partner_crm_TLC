// Contract for POST /api/insurance/rates/recommend (Step 4 package lists).
//
// The server ranks; the browser only renders and applies the rate-type /
// feature pills. Pills are applied AFTER ranking on the client, which gives the
// exact same list as ranking with them: both rankers only use the pills to drop
// candidates, and their sort compares two packages on their own figures, so
// removing rows never reorders the rest (pinned in recommendApi.test.ts).
// Keeping the pills client-side keeps them instant: no request per tap.

import type { SoraRates } from '@/lib/insurance/sora'
import type { MatchedPromotion } from '@/lib/insurance/promotions'
import type { CaseType } from '@/lib/types/insurance'

type WorkflowPropertyType = 'hdb' | 'private_condo' | 'landed' | 'ec'

export interface RefiRecommendRequest {
    kind: 'refi'
    loan: number
    tenureYears: number
    propertyType?: Exclude<WorkflowPropertyType, 'ec'>
    includeBuc?: boolean
    currentRatePct?: number
    clawbackAmount?: number
    priorityBanks?: string[]
    currentBank?: string
    caseType?: CaseType
}

export interface PurchaseRecommendRequest {
    kind: 'purchase'
    loan: number
    tenureYears: number
    propertyType?: WorkflowPropertyType
    bucOnly?: boolean
    priorityBanks?: string[]
}

export type RecommendRequest = RefiRecommendRequest | PurchaseRecommendRequest

export interface RecommendResponse<T> {
    /** Ranked best-first, NOT yet filtered by the rate-type / feature pills. */
    items: T[]
    sora: SoraRates | null
    /** Promotions that apply to this case, keyed by bank (tier resolved for this loan). */
    promos: Record<string, MatchedPromotion[]>
}

const PROPERTY_TYPES: readonly WorkflowPropertyType[] = ['hdb', 'private_condo', 'landed', 'ec']
const CASE_TYPES: readonly CaseType[] = ['Refinancing', 'Purchase', 'Decouple', 'Equity Loan', 'Divorce']

function num(v: unknown, min: number, max: number): number | undefined | null {
    if (v == null) return undefined
    return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null
}

function str(v: unknown, max = 100): string | undefined | null {
    if (v == null || v === '') return undefined
    return typeof v === 'string' && v.length <= max ? v : null
}

/** Validate an untrusted request body. Returns the request, or an error message. */
export function parseRecommendRequest(body: unknown): RecommendRequest | string {
    if (!body || typeof body !== 'object') return 'Invalid request'
    const b = body as Record<string, unknown>
    if (b.kind !== 'refi' && b.kind !== 'purchase') return 'Invalid kind'

    const loan = num(b.loan, 0, 1e10)
    // Wide bound on purpose: the workflows only render Step 4 for a valid case, and
    // the old in-browser ranker accepted whatever number they computed.
    const tenureYears = num(b.tenureYears, -100, 100)
    if (loan == null || tenureYears == null) return 'loan and tenureYears are required'

    const propertyType = b.propertyType == null || b.propertyType === '' ? undefined
        : PROPERTY_TYPES.includes(b.propertyType as WorkflowPropertyType) ? b.propertyType as WorkflowPropertyType : null
    if (propertyType === null) return 'Invalid propertyType'

    let priorityBanks: string[] | undefined
    if (b.priorityBanks != null) {
        if (!Array.isArray(b.priorityBanks) || b.priorityBanks.length > 30 ||
            !b.priorityBanks.every(x => typeof x === 'string' && x.length <= 100)) return 'Invalid priorityBanks'
        priorityBanks = b.priorityBanks as string[]
    }

    if (b.kind === 'purchase') {
        return { kind: 'purchase', loan, tenureYears, propertyType, bucOnly: b.bucOnly === true, priorityBanks }
    }

    if (propertyType === 'ec') return 'Invalid propertyType'
    const currentRatePct = num(b.currentRatePct, -100, 100)
    const clawbackAmount = num(b.clawbackAmount, -1e10, 1e10)
    const currentBank = str(b.currentBank)
    const caseType = b.caseType == null ? undefined
        : CASE_TYPES.includes(b.caseType as CaseType) ? b.caseType as CaseType : null
    if (currentRatePct === null || clawbackAmount === null || currentBank === null || caseType === null) return 'Invalid request'

    return {
        kind: 'refi', loan, tenureYears, propertyType,
        includeBuc: b.includeBuc === true,
        currentRatePct, clawbackAmount, priorityBanks, currentBank, caseType,
    }
}
