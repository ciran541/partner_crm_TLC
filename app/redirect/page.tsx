import { redirect } from 'next/navigation'

// Old post-login hop. /login now sends each user to their own home itself
// (homeRoute()), so this only keeps any old link to /redirect working.
export default function RedirectPage() {
    redirect('/login')
}
