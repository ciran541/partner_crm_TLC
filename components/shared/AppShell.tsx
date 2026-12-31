'use client'

import { useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown, ChevronRight, Lock, LogOut, MoreHorizontal, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import AccountSwitcher from '@/components/shared/AccountSwitcher'
import { RAIL_WIDTH, SIDEBAR_WIDTH, railStore } from '@/lib/shared/sidebarRail'

/**
 * The HUB frame: sidebar (collapsible to icons), phone tab bar and "More" sheet,
 * account footer. ONE component for every plan, so a menu improvement reaches
 * Premium, Basic and Starter together. Each app's layout only says what is in
 * the menu and does its own access checks.
 *
 *   tools    — client-safe screens, shown first.
 *   internal — the agent's private screens (other clients, money): tucked behind
 *              the lock, on the navy theme.
 * A plan with no tools (Starter) gets one flat list instead of the two groups.
 */
export type NavChild = { name: string; href: string }
export type NavItem = { name: string; href: string; icon: React.ElementType; soon?: boolean; children?: NavChild[]; badge?: number; badgeTitle?: string }

const THEMES = {
    cyan: {
        accent: '#03a9e7', className: '',
        vars: { '--nav-accent': '#03a9e7', '--nav-accent-soft': '#f0f9ff', '--nav-dot': '#03a9e7', '--nav-brand-text': '#7dd3fc' },
    },
    emerald: {
        accent: '#059669', className: 'sidebar-emerald',
        vars: { '--nav-accent': '#059669', '--nav-accent-soft': '#ecfdf5', '--nav-dot': '#34d399', '--nav-brand-text': '#6ee7b7' },
    },
} as const

const startsWithPath = (pathname: string | null, href: string) => pathname === href || !!pathname?.startsWith(href + '/')

export default function AppShell({ theme, tools, internal, email, displayName, roleLabel, onSignOut, isActiveHref = startsWithPath, loading = false, children }: {
    theme: keyof typeof THEMES
    tools: NavItem[]
    internal: NavItem[]
    email: string | null
    displayName: string | null
    roleLabel: string
    onSignOut: () => void
    isActiveHref?: (pathname: string | null, href: string) => boolean
    /** The plan isn't known yet: show placeholders, never the wrong plan's menu. */
    loading?: boolean
    children: ReactNode
}) {
    const t = THEMES[theme]
    const pathname = usePathname()
    const rail = useSyncExternalStore(railStore.subscribe, railStore.get, railStore.serverGet)
    const [moreOpen, setMoreOpen] = useState(false)

    const isOn = (href: string) => isActiveHref(pathname, href)
    // A group (Calculators/Resources) is active if the current route is any of its
    // children, or the parent itself — checked separately because Resources' parent
    // href can be (or redirect to) one of its own children.
    const groupActive = (item: NavItem) => !!item.children?.some(c => isOn(c.href)) || isOn(item.href)

    const flat = tools.length === 0
    const internalActive = internal.some(i => isOn(i.href))

    // Phone: four tabs, everything else in the "More" sheet, so every page in the
    // sidebar is reachable. Derived from the lists: a new item appears by itself.
    const primary = (flat ? internal : tools).filter(i => !i.soon)
    const mobileTabs = primary.slice(0, 4)
    const moreItems = primary.slice(4)
    const moreActive = moreOpen || (!flat && internalActive) || moreItems.some(groupActive)

    // Internal is collapsed by default (back-of-house); it also stays expanded
    // whenever the current route already lives inside it, so deep links never look
    // broken. Derived (not an effect) to avoid cascading re-renders.
    const [internalOpen, setInternalOpen] = useState(false)
    const internalExpanded = internalOpen || internalActive

    // Which Calculators/Resources-style groups are manually expanded. A group
    // also auto-expands whenever the active route already lives inside it.
    const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
    const toggleGroup = (name: string) => {
        setOpenGroups(prev => {
            const next = new Set(prev)
            if (next.has(name)) next.delete(name)
            else next.add(name)
            return next
        })
    }

    const renderToolLink = (item: NavItem) => {
        const badge = item.badge ?? 0
        const hasChildren = !!item.children?.length
        if (rail) {
            const on = hasChildren ? groupActive(item) : isOn(item.href)
            return (
                <li key={item.name}>
                    <Link
                        href={item.href}
                        prefetch
                        title={item.name}
                        aria-label={item.name}
                        className={`sidebar-link relative justify-center ${on ? 'active' : ''}`}
                        style={{ paddingLeft: on ? 0 : 3, paddingRight: 0 }}
                    >
                        <item.icon size={22} />
                        {badge > 0 && (
                            <span className="absolute top-1.5 right-3 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold leading-4 text-center">
                                {badge > 9 ? '9+' : badge}
                            </span>
                        )}
                    </Link>
                </li>
            )
        }
        if (!hasChildren) {
            return (
                <li key={item.name}>
                    <Link
                        href={item.href}
                        prefetch
                        className={`sidebar-link ${isOn(item.href) ? 'active' : ''}`}
                    >
                        <item.icon size={20} />
                        <span className="flex-1">{item.name}</span>
                        {badge > 0 && (
                            <span className="text-[10px] font-bold text-white bg-red-500 rounded-full px-1.5 min-w-4.5 text-center leading-4.5"
                                title={item.badgeTitle ?? `${badge} waiting`}>
                                {badge > 99 ? '99+' : badge}
                            </span>
                        )}
                        {item.soon && (
                            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 bg-white/5 px-1.5 py-0.5 rounded">
                                Soon
                            </span>
                        )}
                    </Link>
                </li>
            )
        }

        const on = groupActive(item)
        const expanded = openGroups.has(item.name) || on
        return (
            <li key={item.name}>
                <div className={`sidebar-link ${on ? 'active' : ''}`} style={{ paddingRight: 6 }}>
                    <Link
                        href={item.href}
                        prefetch
                        className="flex items-center gap-3 flex-1 min-w-0 text-inherit no-underline"
                    >
                        <item.icon size={20} />
                        <span className="flex-1 truncate">{item.name}</span>
                    </Link>
                    <button
                        type="button"
                        onClick={() => toggleGroup(item.name)}
                        aria-label={expanded ? `Collapse ${item.name}` : `Expand ${item.name}`}
                        aria-expanded={expanded}
                        className="p-1 -mr-1 shrink-0 opacity-70 hover:opacity-100 transition-opacity"
                    >
                        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                </div>
                {expanded && (
                    <ul className="mt-0.5 mb-1 space-y-0.5">
                        {item.children!.map(child => (
                            <li key={child.href}>
                                <Link
                                    href={child.href}
                                    prefetch
                                    className={`sidebar-sublink ${isOn(child.href) ? 'active' : ''}`}
                                >
                                    {child.name}
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </li>
        )
    }

    return (
        <div style={{ minHeight: '100vh', background: '#f8fafc', ...t.vars } as React.CSSProperties}>
            {/* Desktop Sidebar */}
            <aside
                className={`hidden md:flex flex-col fixed inset-y-0 left-0 z-40 sidebar-container ${t.className} transition-[width] duration-200`}
                style={{ width: rail ? RAIL_WIDTH : SIDEBAR_WIDTH }}
            >
                {/* Brand + collapse / expand */}
                {rail ? (
                    <div className="py-5 border-b border-white/10 flex flex-col items-center gap-3">
                        <img src="/brand/tlc-logo.png" alt="The Loan Connection Logo" className="w-9 h-9 rounded" />
                        <button
                            type="button"
                            onClick={() => railStore.set(false)}
                            title="Expand sidebar"
                            aria-label="Expand sidebar"
                            className="w-11 h-11 rounded-xl flex items-center justify-center text-slate-300 bg-white/5 hover:bg-white/15 hover:text-white transition-colors"
                        >
                            <PanelLeftOpen size={22} />
                        </button>
                    </div>
                ) : (
                    <div className="p-6 pr-3 border-b border-white/10">
                        <div className="flex items-center gap-3">
                            <img
                                src="/brand/tlc-logo.png"
                                alt="The Loan Connection Logo"
                                className="w-10 h-10 rounded"
                            />
                            <div className="flex-1 min-w-0">
                                <p className="text-base font-bold text-white leading-tight">The Loan Connection</p>
                                <div className="flex items-center gap-1.5 mt-1">
                                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-(--nav-dot)" />
                                    <p className="text-[10px] font-semibold text-(--nav-brand-text) tracking-wider">TLC HUB</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => railStore.set(true)}
                                title="Collapse sidebar"
                                aria-label="Collapse sidebar"
                                className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
                            >
                                <PanelLeftClose size={20} />
                            </button>
                        </div>
                    </div>
                )}

                {/* Navigation */}
                <nav className={`flex-1 py-6 overflow-y-auto ${rail ? 'px-2' : 'px-3'}`}>
                    {loading ? <NavSkeleton rail={rail} /> : flat ? (
                        <ul className="space-y-1">{internal.map(renderToolLink)}</ul>
                    ) : (
                        <>
                            {!rail && (
                                <p className="px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-widest mb-4">
                                    Tools
                                </p>
                            )}
                            <ul className="space-y-1">
                                {tools.map(renderToolLink)}
                            </ul>

                            {/* Internal — collapsed back-of-house section */}
                            {rail ? (
                                // Rail: a lock button opens/closes the Internal icons; a line separates them.
                                <button
                                    type="button"
                                    onClick={() => setInternalOpen(o => !o)}
                                    title={internalExpanded ? 'Hide Internal' : 'Show Internal'}
                                    aria-label={internalExpanded ? 'Hide Internal' : 'Show Internal'}
                                    aria-expanded={internalExpanded}
                                    className={`w-full mt-5 mb-2 h-10 rounded-lg flex items-center justify-center gap-0.5 border-t border-white/10 pt-3 transition-colors ${
                                        internalExpanded ? 'text-slate-200' : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                >
                                    <Lock size={14} />
                                    {internalExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setInternalOpen(o => !o)}
                                    className="w-full mt-6 mb-2 px-3 flex items-center gap-2 text-[11px] font-semibold text-slate-400 uppercase tracking-widest hover:text-slate-200 transition-colors"
                                >
                                    <Lock size={11} />
                                    <span className="flex-1 text-left">Internal</span>
                                    {internalExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                </button>
                            )}
                            {internalExpanded && (
                                <ul className="space-y-1">
                                    {internal.map(renderToolLink)}
                                </ul>
                            )}
                        </>
                    )}
                </nav>

                {/* User Footer */}
                {rail ? (
                    <div className="py-4 border-t border-white/10 bg-black/10 flex flex-col items-center gap-3">
                        <button
                            type="button"
                            onClick={() => railStore.set(false)}
                            title={displayName || email || 'Account'}
                            aria-label="Open sidebar to switch account"
                            className="w-9 h-9 rounded-full bg-(--nav-accent) text-white text-sm font-bold flex items-center justify-center"
                        >
                            {(displayName || email || '?').trim().charAt(0).toUpperCase()}
                        </button>
                        <button
                            type="button"
                            onClick={onSignOut}
                            title="Sign out"
                            aria-label="Sign out"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#ee3238] hover:bg-white/10 transition-colors"
                        >
                            <LogOut size={18} />
                        </button>
                    </div>
                ) : (
                <div className="p-5 border-t border-white/10 bg-black/10">
                    <div className="mb-4">
                        <AccountSwitcher
                            email={email}
                            displayName={displayName}
                            roleLabel={roleLabel}
                            avatarColor={t.accent}
                            onSignOut={onSignOut}
                            addAccountLinks={[{ label: 'Add another login', href: '/login?add=1' }]}
                        />
                    </div>
                    <button
                        onClick={onSignOut}
                        className="flex items-center gap-2 text-[#ee3238] hover:text-[#ff4d4d] transition-colors text-xs font-medium"
                    >
                        <LogOut size={16} />
                        Sign Out
                    </button>
                </div>
                )}
            </aside>

            {/* Mobile Top Bar — brand + sign out */}
            <div
                className="md:hidden fixed top-0 left-0 right-0 z-50 ios-topbar ios-blur"
                style={{ background: 'rgba(5,45,74,0.92)' }}
            >
                <div className="flex items-center justify-between h-14 px-4">
                    <div className="flex items-center gap-2 min-w-0">
                        <img
                            src="/brand/tlc-logo.png"
                            alt="Logo"
                            className="w-8 h-8 rounded shrink-0"
                        />
                        <span className="text-white font-bold text-sm truncate">The Loan Connection</span>
                    </div>
                    <button
                        onClick={onSignOut}
                        className="text-white/70 hover:text-white transition-colors p-2 shrink-0"
                        aria-label="Sign out"
                    >
                        <LogOut size={18} />
                    </button>
                </div>
            </div>

            {/* Mobile "More" sheet — back-of-house, opened deliberately */}
            {moreOpen && (
                <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end" onClick={() => setMoreOpen(false)}>
                    <div className="absolute inset-0 bg-[rgba(5,45,74,0.55)]" />
                    <div
                        className="relative bg-white rounded-t-2xl p-4 pb-[calc(16px+env(safe-area-inset-bottom))] shadow-2xl max-h-[85dvh] overflow-y-auto"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between mb-3 px-1">
                            {flat || moreItems.length > 0
                                ? <p className="text-sm font-bold text-[#052d4a]">{flat ? 'More' : 'More tools'}</p>
                                : <InternalHeading />}
                            <button onClick={() => setMoreOpen(false)} className="p-1.5 text-slate-400" aria-label="Close">
                                <X size={18} />
                            </button>
                        </div>
                        {!loading && moreItems.length > 0 && <SheetGrid items={moreItems} isOn={groupActive} onPick={() => setMoreOpen(false)} />}
                        {!loading && !flat && (
                            <>
                                {moreItems.length > 0 && <div className="mt-5 mb-3 px-1"><InternalHeading /></div>}
                                <SheetGrid items={internal} isOn={i => isOn(i.href)} onPick={() => setMoreOpen(false)} />
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Mobile Bottom Tab Bar — frosted, safe-area aware */}
            <nav
                className="md:hidden fixed bottom-0 left-0 right-0 z-40 flex ios-tabbar ios-blur"
                style={{ background: 'rgba(255,255,255,0.86)', borderTop: '1px solid #e2e8f0' }}
            >
                {!loading && mobileTabs.map((item) => {
                    const on = groupActive(item)
                    return (
                        <Link
                            key={item.name}
                            href={item.href}
                            prefetch
                            className="pressable"
                            style={tabStyle(on, t.accent)}
                        >
                            <item.icon size={22} strokeWidth={on ? 2.4 : 2} />
                            <span>{item.name}</span>
                        </Link>
                    )
                })}
                <button
                    type="button"
                    onClick={() => setMoreOpen(true)}
                    className="pressable"
                    style={{ ...tabStyle(moreActive, t.accent), background: 'none', border: 'none', cursor: 'pointer' }}
                >
                    <MoreHorizontal size={22} strokeWidth={moreActive ? 2.4 : 2} />
                    <span>More</span>
                </button>
            </nav>

            {/* Page Content */}
            {/* Internal screens get the navy theme (globals.css .theme-internal). */}
            <div
                className={`md:pl-(--sidebar-w) transition-[padding] duration-200 ${internalActive ? 'theme-internal' : ''}`}
                style={{ ['--sidebar-w' as string]: `${rail ? RAIL_WIDTH : SIDEBAR_WIDTH}px` }}
            >
                <div
                    className="px-4 pt-[calc(64px+env(safe-area-inset-top))] pb-[calc(72px+env(safe-area-inset-bottom))] md:px-8 md:py-7"
                    style={{ minHeight: '100dvh' }}
                >
                    <div className="max-w-300 mx-auto">{children}</div>
                </div>
            </div>
        </div>
    )
}

function tabStyle(active: boolean, accent: string): React.CSSProperties {
    return {
        flex: 1,
        minHeight: 50,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        padding: '8px 4px',
        fontSize: 10,
        fontWeight: 600,
        color: active ? accent : '#94a3b8',
        textDecoration: 'none',
    }
}

function NavSkeleton({ rail }: { rail: boolean }) {
    return (
        <ul className="space-y-1" aria-busy="true" aria-label="Loading menu">
            {[0, 1, 2, 3].map(i => (
                <li key={i} className={`h-11 flex items-center ${rail ? 'justify-center' : 'px-4'}`}>
                    <span className={`h-3 rounded bg-white/10 animate-pulse ${rail ? 'w-6' : 'w-32'}`} />
                </li>
            ))}
        </ul>
    )
}

function InternalHeading() {
    return <p className="text-sm font-bold text-[#052d4a] flex items-center gap-1.5"><Lock size={13} className="text-slate-400" /> Internal</p>
}

function SheetGrid({ items, isOn, onPick }: { items: NavItem[]; isOn: (i: NavItem) => boolean; onPick: () => void }) {
    return (
        <ul className="grid grid-cols-3 gap-2">
            {items.map(item => (
                <li key={item.name}>
                    <Link
                        href={item.href}
                        prefetch
                        onClick={onPick}
                        className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border text-center transition-colors ${
                            isOn(item) ? 'border-(--nav-accent) bg-(--nav-accent-soft) text-(--nav-accent)' : 'border-slate-200 text-slate-600'
                        }`}
                    >
                        <item.icon size={20} />
                        <span className="text-[11px] font-semibold leading-tight">{item.name}</span>
                    </Link>
                </li>
            ))}
        </ul>
    )
}
