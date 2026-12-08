import { redirect } from 'next/navigation'

export default function LegacyAssistantRedirect({ params }: { params: { id: string } }) {
    redirect(`/premium/cases/${params.id}/assistant`)
}
