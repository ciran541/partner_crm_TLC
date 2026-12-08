import { redirect } from 'next/navigation'

export default function LegacyCaseDetailRedirect({ params }: { params: { id: string } }) {
    redirect(`/premium/cases/${params.id}`)
}
