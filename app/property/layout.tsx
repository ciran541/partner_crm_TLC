'use client'

import { ReactNode, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/client'
import { useRouter, usePathname } from 'next/navigation'
import { canAccessProperty, getSafeRoute, hasPropertyPremium, accountLabel } from '@/lib/permissions'
import { signOutProperty } from '@/lib/property/signOut'
import { needsReconsent } from '@/lib/legal/checkConsent'
import { PropertyProfileContext, type PropertyProfileState } from '@/lib/property/propertyProfileContext'
import { saveLinkedAccount } from '@/lib/auth/accountSwitcher'
import AppShell, { type NavItem } from '@/components/shared/AppShell'
import {
    LayoutDashboard,
    Briefcase,
    DollarSign,
    Bell,
    User,
    Clock,
    Percent,
    Calculator,
    BarChart2,
    Landmark,
} from 'lucide-react'

// Private screens (clients, money). Starter has only these, as one flat list.
const internalNavItems: NavItem[] = [
    { name: 'Dashboard', href: '/property/dashboard', icon: LayoutDashboard },
    { name: 'Cases', href: '/property/cases', icon: Briefcase },
    { name: 'Follow Up', href: '/property/followup', icon: Clock },
    { name: 'Earnings', href: '/property/earnings', icon: DollarSign },
    { name: 'Notifications', href: '/property/notifications', icon: Bell },
    { name: 'Profile', href: '/property/profile', icon: User },
]

// Basic only: client-safe screens, shown first with the private ones behind the
// lock. Same split and the same menu component as Premium (AppShell).
const toolsNavItems: NavItem[] = [
    { name: 'Rates', href: '/property/rates', icon: Percent },
    {
        name: 'Calculators',
        href: '/property/calculators',
        icon: Calculator,
        children: [
            { name: 'Amortization', href: '/property/calculators/amortization' },
            { name: 'Affordability', href: '/property/calculators/tdsr' },
            { name: 'Reverse Affordability', href: '/property/calculators/affordability' },
            { name: 'BUC', href: '/property/calculators/buc' },
            { name: 'Stamp Duty', href: '/property/calculators/stamp-duty' },
        ],
    },
    {
        name: 'Resources',
        href: '/property/resources/rates',
        icon: BarChart2,
        children: [
            { name: 'SORA / FFR Trend', href: '/property/resources/rates' },
            { name: 'Domestic Rates', href: '/property/resources/domestic' },
            { name: 'Mortgage News', href: '/property/resources/news' },
            { name: 'Economic Calendar', href: '/property/resources/calendar' },
        ],
    },
    { name: "Banks' Insights", href: '/property/bank-insights', icon: Landmark },
]

export default function PropertyLayout({ children }: { children: ReactNode }) {
    const router = useRouter()
    const pathname = usePathname()
    const [email, setEmail] = useState<string | null>(null)
    const [displayName, setDisplayName] = useState<string | null>(null)
    const [profileState, setProfileState] = useState<PropertyProfileState>({
        loading: true, role: null, appType: null, tier: null, isPremium: false,
    })

    // Signup renders without the app shell. (Login is the shared /login page.)
    const isAuthPage = pathname === '/property/signup'

    // Instant shell: read the email/initials from the LOCAL session (no network
    // round-trip) so the chrome renders immediately instead of behind a spinner.
    useEffect(() => {
        if (isAuthPage) return
        let active = true
        supabase.auth.getSession().then(({ data: { session } }) => {
            if (active) setEmail(session?.user?.email ?? null)
        })
        return () => { active = false }
    }, [isAuthPage])

    // Authoritative auth check — runs ONCE per property session (no `pathname`
    // dependency, so it doesn't re-fire on every tab switch). Middleware already
    // bounces unauthenticated users, so this never blocks first paint; it only
    // redirects wrong-domain (e.g. insurance) or disabled accounts.
    useEffect(() => {
        let active = true
        const run = async () => {
            const { data: { user } } = await supabase.auth.getUser()
            if (!active) return

            if (isAuthPage) return

            if (!user) return // middleware handles the redirect to /login

            const { data: profile } = await supabase
                .from('profiles')
                .select('role, app_type, status, subscription_tier, name')
                .eq('id', user.id)
                .single()
            if (!active) return

            if (!profile || !canAccessProperty(profile.role, profile.app_type)) {
                router.replace(profile ? getSafeRoute(profile.role, profile.app_type) : '/login')
                return
            }

            // Seed/refresh the account switcher cache on every load, same as the
            // insurance layout — so a property session that was already active
            // before switching shipped still shows up in the switcher.
            const { data: { session } } = await supabase.auth.getSession()
            if (active && session) {
                saveLinkedAccount({
                    userId: user.id,
                    email: user.email ?? '',
                    name: profile.name ?? null,
                    role: profile.role,
                    appType: profile.app_type,
                    accessToken: session.access_token,
                    refreshToken: session.refresh_token,
                })
            }
            setDisplayName(profile.name ?? null)

            if (profile.status === 'disabled') {
                await supabase.auth.signOut()
                router.replace('/login?reason=suspended')
                return
            }

            if (await needsReconsent(supabase, user.id)) {
                router.replace('/consent/renew')
                return
            }

            setProfileState({
                loading: false,
                role: profile.role,
                appType: profile.app_type,
                tier: profile.subscription_tier ?? 'standard',
                isPremium: hasPropertyPremium(profile.role, profile.app_type, profile.subscription_tier),
            })
        }
        run()
        return () => { active = false }
    }, [isAuthPage, router])

    const handleSignOut = async () => {
        await signOutProperty()
        router.push('/login')
    }

    if (isAuthPage) {
        return <>{children}</>
    }

    return (
        <PropertyProfileContext.Provider value={profileState}>
            <AppShell
                theme="emerald"
                loading={profileState.loading}
                tools={profileState.isPremium ? toolsNavItems : []}
                internal={internalNavItems}
                email={email}
                displayName={displayName}
                roleLabel={profileState.loading ? '' : accountLabel(profileState.role, profileState.appType, profileState.tier)}
                onSignOut={handleSignOut}
            >
                {children}
            </AppShell>
        </PropertyProfileContext.Provider>
    )
}
