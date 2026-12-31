import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/auth/getUser'
import type { TwoStepProfile } from '@/lib/auth/twoStep'

// GET /api/auth/two-step: is it on for me, and from when must it be?
export async function GET() {
    const { user, profile } = await getServerUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ on: user.hasTwoStep, requiredFrom: (profile as TwoStepProfile | null)?.two_step_from ?? null })
}
