import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirePropertyUser } from '@/lib/auth/requirePropertyUser'
import { isAdmin } from '@/lib/permissions'
import { isOwnDocumentPath } from '@/lib/property/caseInput'

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requirePropertyUser()
    if (!auth.authorized) return auth.response

    const { id: caseId } = await params
    const admin = createAdminClient()

    const { data: caseData } = await admin
        .from('property_cases')
        .select('agent_id, client_name')
        .eq('id', caseId)
        .single()

    if (!caseData) {
        return NextResponse.json({ error: 'Case not found' }, { status: 404 })
    }

    const { data: profile } = await admin
        .from('profiles')
        .select('role')
        .eq('id', auth.userId)
        .single()

    const userIsAdmin = profile ? isAdmin(profile.role as 'admin' | 'super_admin' | 'agent') : false

    if (!userIsAdmin && (caseData as { agent_id: string }).agent_id !== auth.userId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    let body: { file_url: string; file_name: string; file_type: string }
    try {
        body = await request.json()
    } catch {
        return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const { file_url, file_name, file_type } = body ?? {}
    if (!file_url || typeof file_name !== 'string' || !file_name || typeof file_type !== 'string' || !file_type) {
        return NextResponse.json({ error: 'file_url, file_name, and file_type are required' }, { status: 400 })
    }
    // The file must sit in the case owner's own folder: the case page signs this
    // path with the service role, so any other path would let an agent attach
    // (and then download) someone else's file. Audit 7.2.
    const ownerId = (caseData as { agent_id: string }).agent_id
    if (!isOwnDocumentPath(file_url, ownerId) || file_name.length > 255 || file_type.length > 100) {
        return NextResponse.json({ error: 'That file is stored in the wrong place. Upload it again.' }, { status: 400 })
    }

    const { data: doc, error } = await admin
        .from('property_case_documents')
        .insert({ case_id: caseId, file_url, file_name, file_type, uploaded_by: auth.userId })
        .select()
        .single()

    if (error || !doc) {
        console.error('Document insert error:', error)
        return NextResponse.json({ error: 'Failed to save document' }, { status: 500 })
    }

    // PDFs live in Supabase Storage (bucket: property-documents) and are backed
    // up to Cloudflare R2 by the daily db-backup workflow. The old Google Drive
    // mirror has been retired.
    return NextResponse.json({ data: doc }, { status: 201 })
}
