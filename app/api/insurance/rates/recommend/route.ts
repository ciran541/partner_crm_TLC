import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { canAccessInsurance, isAdmin } from '@/lib/permissions'
import { getCurrentSora } from '@/lib/insurance/sora'
import { loadPackages } from '@/lib/insurance/ratesCache'
import { loadPromotions } from '@/lib/insurance/promotionsCache'
import { matchPromotions, todaySgt, forAgent, type MatchedPromotion } from '@/lib/insurance/promotions'
import { recommendPackages } from '@/lib/insurance/rateRecommend'
import { recommendPurchasePackages } from '@/lib/insurance/purchaseRecommend'
import { workflowPropType } from '@/lib/insurance/rateFilters'
import { parseRecommendRequest, type RecommendResponse } from '@/lib/insurance/recommendApi'
import type { BankPromotion } from '@/lib/types/promotions'
import type { CaseType } from '@/lib/types/insurance'
import { guardDataRead } from '@/lib/security/dataReads'

// POST /api/insurance/rates/recommend
// Step 4's ranked package list for ONE case (RefiPackages / PurchasePackages).
//
// Ranking runs here so neither HUB's ranking rules nor the full package table
// reach the browser: the response holds only the packages this client
// qualifies for (loan size, property type, Priority status, current bank) —
// the same set the agent can bring up on screen with the pills. Pills are
// applied client-side after ranking (see lib/insurance/recommendApi.ts).
//
// Insurance app only (Step 4 lives there). Admins see drafts, as on GET /rates.
export async function POST(request: Request) {
    const { user, profile } = await getServerUser()
    if (!user || !profile || !canAccessInsurance(profile.role, profile.app_type)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Started now, awaited after the data load so the check overlaps it.
    const guard = guardDataRead(user.id, 'recommend', isAdmin(profile.role))

    const parsed = parseRecommendRequest(await request.json().catch(() => null))
    if (typeof parsed === 'string') {
        return NextResponse.json({ error: parsed }, { status: 400 })
    }

    const admin_ = isAdmin(profile.role)
    let packages, sora, allPromotions: BankPromotion[]
    try {
        [packages, sora, allPromotions] = await Promise.all([
            loadPackages(),
            getCurrentSora(),
            // Same fail-soft rule as GET /rates: promotions are an enhancement.
            loadPromotions().catch(err => {
                console.error('[rates/recommend] promotions load failed:', String(err))
                return [] as BankPromotion[]
            }),
        ])
    } catch (error) {
        console.error('[POST /api/insurance/rates/recommend]', String(error))
        return NextResponse.json({ error: 'Failed to load packages' }, { status: 500 })
    }

    const limited = await guard
    if (limited) return limited
    const visible = packages.filter(p => admin_ || p.status === 'published')
    const today = todaySgt()
    const promotions = allPromotions
        .filter(p => (admin_ || p.status === 'published') && (!p.ends_on || p.ends_on >= today))
        .map(p => admin_ ? p : forAgent(p))

    let items
    let caseType: CaseType
    if (parsed.kind === 'refi') {
        caseType = parsed.caseType ?? 'Refinancing'
        items = recommendPackages(visible, sora, {
            outstandingLoan: parsed.loan,
            remainingTenureYears: parsed.tenureYears,
            currentRatePct: parsed.currentRatePct,
            clawbackAmount: parsed.clawbackAmount,
            propType: workflowPropType(parsed.propertyType, parsed.includeBuc),
            priorityBanks: parsed.priorityBanks,
            currentBank: parsed.currentBank,
            preference: 'either',          // BUC boundary only; the pills drive fixed/floating
            includeBuc: parsed.includeBuc,
        })
    } else {
        caseType = 'Purchase'
        items = recommendPurchasePackages(visible, sora, {
            loan: parsed.loan,
            tenureYears: parsed.tenureYears,
            propType: workflowPropType(parsed.propertyType, parsed.bucOnly),
            bucOnly: parsed.bucOnly,
            preference: 'either',
            priorityBanks: parsed.priorityBanks,
        })
    }

    // Promotions for the banks on this list, tier resolved against this loan.
    const promos: Record<string, MatchedPromotion[]> = {}
    if (promotions.length) {
        for (const bank of new Set(items.map(r => r.pkg.bank))) {
            const matched = matchPromotions(promotions, { bank, caseType, loanAmount: parsed.loan })
            if (matched.length) promos[bank] = matched
        }
    }

    const body: RecommendResponse<(typeof items)[number]> = { items, sora, promos }
    return NextResponse.json(body)
}
