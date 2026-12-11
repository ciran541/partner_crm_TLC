import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessInsurance, isAdmin } from '@/lib/permissions'

import { computeRefi, inputsFromWorkflow as refiInputsFromWorkflow, refiPropertyMeta } from '@/lib/insurance/refiCalc'
import { buildRefiRemarks } from '@/lib/insurance/refiRemarks'
import { buildRefiPresentationHtml } from '@/lib/insurance/refiPresentation'
import { getRefinancingWorkflow } from '@/lib/types/workflow'

import { computePurchase, inputsFromWorkflow as purchaseInputsFromWorkflow } from '@/lib/insurance/purchaseCalc'
import { buildRemarks as buildPurchaseRemarks } from '@/lib/insurance/purchaseRemarks'
import { buildPresentationHtml as buildPurchasePresentationHtml } from '@/lib/insurance/purchasePresentation'
import { getPurchaseWorkflow } from '@/lib/types/workflow'

import { computeDecouple, inputsFromDecoupleWorkflow } from '@/lib/insurance/decoupleCalc'
import { buildDecouplePresentationHtml } from '@/lib/insurance/decouplePresentation'
import { getDecoupleWorkflow, getEquityLoanWorkflow } from '@/lib/types/workflow'

import { buildEquityLoanPresentationHtml } from '@/lib/insurance/equityLoanReport'

import { generatePdf } from '@/lib/email/generatePdf'
import { sendWorkflowReport } from '@/lib/email/sendWorkflowReport'
import { getCurrentSora } from '@/lib/insurance/sora'
import { checkBorrowerAges } from '@/lib/insurance/loanCalc'
import { settingsFor } from '@/lib/settings/server'
import { claimCooldown, rateLimitUser, releaseCooldown } from '@/lib/rateLimit'

