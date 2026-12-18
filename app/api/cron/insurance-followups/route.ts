import { runCronJob } from '@/lib/cron/runJob'
import { processInsuranceFollowUps } from '@/lib/insurance/processInsuranceFollowUps'

// GET /api/cron/insurance-followups — daily Vercel cron (see vercel.json).
// Client reminders: Closed Won cases whose agent ticked "Client agreed to
// receive a reminder", on the follow-up date — one Privyr WhatsApp + one email.
// See lib/insurance/processInsuranceFollowUps.ts.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
    return runCronJob(request, 'insurance-followups', async () => {
        const { errors, ...summary } = await processInsuranceFollowUps()
        return { summary, problems: errors }
    })
}
