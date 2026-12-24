'use client'

import { createListStore } from '@/lib/shared/listStore'
import { registerSignOutClear } from '@/lib/insurance/caseCache'
import { refreshMenu } from '@/lib/shared/menuExtras'

/** The inbox's lists, one per tab + filter. */
export const leadStore = createListStore({
    pageSize: 25,
    staleMs: 30_000,   // shared by several people, and new leads are urgent
    fetchJson: async url => {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`Request failed (${res.status})`)
        return res.json()
    },
})
registerSignOutClear(leadStore.clear)

/** After any change: re-read what is on screen and the sidebar count. */
export function leadsChanged() {
    leadStore.invalidate()
    refreshMenu()
}
