import { ingestAll } from '@/lib/insurance/news'
import { runCronJob } from '@/lib/cron/runJob'

// GET /api/cron/news — daily Vercel cron. Fetches the native BT + CNA RSS feeds,
// classifies new items for relevance (AI), and stores them.
export const dynamic = 'force-dynamic'
export const maxDuration = 60   // feed fetches + batched AI classification

export async function GET(request: Request) {
    return runCronJob(request, 'news', async () => {
        const result = await ingestAll()
        return result ? { summary: result, problems: [] } : { summary: {}, problems: ['News ingestion failed (see the server log).'] }
    })
}
