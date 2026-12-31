'use client'

import { ShieldCheck } from 'lucide-react'
import TwoStepCard from '@/components/auth/TwoStepCard'
import { PageTitle } from '@/components/admin/ui'

/** The signed-in admin's own login security. */
export default function AdminSecurityPage() {
    return (
        <div className="space-y-5 max-w-2xl">
            <PageTitle icon={ShieldCheck} title="My Security" subtitle="Your own login. Two-step login is compulsory for admins." />
            <TwoStepCard compulsory />
        </div>
    )
}
