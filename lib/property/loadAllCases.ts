/**
 * Reads EVERY case, page by page. The API gives at most 100 per request; the
 * screens used to stop there, so an agent's 101st case silently dropped out of
 * their totals. `onPage` hands over the rows as they arrive (`complete` says
 * whether that is all of them), so the newest cases show at once.
 */
export interface CasesPage<T> { data: T[]; count: number; is_admin?: boolean }
export interface CasesSoFar<T> { cases: T[]; isAdmin: boolean; complete: boolean }

export const PAGE_SIZE = 100

export async function loadAllCases<T extends { id: string }>(
    fetchPage: (page: number) => Promise<CasesPage<T>>,
    onPage: (soFar: CasesSoFar<T>) => void,
): Promise<void> {
    const seen = new Set<string>()
    const cases: T[] = []
    for (let page = 1; ; page++) {
        const { data, count, is_admin } = await fetchPage(page)
        // A case submitted while we read shifts the pages, so a row can come twice.
        for (const c of data) if (!seen.has(c.id)) { seen.add(c.id); cases.push(c) }
        // A short page is the last one whatever the count says.
        const complete = data.length < PAGE_SIZE || page * PAGE_SIZE >= count
        onPage({ cases: [...cases], isAdmin: is_admin ?? false, complete })
        if (complete) return
    }
}
