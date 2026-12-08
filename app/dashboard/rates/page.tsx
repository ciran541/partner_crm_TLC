import { redirect } from 'next/navigation'

export default function LegacyRatesRedirect() {
    redirect('/premium/rates')
}
