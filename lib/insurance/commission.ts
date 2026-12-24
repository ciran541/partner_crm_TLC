import { calculateCommission, COMMISSION_RATE, AGENT_SHARE, type CommissionResult } from '@/lib/property/commission'
import { isDraftCase } from '@/lib/insurance/caseFilters'
import type { Case } from '@/lib/types'

/**
 * Insurance commission model — reuses the property calculation (loan × rate,
 * agent share / TLC the rest). Amounts are derived on the fly from the case's
 * TERMS (rate + share):
 *   - a Closed Won case has its own frozen terms (cases.commission_rate /
 *     agent_share, stamped at closing, migration 20261222000000), so a change
 *     to the company setting never rewrites money already earned;
 *   - an open case has none yet and uses the company's current settings
 *     (settings.commissionRate / agentShare) for its potential revenue.
 * Always go through caseTerms(); never type 0.0015 / 0.9 again.
 */

export type CommissionBucket = 'open' | 'closed_unpaid' | 'closed_paid'

const CLOSED_WON = 'Closed Won'
const CLOSED_LOST = 'Closed Lost'

/** Default correction fee; the company setting settings.correctionFee overrides it. */
export const CORRECTION_FEE = 50

export interface CommissionTerms {
    /** Bank commission as a fraction of the loan (0.0015 = 0.15%). */
    rate: number
    /** Agent's share of that commission (0.9 = 90%). */
    share: number
}

/** TLC's terms before they became settings (= the settings defaults). */
export const DEFAULT_TERMS: CommissionTerms = { rate: COMMISSION_RATE, share: AGENT_SHARE }

/** Company settings → terms for cases that haven't closed. */
export function currentTerms(s: { commissionRate: number; agentShare: number }): CommissionTerms {
    return { rate: s.commissionRate, share: s.agentShare }
}

/** The terms a case's commission uses: its own once closed, else `current`. */
export function caseTerms(
    c: { commission_rate?: number | string | null; agent_share?: number | string | null },
    current: CommissionTerms = DEFAULT_TERMS,
): CommissionTerms {
    const rate = c.commission_rate == null ? NaN : Number(c.commission_rate)
    const share = c.agent_share == null ? NaN : Number(c.agent_share)
    return {
        rate: Number.isFinite(rate) && rate > 0 ? rate : current.rate,
        share: Number.isFinite(share) && share >= 0 && share <= 1 ? share : current.share,
    }
}

/** The agent earns nothing on this case (its own share is set to 0). */
export function isZeroShare(c: { agent_share?: number | string | null }): boolean {
    return c.agent_share != null && Number(c.agent_share) === 0
}

export function commissionWithFee(loan: number, fee = 0, terms: CommissionTerms = DEFAULT_TERMS): CommissionResult & { correctionFee: number } {
    const base = calculateCommission(loan, terms.rate, terms.share)
    const correctionFee = Number.isFinite(fee) ? Math.max(0, Math.round(fee * 100) / 100) : 0
    return { ...base, agent: Math.round((base.agent - correctionFee) * 100) / 100, tlc: Math.round((base.tlc + correctionFee) * 100) / 100, correctionFee }
}

/** The loan figure a case's commission is based on. */
export function caseLoanBase(c: Case): number {
    if (c.stage === CLOSED_WON) {
        const total = c.closed_won_data?.original_loan_total
        if (total && total > 0) return total
    }
    const base = (c.case_type === 'Refinancing' || c.case_type === 'Equity Loan')
        ? c.existing_loan_amount
        : c.loan_size
    return base && base > 0 ? base : 0
}

/** Which earnings bucket a case falls into (null = excluded: drafts, closed lost, inactive). */
export function commissionBucket(c: Case): CommissionBucket | null {
    if (isDraftCase(c)) return null
    if (c.stage === CLOSED_LOST) return null
    // Past clients parked for follow-up — not live pipeline, so not potential
    // revenue. Mirrored in SQL by migration 20261118000000_inactive_stage.sql.
    if (c.stage === 'Inactive') return null
    if (c.stage === CLOSED_WON) return c.commission_status === 'paid' ? 'closed_paid' : 'closed_unpaid'
    return 'open'
}

/** `current` = the company's current terms (used only while the case is open). */
export function caseCommission(c: Case, current: CommissionTerms = DEFAULT_TERMS) {
    return commissionWithFee(caseLoanBase(c), c.correction_fee, caseTerms(c, current))
}

/**
 * Payout-ledger rules (20261202000000), the same as case_summary() /
 * case_commission_by_agent(): "unpaid" is what's still OWED (share minus what
 * has been paid, so a part-payment reduces it) and "paid" is what was actually
 * PAID on every Closed Won case. `total` is the agent share of every case.
 */
export interface CommissionTotals {
    open: number            // agent-share $ of active pipeline
    closedUnpaid: number    // still owed on closed-won cases not fully paid
    closedPaid: number      // actually paid on closed-won cases (part-payments included)
    activeCases: number     // count of active (open-bucket) cases
    total: number           // agent share of every bucketed case
}

export function commissionTotals(cases: Case[], current: CommissionTerms = DEFAULT_TERMS): CommissionTotals {
    let open = 0, closedUnpaid = 0, closedPaid = 0, activeCases = 0, total = 0
    for (const c of cases) {
        const bucket = commissionBucket(c)
        if (!bucket) continue
        const agent = caseCommission(c, current).agent
        const paid = Number(c.commission_paid_total ?? 0)
        total += agent
        if (bucket === 'open') { open += agent; activeCases++ }
        else {
            if (bucket === 'closed_unpaid') closedUnpaid += agent - paid
            closedPaid += paid
        }
    }
    return { open, closedUnpaid, closedPaid, activeCases, total }
}

export interface AgentCommissionRow extends CommissionTotals {
    agentId: string
    agentName: string
}

/** Aggregate commission per agent across the full agent roster (zero-case agents included). */
export function commissionByAgent(
    cases: Case[],
    roster: { id: string; name: string }[],
    current: CommissionTerms = DEFAULT_TERMS,
): AgentCommissionRow[] {
    const byAgent = new Map<string, Case[]>()
    for (const c of cases) {
        if (!c.created_by) continue
        const arr = byAgent.get(c.created_by) ?? []
        arr.push(c)
        byAgent.set(c.created_by, arr)
    }
    return roster
        .map(a => ({ agentId: a.id, agentName: a.name, ...commissionTotals(byAgent.get(a.id) ?? [], current) }))
        .sort((a, b) => b.total - a.total)
}
