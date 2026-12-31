import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdminUser } from '@/lib/auth/requireAdmin'

// GET /api/admin/knowledge/usage?days=30|90 — how agents used Knowledge (totals only).
export async function GET(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const days = new URL(request.url).searchParams.get('days') === '90' ? 90 : 30
    const { data, error } = await createAdminClient().rpc('knowledge_usage_summary', { p_days: days })
    if (error) {
        console.error('[knowledge-usage]', error.message)
        return NextResponse.json({ error: "Couldn't load usage. Please try again." }, { status: 500 })
    }
    return NextResponse.json(data)
}
