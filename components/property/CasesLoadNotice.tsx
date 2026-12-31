'use client'

import LoadFailed from '@/components/shared/LoadFailed'

/** What went wrong with the shared case list, on every screen that uses it. Nothing when all is well. */
export default function CasesLoadNotice({ error, outOfDate, complete, onRetry }: { error: boolean; outOfDate: boolean; complete: boolean; onRetry: () => void }) {
    if (error) return <LoadFailed message="Couldn’t load your cases." onRetry={onRetry} />
    if (!outOfDate) return null
    return (
        <LoadFailed onRetry={onRetry}
            message={complete ? 'Couldn’t refresh. Showing what was loaded earlier.' : 'Couldn’t load all your cases, so totals aren’t shown.'} />
    )
}