// POST /api/insurance/cases/[id]/send-report
// Generates a PDF from the case's workflow data and emails it to the client.
export async function POST(
    _req: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    const { user, profile } = await getServerUser()
    if (!user || !profile) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!canAccessInsurance(profile.role, profile.app_type)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id: caseId } = await params
    const admin = createAdminClient()

    // Fetch case (agent can only access their own cases; admins see all).
    // Note: `profiles` has no email column — the agent's email comes from the auth
    // user (user.email), so we only join the agent's name here.
    const { data: row, error } = await admin
        .from('cases')
        .select('id, created_by, case_type, client_name, client_email, workflow_data, profiles(name)')
        .eq('id', caseId)
        .maybeSingle()

    if (error) {
        console.error('[send-report] case query failed:', error.message)
        return NextResponse.json({ error: 'Couldn’t load this case. Try again.' }, { status: 500 })
    }
    if (!row) {
        return NextResponse.json({ error: 'Case not found' }, { status: 404 })
    }
    // Uses the admin client to bypass RLS for the workflow read, so ownership
    // must be checked explicitly here — otherwise any insurance agent could
    // trigger another agent's client report by guessing/enumerating a case id.
    if (row.created_by !== user.id && !isAdmin(profile.role)) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    }
    if (!row.client_email) {
        return NextResponse.json({ error: 'No client email on this case. Add it in the case details first.' }, { status: 422 })
    }

    const agentProfile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles
    const agentName: string = profile.name ?? agentProfile?.name ?? ''
    const agentEmail: string | undefined = user.email ?? undefined

    // Company setting: shown on the plan's cover and as the email sender.
    const { companyName } = await settingsFor(profile)
    let html: string
    const caseType = row.case_type as string

    // Never email a report built on an impossible borrower age (younger than 21
    // at the year of purchase). The workflow UI already stops on this; this is the
    // server-side backstop so a stale tab or direct call can't send it anyway.
    if (caseType === 'Refinancing' || caseType === 'Decouple' || caseType === 'Equity Loan') {
        const wf = caseType === 'Refinancing' ? getRefinancingWorkflow(row.workflow_data)
            : caseType === 'Decouple' ? getDecoupleWorkflow(row.workflow_data)
            : getEquityLoanWorkflow(row.workflow_data)
        const check = checkBorrowerAges(
            (wf.borrowers ?? []).map(b => b?.age),
            wf.year_of_purchase,
            caseType === 'Decouple' ? { labels: ['Buyer'] } : {},
        )
        if (check.error) {
            return NextResponse.json({ error: check.error }, { status: 422 })
        }
    }

    if (caseType === 'Refinancing') {
        const wf = getRefinancingWorkflow(row.workflow_data)
        const computation = computeRefi(refiInputsFromWorkflow(wf))
        const meta = refiPropertyMeta(wf.property_type)
        const remarks = buildRefiRemarks({
            propertyType: wf.property_type,
            isPrivate: meta?.isPrivate,
            buc: meta?.buc,
            totalOutstanding: computation.totalOutstanding,
            undisbursed: wf.outstanding_undisbursed,
            subsidyClawback: computation.subsidyClawback,
            smallLoanNoSubsidy: computation.smallLoanNoSubsidy,
            considerations: wf.considerations,
            cost: computation.cost,
            tenureError: computation.tenure?.error ?? null,
        })
        const totalOutstanding = (wf.outstanding_disbursed ?? 0) + (wf.outstanding_undisbursed ?? 0)
        html = buildRefiPresentationHtml({
            clientName: row.client_name ?? undefined,
            advisorName: agentName || undefined,
            companyName,
            propertyLabel: meta?.label ?? 'Property',
            currentBank: wf.current_bank,
            currentRatePct: wf.current_rate,
            totalOutstanding,
            computation,
            remarks,
            selectedPackage: wf.selected_package_snapshot
                ? (wf.selected_package_snapshot as Parameters<typeof buildRefiPresentationHtml>[0]['selectedPackage'])
                : null,
            sora: await getCurrentSora(),
        })

    } else if (caseType === 'Purchase') {
        const wf = getPurchaseWorkflow(row.workflow_data)
        const computation = computePurchase(purchaseInputsFromWorkflow(wf))
        const remarks = buildPurchaseRemarks({
            propertyType: wf.property_type,
            otpObtained: wf.otp_obtained,
            sellingExisting: wf.selling_existing,
            sellAtTop: wf.sell_at_top,
            residency: computation.absdResidency,
            outstanding: wf.outstanding_housing_loans,
            bsd: computation.bsd,
            absd: computation.absd,
        })
        const propertyMeta = computation.options[0]
        const price = wf.property_price ?? 0
        const PURCHASE_PROPERTY_LABELS: Record<string, string> = {
            resale_condo: 'Resale Condo', new_launch_condo: 'New Launch Condo', resale_landed: 'Resale Landed',
            ec_new_launch: 'EC (New Launch)', resale_hdb: 'Resale HDB', bto: 'BTO',
        }
        html = buildPurchasePresentationHtml({
            clientName: row.client_name ?? undefined,
            advisorName: agentName || undefined,
            companyName,
            propertyLabel: PURCHASE_PROPERTY_LABELS[wf.property_type ?? ''] ?? 'Property',
            price,
            referenceRate: wf.reference_rate,
            computation,
            remarks,
            selectedPackage: wf.selected_package_snapshot
                ? (wf.selected_package_snapshot as Parameters<typeof buildPurchasePresentationHtml>[0]['selectedPackage'])
                : null,
            sora: await getCurrentSora(),
        })

    } else if (caseType === 'Decouple') {
        const wf = getDecoupleWorkflow(row.workflow_data)
        const computation = computeDecouple(inputsFromDecoupleWorkflow(wf))
        const DECOUPLE_PROPERTY_LABELS: Record<string, string> = {
            completed_condo: 'Completed Condo', completed_ec: 'Completed EC',
            incompleted_condo: 'Incompleted Condo', landed: 'Landed',
        }
        html = buildDecouplePresentationHtml({
            clientName: row.client_name ?? undefined,
            advisorName: agentName || undefined,
            companyName,
            propertyLabel: DECOUPLE_PROPERTY_LABELS[wf.property_type ?? ''] ?? 'Property',
            propertyValuation: wf.property_valuation ?? 0,
            buyerShare: wf.buyer_share ?? 50,
            computation,
            workflow: wf,
        })

    } else if (caseType === 'Equity Loan') {
        const wf = getEquityLoanWorkflow(row.workflow_data)
        html = buildEquityLoanPresentationHtml({
            clientName: row.client_name ?? undefined,
            advisorName: agentName || undefined,
            companyName,
            workflow: wf,
            sora: await getCurrentSora(),
        })

    } else {
        return NextResponse.json({ error: `Report not available for case type: ${caseType}` }, { status: 422 })
    }

    // Launches Chromium and emails the client: an hourly cap per agent, and no
    // repeat to the same case within a minute (double-tap). Audit 6.1.
    const limited = await rateLimitUser(user.id, 'send-report', 'heavy')
    if (limited) return limited
    const cooldownKey = `send-report:${caseId}`
    const cooling = await claimCooldown(cooldownKey, 60, 'This report was just emailed to the client. Wait a minute before sending it again.')
    if (cooling) return cooling

    try {
        const pdfBuffer = await generatePdf(html)

        await sendWorkflowReport({
            clientEmail: row.client_email,
            clientName: row.client_name ?? undefined,
            agentEmail,
            agentName: agentName || undefined,
            companyName,
            caseType: caseType as 'Refinancing' | 'Purchase' | 'Decouple' | 'Equity Loan',
            pdfBuffer,
        })
    } catch (e) {
        await releaseCooldown(cooldownKey)   // nothing was sent: let them retry now
        const message = e instanceof Error ? e.message : 'Failed to generate or send the report'
        console.error('[send-report] failed:', message)
        return NextResponse.json({ error: message }, { status: 502 })
    }

    return NextResponse.json({ ok: true })
}
