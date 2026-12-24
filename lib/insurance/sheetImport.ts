// Server-only: used by the /api/insurance/cases/import routes, never a client component.
import ExcelJS from 'exceljs'
import { findHeaderRow, normaliseHeader } from '@/lib/insurance/columnMatch'
import { activeLeadSources, type LeadSourceInfo } from '@/lib/insurance/leadSources'

/**
 * Mass upload — read ANY client list an agent already has (Excel or CSV, any
 * layout) into a plain grid: header row + data rows. Which column is which is
 * decided afterwards by columnMatch.ts and confirmed by the agent.
 *
 * Covers the real sources: Excel/Numbers files, Google Sheets (File → Download),
 * and CRM / Privyr / contacts exports (CSV). Old binary .xls isn't readable by
 * exceljs, so those get a "save as .xlsx or CSV" message instead.
 *
 * Cells come back JSON-safe (they travel to the browser for the mapping screen
 * and back): dates as 'YYYY-MM-DD', numbers as numbers, everything else text.
 */

export const MAX_ROWS = 2000
export const MAX_BYTES = 8 * 1024 * 1024

export type Cell = string | number | null

export interface ReadOptions {
    maxRows?: number
    /** What the rows are called in messages. */
    noun?: string
    /** Which tab of an Excel file; default the one with the most rows. */
    tab?: string
    /** Keep a cell as the person sees it: the time of day, a link's address, a percentage. */
    asSeen?: boolean
}

export type SheetResult =
    | { ok: true; headers: string[]; rows: Cell[][]; rowNumbers: number[]; sheetName?: string; tabs?: string[] }
    | { ok: false; error: string }

const pad = (n: number) => String(n).padStart(2, '0')

function toCell(v: ExcelJS.CellValue): Cell {
    if (v == null) return null
    if (v instanceof Date) {
        // Excel dates are stored as UTC midnight — read UTC parts so SGT doesn't shift the day.
        return isNaN(v.getTime()) ? null : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
    }
    if (typeof v === 'number') return isFinite(v) ? v : null
    if (typeof v === 'boolean') return v ? 'Yes' : 'No'
    if (typeof v === 'string') return v.trim() || null
    if (typeof v === 'object') {
        if ('result' in v) return toCell(v.result as ExcelJS.CellValue)        // formula → its value
        if ('richText' in v) return v.richText.map(t => t.text).join('').trim() || null
        if ('text' in v) return String((v as { text: unknown }).text ?? '').trim() || null   // hyperlink, e.g. emails
        if ('error' in v) return null
    }
    return null
}

/** toCell() for `asSeen`. */
function toSeenCell(cell: ExcelJS.Cell): Cell {
    const v = cell.value
    const raw = v && typeof v === 'object' && 'result' in v ? v.result : v
    const link = v && typeof v === 'object' && 'hyperlink' in v ? v.hyperlink
        : v && typeof v === 'object' && 'formula' in v ? /^HYPERLINK\(\s*"([^"]+)"/i.exec(v.formula ?? '')?.[1] : undefined
    if (link && /^https?:/i.test(link)) return link
    if (raw instanceof Date) {
        if (isNaN(raw.getTime())) return null
        const iso = new Date(Math.round(raw.getTime() / 1000) * 1000).toISOString()   // Excel times are a hair off the second
        const [date, time] = [iso.slice(0, 10), iso.slice(11, 19)]
        if (raw.getUTCFullYear() < 1901) return time                                   // a time-only cell
        return time === '00:00:00' ? date : `${date} ${time}`
    }
    if (typeof raw === 'number' && isFinite(raw)) {
        return cell.numFmt?.includes('%') ? `${+(raw * 100).toFixed(4)}%` : +raw.toFixed(4)
    }
    return toCell(v)
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

