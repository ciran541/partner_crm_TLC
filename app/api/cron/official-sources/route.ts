import { runCronJob } from '@/lib/cron/runJob'
import { checkDuePages } from '@/lib/insurance/officialSources'

// GET /api/cron/official-sources — daily. Reads the official pages that are due,
// flags changed ones and drafts answers for new ones. Pages left over (time
// budget) are picked up the next day.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// A page that couldn't be read is not a job failure: it already shows on Admin
// Home's To do ("Official pages changed or unreadable").
export async function GET(request: Request) {
    return runCronJob(request, 'official-sources', async () => {
        const results = await checkDuePages()
        return { summary: { checked: results.length, results }, problems: [] }
    })
}
