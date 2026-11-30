import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import { canAccessInsurance, canAccessProperty } from '@/lib/permissions'
import { getCurrentSora } from '@/lib/insurance/sora'

// GET /api/insurance/rates/sora → { sora }
// The live SORA (+ admin-maintained bank benchmarks) on its own, for screens
// that price something but don't list packages: the workflows' amortisation
// tables, the calculators and the case page. They used to call
// GET /api/insurance/rates and read only `sora`, which downloaded the whole
// rate table to every one of those screens. Same access as that route.
export async function GET() {
    const { user, profile } = await getServerUser()
    if (!user || !profile) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!canAccessInsurance(profile.role, profile.app_type) && !canAccessProperty(profile.role, profile.app_type)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        return NextResponse.json({ sora: await getCurrentSora() })
    } catch (error) {
        console.error('[GET /api/insurance/rates/sora]', String(error))
        return NextResponse.json({ error: 'Failed to load SORA' }, { status: 500 })
    }
}
