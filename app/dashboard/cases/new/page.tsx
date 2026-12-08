import { redirect } from 'next/navigation'

export default function LegacyNewCaseRedirect() {
    redirect('/premium/cases/new')
}
