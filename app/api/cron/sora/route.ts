import { refreshAll } from '@/lib/insurance/sora'
import { runCronJob } from '@/lib/cron/runJob'

// GET /api/cron/sora — daily Vercel cron. Fetches MAS SORA and upserts the latest row
// into both sora_rates and domestic_rates (single MAS round-trip for both tables).
export const dynamic = 'force-dynamic'
export const maxDuration = 60   // MAS returns a large payload; allow headroom

export async function GET(request: Request) {
    return runCronJob(request, 'sora', async () => {
        const row = await refreshAll()
        return row ? { summary: { sora: row }, problems: [] } : { summary: {}, problems: ['SORA refresh from MAS failed (see the server log).'] }
    })
}
