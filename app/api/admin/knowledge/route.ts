import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { recheckReason, watchedUrls } from '@/lib/insurance/knowledgeRecheck'
import { todaySgt } from '@/lib/insurance/promotions'

// GET /api/admin/knowledge — list all articles (admin only). Optional ?category= & ?q= filters.
export async function GET(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const q = searchParams.get('q')?.trim()

    const supabaseAdmin = createAdminClient()
    let query = supabaseAdmin
        .from('knowledge_articles')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(500)

    if (category) query = query.eq('category', category)
    if (q) {
        // Strip PostgREST filter-syntax characters so a search term can't break out
        // of the ilike pattern and inject extra .or() clauses.
        const safeQ = q.replace(/[,()]/g, '')
        query = query.or(`title.ilike.%${safeQ}%,content.ilike.%${safeQ}%`)
    }

    const [{ data, error }, pages] = await Promise.all([query, supabaseAdmin.from('official_pages').select('url, status')])
    const failed = error ?? pages.error
    if (failed) return NextResponse.json({ error: failed.message }, { status: 500 })

    const watched = watchedUrls(pages.data ?? [])
    const today = todaySgt()
    return NextResponse.json({ data: (data ?? []).map(a => ({ ...a, recheck: recheckReason(a, watched, today) })) })
}
