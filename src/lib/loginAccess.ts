import { httpsCallable } from 'firebase/functions'
import type { User } from 'firebase/auth'
import { functions } from '@/firebase'

/**
 * Sign-in is limited to @quantilytix.co.za staff and the testers list
 * (pilotSettings/recipients) while the pilot guard is on. The server decides
 * (functions/src/loginAccess.ts); staff emails are let through here too, so the
 * team is never locked out by a failed call.
 */
export const STAFF_EMAIL_DOMAIN = '@quantilytix.co.za'

export const LOGIN_DENIED_MESSAGE =
    'The system is currently in its testing phase. To get access, request permission from the system admin.'

export const LOGIN_CHECK_FAILED_MESSAGE =
    'We could not confirm your access just now. Check your connection and try again.'

export type LoginAccess = 'allowed' | 'denied' | 'unknown'

// An "allowed" answer is remembered per login for a while, across tabs and app
// restarts. It used to last one tab only, so every new tab or reopened PWA held
// the whole app behind this call (and the function's cold start) before
// anything rendered. Someone removed from the testers list is signed out at the
// next check after the answer expires; "denied" is never remembered.
const cacheKey = (uid: string) => `lph.loginAccess.${uid}`
const ALLOWED_FOR_MS = 12 * 60 * 60 * 1000

const rememberedAllowed = (uid: string) => {
    try {
        const at = Number(localStorage.getItem(cacheKey(uid)) || 0)
        return at > 0 && Date.now() - at < ALLOWED_FOR_MS
    } catch {
        return false // Storage blocked: ask the server.
    }
}

const rememberAllowed = (uid: string) => {
    try {
        localStorage.setItem(cacheKey(uid), String(Date.now()))
    } catch {
        // Asked again next time.
    }
}

export async function checkLoginAccess(user: Pick<User, 'uid' | 'email'>): Promise<LoginAccess> {
    if ((user.email || '').trim().toLowerCase().endsWith(STAFF_EMAIL_DOMAIN)) return 'allowed'
    if (rememberedAllowed(user.uid)) return 'allowed'
    try {
        const { data } = await httpsCallable<unknown, { allowed?: boolean }>(functions, 'checkLoginAccess')()
        const access: LoginAccess = data?.allowed ? 'allowed' : 'denied'
        if (access === 'allowed') rememberAllowed(user.uid)
        return access
    } catch (error) {
        console.warn('Could not check sign-in access', error)
        return 'unknown'
    }
}
