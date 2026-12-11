/**
 * fetch + JSON that FAILS on a failed response (audit X.1).
 *
 * `fetch(url).then(r => r.json())` reads a 401/500's error body as if it were
 * data, so a failed load looked like "nothing here" ("None recorded yet",
 * "$0", an empty dropdown). That breaks the HUB loading rule: loading, failed,
 * empty and data are four different things. Use this instead and handle the
 * throw as "failed" (keep old data, show a retry).
 *
 *   const d = await getJson<{ payouts: Payout[] }>(`/api/insurance/payouts?caseId=${id}`)
 */
export async function getJson<T = unknown>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
    const res = await fetch(input, init)
    const body = await res.json().catch(() => null)
    if (!res.ok) {
        const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : `Couldn’t load this (error ${res.status}). Please try again.`
        throw new Error(message)
    }
    if (body === null) throw new Error('The server sent an empty answer. Please try again.')
    return body as T
}
