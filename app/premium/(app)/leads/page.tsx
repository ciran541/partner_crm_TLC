import { notFound } from 'next/navigation'
import { getServerUser } from '@/lib/auth/getUser'
import { hasLeadInbox } from '@/lib/leads/access'
import LeadsInbox from '@/components/insurance/leads/LeadsInbox'

export const dynamic = 'force-dynamic'

/** Checked on the server: without access this address is simply "page not found". */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
    const { user, profile } = await getServerUser()
    if (!(await hasLeadInbox(user, profile))) notFound()
    const { id } = await searchParams
    return <LeadsInbox openId={typeof id === 'string' ? id : null} />
}
