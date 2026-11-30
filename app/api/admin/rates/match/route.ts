import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/auth/requireAdmin'
import { rateErrorResponse } from '@/lib/insurance/rateMaster'
import { loadMatchContext } from '@/lib/insurance/rateMatchServer'
import { buildLadders } from '@/lib/insurance/rateLadders'
import { todaySgt } from '@/lib/insurance/promotions'
import {
    flagDuplicates, isCash, matchRead, phraseOf, resolveItem, unreadRateLines, withRemovals, type Proposal, type RateRead,
} from '@/lib/insurance/rateUpdate'

// POST /api/admin/rates/match — the rate desk's "Update from banker" matching,
// run on the server so HUB's matching rules never ship to the browser
// (agreed 2026-11-30). Two uses:
//
//   { bank, stamp, read, text, fullList }
//       → { proposals, unread, cash }   first comparison after a message is read
//   { bank, stamp, read, text, fullList, answer: { phrase, ladderKey, proposals } }
//       → { proposals }                 the admin answered a "which product?" question
//
// The bank's packages, saved answers and history are loaded HERE, never taken
// from the browser. `stamp` must match the bank's current one: if someone
// published in between, the admin reloads instead of comparing against old rates.
// Ticking, feature and rate edits stay in the browser (rateUpdateEdit.ts).

interface Body {
    bank?: unknown; stamp?: unknown; read?: unknown; text?: unknown; fullList?: unknown
    answer?: { phrase?: unknown; ladderKey?: unknown; proposals?: unknown }
}

const isRead = (v: unknown): v is RateRead =>
    !!v && typeof v === 'object' && Array.isArray((v as RateRead).items) && Array.isArray((v as RateRead).ignored ?? [])

export async function POST(request: Request) {
    const auth = await requireAdminUser()
    if (!auth.authorized) return auth.response

    const body = await request.json().catch(() => null) as Body | null
    const bank = typeof body?.bank === 'string' ? body.bank.trim() : ''
    if (!bank || !isRead(body?.read)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const text = typeof body!.text === 'string' && body!.text.trim() ? body!.text : null
    const read = body!.read as RateRead
    const today = todaySgt()

    try {
        const { ctx, stamp } = await loadMatchContext({ bank, read, text, fullList: body!.fullList === true, today })
        if (typeof body!.stamp === 'string' && body!.stamp !== stamp) {
            return NextResponse.json({ error: `${bank}'s rates were published by someone else just now. Reload the page and read the message again.` }, { status: 409 })
        }

        if (!body!.answer) {
            return NextResponse.json({
                proposals: matchRead(ctx),
                unread: text ? unreadRateLines(text, read) : [],
                cash: [...new Set(read.items.flatMap(i => i.features.filter(isCash)))],
            })
        }

        // Answer one question; the same wording elsewhere in this message gets the same answer.
        const { phrase, ladderKey, proposals } = body!.answer
        if (typeof phrase !== 'string' || !Array.isArray(proposals) || (ladderKey != null && typeof ladderKey !== 'string')) {
            return NextResponse.json({ error: 'Invalid answer' }, { status: 400 })
        }
        const ladder = ladderKey ? buildLadders(ctx.packages, today).find(l => l.key === ladderKey) ?? null : null
        if (ladderKey && !ladder) return NextResponse.json({ error: 'That product no longer exists. Reload the page.' }, { status: 409 })
        const ps = proposals as Proposal[]
        const same = ps.filter(x => x.kind === 'ask' && x.item && phraseOf(x.item) === phrase)
        const rest = ps.filter(x => !x.id.startsWith('gone-'))
            .flatMap(x => same.includes(x) ? resolveItem(x.item!, ladder, ctx, x.id) : [x])
        flagDuplicates(rest)
        return NextResponse.json({ proposals: withRemovals(ctx, rest) })
    } catch (e) {
        return rateErrorResponse(e)
    }
}