/** RFC 4180-ish: quoted fields, "" escapes, newlines inside quotes; , ; or tab separated. */
export function parseCsv(text: string): Cell[][] {
    const src = text.replace(/^﻿/, '')
    const firstLine = src.slice(0, src.search(/\r?\n/) >>> 0 || src.length)
    const delim = [',', ';', '\t'].reduce((best, d) =>
        firstLine.split(d).length > firstLine.split(best).length ? d : best, ',')

    const rows: Cell[][] = []
    let row: Cell[] = []
    let field = ''
    let quoted = false
    const pushField = () => { const t = field.trim(); row.push(t === '' ? null : t); field = '' }

    for (let i = 0; i < src.length; i++) {
        const ch = src[i]
        if (quoted) {
            if (ch === '"') {
                if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false
            } else field += ch
        } else if (ch === '"' && field.trim() === '') {
            quoted = true
            field = ''
        } else if (ch === delim) {
            pushField()
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && src[i + 1] === '\n') i++
            pushField()
            rows.push(row)
            row = []
        } else field += ch
    }
    if (field !== '' || row.length) { pushField(); rows.push(row) }
    return rows
}

// ─── Excel ───────────────────────────────────────────────────────────────────

async function readXlsx(buf: ArrayBuffer, o: ReadOptions, maxRows: number): Promise<{ grid: Cell[][]; sheetName: string; tabs: string[] } | null> {
    const wb = new ExcelJS.Workbook()
    try {
        await wb.xlsx.load(buf)
    } catch {
        return null
    }
    // The visible sheet with the most filled rows — a workbook often carries a
    // cover / notes sheet before the actual list.
    let best: { grid: Cell[][]; sheetName: string; filled: number; tabs: string[] } | null = null
    const tabs: string[] = []
    wb.eachSheet(ws => {
        if (ws.state !== 'visible') return
        tabs.push(ws.name)
        if (o.tab && ws.name !== o.tab) return
        const grid: Cell[][] = []
        const last = Math.min(ws.rowCount, maxRows + 20)
        for (let r = 1; r <= last; r++) {
            const row = ws.getRow(r)
            const cells: Cell[] = []
            for (let c = 1; c <= Math.min(ws.columnCount, 60); c++) cells.push(o.asSeen ? toSeenCell(row.getCell(c)) : toCell(row.getCell(c).value))
            grid.push(cells)
        }
        const filled = grid.filter(r => r.some(c => c != null)).length
        if (!best || filled > best.filled) best = { grid, sheetName: ws.name, filled, tabs }
    })
    return best
}

// ─── Entry point ─────────────────────────────────────────────────────────────

const colName = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `C${i + 1}`)

export async function readSheet(buf: ArrayBuffer, fileName: string, o: ReadOptions = {}): Promise<SheetResult> {
    const maxRows = o.maxRows ?? MAX_ROWS, noun = o.noun ?? 'clients'
    const name = fileName.toLowerCase()
    let tabs: string[] | undefined
    let grid: Cell[][]
    let sheetName: string | undefined

    if (name.endsWith('.xls')) {
        return { ok: false, error: 'This is an old-style .xls file. Open it in Excel and use Save As → Excel Workbook (.xlsx) or CSV, then upload that.' }
    }
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
        grid = parseCsv(new TextDecoder('utf-8').decode(buf))
    } else if (name.endsWith('.xlsx')) {
        const x = await readXlsx(buf, o, maxRows)
        if (!x) return { ok: false, error: 'Could not open this Excel file. Try saving it again as .xlsx or CSV.' }
        grid = x.grid
        sheetName = x.sheetName
        tabs = x.tabs
    } else {
        return { ok: false, error: 'Please upload an Excel (.xlsx) or CSV file. From Google Sheets: File → Download → Microsoft Excel.' }
    }

    if (!grid.some(r => r.some(c => c != null))) return { ok: false, error: 'The file is empty.' }

    const h = findHeaderRow(grid)
    const rawHeaders = grid[h] ?? []
    const dataRows = grid.slice(h + 1)

    // Trim trailing columns that have neither a header nor any data.
    let width = rawHeaders.length
    for (const r of dataRows) width = Math.max(width, r.length)
    while (width > 0 && rawHeaders[width - 1] == null && dataRows.every(r => r[width - 1] == null)) width--

    const headers = Array.from({ length: width }, (_, i) => {
        const v = rawHeaders[i]
        return v != null && normaliseHeader(v) ? String(v) : `Column ${colName(i)}`
    })

    // Keep the original sheet row number with each row so problems point at the
    // right line in the agent's own file; drop blank rows.
    const rows: Cell[][] = []
    const rowNumbers: number[] = []
    dataRows.forEach((r, i) => {
        if (r.some(c => c != null)) { rows.push(Array.from({ length: width }, (_, j) => r[j] ?? null)); rowNumbers.push(h + 2 + i) }
    })

    if (rows.length === 0) return { ok: false, error: `Found the column headings but no ${noun} under them.` }
    if (rows.length > maxRows) return { ok: false, error: `This file has ${rows.length} ${noun} — up to ${maxRows} per upload. Split it into smaller files.` }

    return { ok: true, headers, rows, rowNumbers, sheetName, tabs }
}

