// ── Collapsible sidebar ("rail") ─────────────────────────────────────────────
// On iPad the full 260px sidebar eats ~a third of a portrait screen, so it can
// collapse to a 72px icon rail. The choice is remembered per device; with no
// saved choice it starts collapsed below 1024px (iPad portrait) and open on
// wider screens — and follows rotation until the agent picks. Read through
// useSyncExternalStore (localStorage doesn't exist during the server render).
const RAIL_KEY = 'hub-sidebar-collapsed'
export const RAIL_WIDTH = 72
export const SIDEBAR_WIDTH = 260
export const railStore = {
    listeners: new Set<() => void>(),
    subscribe(cb: () => void): () => void {
        railStore.listeners.add(cb)
        window.addEventListener('storage', cb)
        window.addEventListener('resize', cb)
        return () => {
            railStore.listeners.delete(cb)
            window.removeEventListener('storage', cb)
            window.removeEventListener('resize', cb)
        }
    },
    get(): boolean {
        try {
            const saved = localStorage.getItem(RAIL_KEY)
            if (saved !== null) return saved === '1'
        } catch { /* private mode: fall through to the width default */ }
        return window.innerWidth < 1024
    },
    serverGet(): boolean { return false },
    set(collapsed: boolean) {
        try { localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0') } catch { /* ignore */ }
        railStore.listeners.forEach(l => l())
    },
}
