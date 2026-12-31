/** The claims in a Supabase access token. Only for tokens getUser() has already verified. */
export function jwtClaims(accessToken: string | null | undefined): Record<string, unknown> | null {
    const part = accessToken?.split('.')[1]
    if (!part) return null
    try {
        const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
        const claims = JSON.parse(atob(b64))
        return claims && typeof claims === 'object' ? claims : null
    } catch {
        return null
    }
}
