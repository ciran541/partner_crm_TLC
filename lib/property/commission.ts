/**
 * Property commission calculation.
 * Formula: gross = outstanding_loan_amount × 0.15%
 * Split:   agent 90%, TLC 10%
 */

export const COMMISSION_RATE = 0.0015
export const AGENT_SHARE = 0.90
export const TLC_SHARE = 0.10

export interface CommissionResult {
    gross: number
    agent: number
    tlc: number
}

/**
 * `rate` / `share` default to the constants above (Basic & Starter always use
 * them). Premium passes a case's own terms (lib/insurance/commission.ts).
 */
export function calculateCommission(outstandingLoanAmount: number, rate = COMMISSION_RATE, share = AGENT_SHARE): CommissionResult {
    const gross = round2(outstandingLoanAmount * rate)
    const agent = round2(gross * share)
    // 1 − share is rounded so 1 − 0.9 is exactly 0.1 (raw floats give 0.0999…,
    // which rounds differently at half cents).
    const tlc = round2(gross * (share === AGENT_SHARE ? TLC_SHARE : Math.round((1 - share) * 1e6) / 1e6))
    return { gross, agent, tlc }
}

function round2(value: number): number {
    return Math.round(value * 100) / 100
}
