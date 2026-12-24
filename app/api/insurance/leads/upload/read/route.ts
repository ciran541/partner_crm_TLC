import { NextResponse } from 'next/server'
import { requireLeadInbox } from '@/lib/leads/access'
import { MAX_LEAD_ROWS } from '@/lib/leads/upload'
import { readSheet } from '@/lib/insurance/sheetImport'

export const maxDuration = 60
/** Vercel refuses a request over 4.5 MB before it reaches us. */
const MAX_BYTES = 4 * 1024 * 1024

/**
 * POST (multipart `file`, optional `tab`) — opens an old lead sheet and hands back its
 * cells. Nothing is saved, and no other service sees the file.
 */
export async function POST(request: Request) {
    const auth = await requireLeadInbox()
    if (!auth.authorized) return auth.response
    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    const tab = form?.get('tab')
    if (!(file instanceof File)) return NextResponse.json({ error: 'No file received.' }, { status: 400 })
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'This file is over 4 MB. Download the sheet as CSV, which is much smaller.' }, { status: 400 })

    const sheet = await readSheet(await file.arrayBuffer(), file.name, { maxRows: MAX_LEAD_ROWS, noun: 'leads', asSeen: true, tab: typeof tab === 'string' && tab ? tab : undefined })
    if (!sheet.ok) return NextResponse.json({ error: sheet.error }, { status: 400 })
    return NextResponse.json({ headers: sheet.headers, rows: sheet.rows, rowNumbers: sheet.rowNumbers, tab: sheet.sheetName ?? null, tabs: sheet.tabs ?? [] })
}
