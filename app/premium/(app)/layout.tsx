'use client'

import { ReactNode, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase/client'
import { useRouter, usePathname } from 'next/navigation'
import { canAccessInsurance, getSafeRoute, isAdmin as isAdminRole } from '@/lib/permissions'
import type { UserRole } from '@/lib/types/shared'
import { clearCaseCaches } from '@/lib/insurance/caseCache'
import { actionCentreStore } from '@/lib/insurance/actionCentreStore'
import { NOW_KEY, type ActionMeta, type ActionRow } from '@/lib/insurance/actionCentre'
import { useList } from '@/lib/shared/useList'
import { useMenuExtras } from '@/lib/shared/menuExtras'
import { removeLinkedAccount, saveLinkedAccount } from '@/lib/auth/accountSwitcher'
import AppShell, { type NavItem } from '@/components/shared/AppShell'
import { needsReconsent } from '@/lib/legal/checkConsent'
import { useOrgSettings } from '@/lib/settings/useOrgSettings'
import {
    LayoutDashboard,
    Briefcase,
    Percent,
    UserCircle,
    BookOpen,
    Target,
    LayoutGrid,
    Calculator,
    Receipt,
    Scale,
    FileText,
    LifeBuoy,
    BarChart2,
    DollarSign,
    Landmark,
    Inbox,
} from 'lucide-react'

// Icons for the items GET /api/insurance/menu adds for some accounts.
const EXTRA_ICONS: Record<string, React.ElementType> = { inbox: Inbox }

// ── Front-of-house ("Tools") — client-safe. These are the screens an agent uses
//    WHILE sitting with a client. Nothing here reveals other clients or the
//    agent's own sales pipeline, so the app is safe to leave open on a tablet.
//
// Calculators/Resources carry `children` so their sub-pages are reachable
// directly from the sidebar (desktop) instead of only via an intermediate
// gallery/tab page. Mobile keeps using the parent href as a bottom tab, which
// still lands on that gallery/tab page — nesting only changes desktop nav.
const toolsNav: NavItem[] = [
    { name: 'Mortgage Planner', href: '/premium', icon: LayoutGrid },
    {
        name: 'Calculators',
        href: '/premium/calculators',
        icon: Calculator,
        children: [
            { name: 'Amortization', href: '/premium/calculators/amortization' },
            { name: 'Affordability', href: '/premium/calculators/tdsr' },
            { name: 'Technical TDSR', href: '/premium/calculators/technical-tdsr' },
            { name: 'Reverse Affordability', href: '/premium/calculators/affordability' },
            { name: 'BUC', href: '/premium/calculators/buc' },
            { name: 'Partial Repayment', href: '/premium/calculators/partial-repayment' },
            { name: 'Stamp Duty', href: '/premium/calculators/stamp-duty' },
        ],
    },
    { name: 'Knowledge', href: '/premium/knowledge', icon: BookOpen },
    { name: 'Rates', href: '/premium/rates', icon: Percent },
    {
        name: 'Resources',
        href: '/premium/resources',
        icon: BarChart2,
        children: [
            { name: 'SORA / FFR Trend', href: '/premium/resources/rates' },
            { name: 'Domestic Rates', href: '/premium/resources/domestic' },
            { name: 'Mortgage News', href: '/premium/resources/news' },
            { name: 'Economic Calendar', href: '/premium/resources/calendar' },
        ],
    },
    { name: "Banks' Insights", href: '/premium/bank-intelligence', icon: Landmark },
    { name: 'Document Guide', href: '/premium/documents', icon: FileText },
    { name: 'Valuation Fees', href: '/premium/valuation', icon: Receipt },
    { name: 'Legal', href: '/premium/legal', icon: Scale },
]

// ── Back-of-house ("Internal") — cross-client / sales data. Tucked behind a
//    collapsed dropdown and a "More" sheet on mobile so a client glancing at the
//    screen never sees the pipeline, other clients' names, or follow-ups.
const ACTION_CENTRE_HREF = '/premium/action-centre'
const internalNav: NavItem[] = [
    { name: 'Dashboard', href: '/premium/pipeline', icon: LayoutDashboard },
    { name: 'Cases', href: '/premium/cases', icon: Briefcase },
    { name: 'Earnings', href: '/premium/earnings', icon: DollarSign },
    { name: 'Action Centre', href: ACTION_CENTRE_HREF, icon: Target },
    { name: 'Support', href: '/premium/support', icon: LifeBuoy, soon: true },
    { name: 'Profile', href: '/premium/profile', icon: UserCircle },
]

// Admin management (Users, Analytics, Cases oversight, etc.) now lives in the
// dedicated ops console at /admin/insurance/* — admins are redirected there.

// A case-detail URL (e.g. /premium/cases/<id>) is the client-facing
// case screen, not the internal case list — even though it shares the /cases
// prefix. Excluding it here keeps "Internal" from auto-expanding while an agent
// has a case open in front of a client. The list itself and the internal utility
// pages (/cases/new, /cases/lock-in-end) still count as internal.
function isCaseDetailRoute(pathname: string | null) {
    const match = pathname?.match(/^\/premium\/cases\/([^/]+)/)
    return !!match && match[1] !== 'new' && match[1] !== 'lock-in-end'
}

function isActiveHref(pathname: string | null, href: string) {
    if (href === '/premium/cases' && isCaseDetailRoute(pathname)) return false
    return pathname === href || (href !== '/premium' && !!pathname?.startsWith(href))
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
    useOrgSettings()   // load company settings once, early: forms read them on open
    const router = useRouter()
    const pathname = usePathname()
    const [role, setRole] = useState<string | null>(null)
    const [email, setEmail] = useState<string | null>(null)
    const [displayName, setDisplayName] = useState<string | null>(null)

    const isAdmin = role != null && isAdminRole(role as UserRole)
    const extras = useMenuExtras(pathname)
    // Overdue follow-ups, shown as a red count on the Action Centre link. Only
    // visible once Internal is open, so a client glancing at the screen never sees it.
    // Same request as the Action Centre page (so opening it is instant); re-read
    // on navigation only once it is out of date.
    const { meta } = useList<ActionRow, ActionMeta>(actionCentreStore, NOW_KEY)
    const overdueCount = meta?.counts.overdue ?? 0
    useEffect(() => { actionCentreStore.ensure(NOW_KEY) }, [pathname])
    const internalItems: NavItem[] = [
        ...extras.map(e => ({ name: e.name, href: e.href, icon: EXTRA_ICONS[e.icon] ?? LayoutGrid, badge: e.badge })),
        ...internalNav.map(i => i.href === ACTION_CENTRE_HREF
            ? { ...i, badge: overdueCount, badgeTitle: `${overdueCount} overdue follow-up${overdueCount === 1 ? '' : 's'}` }
            : i),
    ]

    // Instant shell: read the email from the LOCAL session (no network round-trip)
    // so the chrome renders immediately instead of behind a full-screen spinner.
    useEffect(() => {
        let active = true
        supabase.auth.getSession().then(({ data: { session } }) => {
            if (active) setEmail(session?.user?.email ?? null)
        })
        return () => { active = false }
    }, [])

    // Authoritative auth check — runs ONCE per session. Middleware already bounces
    // unauthenticated users, so this never blocks first paint; it only redirects
    // wrong-app (e.g. property) or disabled accounts and hydrates name/role.
    useEffect(() => {
        let active = true
        const run = async () => {
            const { data: { user } } = await supabase.auth.getUser()
            if (!active) return

            if (!user) {
                router.replace('/login')
                return
            }

            const { data: profile } = await supabase
                .from('profiles')
                .select('role, app_type, name, status, onboarding')
                .eq('id', user.id)
                .single()
            if (!active) return

            if (!profile || !canAccessInsurance(profile.role, profile.app_type)) {
                router.replace(profile ? getSafeRoute(profile.role, profile.app_type) : '/login')
                return
            }

            // Seed/refresh the account switcher cache on every load (not just at
            // login) — otherwise a session that was already active before this
            // feature shipped never gets captured.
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

            if (profile.status === 'disabled') {
                await supabase.auth.signOut()
                router.replace('/login?reason=suspended')
                return
            }

            if (await needsReconsent(supabase, user.id)) {
                router.replace('/consent/renew')
                return
            }

            // Admins run the operation from the ops console, not the agent app.
            if (isAdminRole(profile.role)) {
                router.replace('/admin/insurance/cases')
                return
            }

            // First-login onboarding — walk new agents through profile completion
            // and a product tour before they reach the dashboard.
            if (!profile.onboarding?.completed_at) {
                router.replace('/premium/onboarding')
                return
            }

            setRole(profile.role ?? 'agent')
            setDisplayName(profile.name ?? null)
            setEmail(user.email ?? null)
        }
        run()
        return () => { active = false }
    }, [router])

    const handleSignOut = async () => {
        clearCaseCaches()
        const { data: { user } } = await supabase.auth.getUser()
        if (user) removeLinkedAccount(user.id)
        await supabase.auth.signOut()
        router.push('/login')
    }

    return (
        <AppShell
            theme="cyan"
            tools={toolsNav}
            internal={internalItems}
            isActiveHref={isActiveHref}
            email={email}
            displayName={displayName}
            roleLabel={isAdmin ? 'Administrator' : 'Premium'}
            onSignOut={handleSignOut}
        >
            {children}
        </AppShell>
    )
}
