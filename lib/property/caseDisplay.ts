import type { PropertyCase, PropertyCaseStatus, PropertyCaseType, PropertyCommissionStatus } from '@/lib/types/property'

/** Labels, colours and totals shared by every Basic & Starter screen. */

export const STATUS_CONFIG: Record<PropertyCaseStatus, { label: string; color: string; bg: string }> = {
    draft: { label: 'Draft', color: '#64748b', bg: '#f1f5f9' },
    submitted: { label: 'Submitted', color: '#2563eb', bg: '#eff6ff' },
    paid: { label: 'Paid', color: '#15803d', bg: '#f0fdf4' },
    rejected: { label: 'Rejected', color: '#dc2626', bg: '#fef2f2' },
    opportunity_due: { label: 'Opportunity Due', color: '#c2410c', bg: '#fff7ed' },
}

export const CASE_TYPE_LABELS: Record<PropertyCaseType, string> = {
    new_purchase: 'New Purchase',
    refinance: 'Refinance',
    decoupling: 'Decoupling',
    equity: 'Equity',
}

export const COMMISSION_STATUS_CONFIG: Record<PropertyCommissionStatus, { label: string; color: string; bg: string; dot: string }> = {
    pending: { label: 'Pending', color: '#b45309', bg: '#fffbeb', dot: '#f59e0b' },
    confirmed: { label: 'Confirmed', color: '#2563eb', bg: '#eff6ff', dot: '#3b82f6' },
    paid: { label: 'Paid', color: '#15803d', bg: '#f0fdf4', dot: '#22c55e' },
}

/** $540 · $607.50 · $0. A real zero is "$0"; "not known yet" is the caller's "–". */
export function money(n: number): string {
    const whole = Number.isInteger(n)
    return n.toLocaleString('en-SG', { style: 'currency', currency: 'SGD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })
}

export interface Earnings { total: number; pending: number; confirmed: number; paid: number }

/** The agent's share by commission status. The three always add up to the total. */
export function earningsOf(cases: Pick<PropertyCase, 'agent_commission_amount' | 'commission_status'>[]): Earnings {
    const e: Earnings = { total: 0, pending: 0, confirmed: 0, paid: 0 }
    for (const c of cases) {
        if (c.agent_commission_amount == null) continue
        e.total += c.agent_commission_amount
        e[c.commission_status ?? 'pending'] += c.agent_commission_amount
    }
    return e
}

export function caseCounts(cases: Pick<PropertyCase, 'status' | 'lockin_confirmed_date'>[], today: string, in90Days: string) {
    return {
        total: cases.length,
        active: cases.filter(c => c.status !== 'paid' && c.status !== 'rejected').length,
        submitted: cases.filter(c => c.status === 'submitted').length,
        opportunityDue: cases.filter(c => c.status === 'opportunity_due').length,
        expiring: cases.filter(c => {
            const d = c.lockin_confirmed_date?.slice(0, 10)
            return !!d && d >= today && d <= in90Days
        }).length,
    }
}

/** Search box: name, mobile (any spacing), email or address. Admins also search by agent. */
export function matchesSearch(c: Pick<PropertyCase, 'client_name' | 'client_mobile' | 'client_email' | 'property_address'> & { agent_name?: string | null }, search: string): boolean {
    const q = search.trim().toLowerCase()
    if (!q) return true
    if ([c.client_name, c.client_email, c.property_address, c.agent_name].some(v => v?.toLowerCase().includes(q))) return true
    const digits = q.replace(/[\s+()-]/g, '')
    return /^\d+$/.test(digits) && (c.client_mobile ?? '').replace(/\D/g, '').includes(digits)
}