// ─── Blank sheet (for agents with no list yet) ───────────────────────────────

/**
 * A plain starter sheet. No dropdowns or locked format any more — it's just a
 * list whose headings match HUB's synonyms exactly, so every column maps
 * automatically. Agents who already have a list upload that instead.
 */
export const STARTER_HEADERS = [
    'Client Name', 'Mobile', 'Email', 'Loan Amount', 'Current Bank', 'Lock-in End Date',
    'Follow-up Date', 'Property Type', 'Property Address', 'Remaining Tenure',
    'Current Rate', 'Property Value', 'Year of Purchase',
    'Subsidy Received', 'Lead Source', 'Case Type', 'Stage', 'Remarks',
]

const STARTER_NOTES: Record<string, string> = {
    'Client Name': 'Required. e.g. Tan Wei Ming',
    'Mobile': 'Required. e.g. 91234567 or +65 9123 4567',
    'Email': 'Optional',
    'Loan Amount': 'Current outstanding loan, e.g. 750000',
    'Current Bank': 'e.g. DBS',
    'Lock-in End Date': 'DD/MM/YYYY, e.g. 15/03/2027',
    'Follow-up Date': 'DD/MM/YYYY. HUB reminds you on this day. No later than 2 months before the lock-in ends',
    'Property Type': 'HDB / Condo / Landed / EC',
    'Property Address': 'Optional',
    'Remaining Tenure': 'Years left on the loan, e.g. 22',
    'Current Rate': 'Current interest rate in %, e.g. 2.6',
    'Property Value': 'Latest valuation, e.g. 1500000',
    'Year of Purchase': 'e.g. 2019',
    'Subsidy Received': 'e.g. 2000',
    'Case Type': 'Refinancing / Purchase / Decoupling / Equity Loan. Blank = Refinancing',
    'Stage': 'Blank = Inactive (past client, follow-up only). Or Active etc.',
    'Remarks': 'Optional notes',
}

/** `leadSources` = the company's list (its shown sources are listed in the Lead Source note). */
export async function buildStarterSheet(leadSources?: readonly LeadSourceInfo[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook()
    wb.creator = 'TLC HUB'
    const ws = wb.addWorksheet('Clients', { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = STARTER_HEADERS.map(h => ({ header: h, width: Math.max(14, h.length + 4) }))
    const head = ws.getRow(1)
    head.font = { bold: true }
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } }
    // Examples live in header notes, not an example row (which would get imported if left in).
    const notes: Record<string, string> = { ...STARTER_NOTES, 'Lead Source': `${activeLeadSources(leadSources).map(s => s.label).join(' / ')}. Blank = Not set` }
    STARTER_HEADERS.forEach((h, i) => { head.getCell(i + 1).note = notes[h] })
    return Buffer.from(await wb.xlsx.writeBuffer())
}
