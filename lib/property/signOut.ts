import { supabase } from '@/lib/supabase/client'
import { clearCasesCache } from '@/lib/property/useCases'
import { removeLinkedAccount } from '@/lib/auth/accountSwitcher'

/** Signs a Basic & Starter agent out and forgets their cases and saved login on this device. */
export async function signOutProperty(): Promise<void> {
    clearCasesCache()
    const { data: { user } } = await supabase.auth.getUser()
    if (user) removeLinkedAccount(user.id)
    await supabase.auth.signOut()
}
