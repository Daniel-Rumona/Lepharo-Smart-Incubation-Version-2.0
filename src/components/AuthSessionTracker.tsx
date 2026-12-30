import React, { useEffect, useRef } from "react"
import { auth } from "@/firebase"
import { useIdentity } from "@/contexts/IdentityContext"
import { startSession, pingSession, endSession, clearLocalSessionId } from "@/utils/sessionTracking"

export const AuthSessionTracker: React.FC = () => {
    // The signed-in person (never a View As target). Their users document is
    // already loaded by IdentityContext; this used to read it again for the role.
    const { actor, loading } = useIdentity()
    const lastPingAt = useRef<number>(0)
    const signedIn = useRef<boolean>(false)
    const sessionUid = useRef<string | null>(null)

    const doPingThrottled = useRef(() => {
        if (!signedIn.current) return
        if (document.visibilityState !== "visible") return

        const now = Date.now()
        // throttle: at most once per 60s
        if (now - lastPingAt.current < 60_000) return

        lastPingAt.current = now
        pingSession().catch(() => { })
    }).current

    useEffect(() => {
        const onActivity = () => doPingThrottled()
        const onVisibility = () => {
            if (document.visibilityState === "visible") doPingThrottled()
        }

        const onPageHide = () => {
            // Best-effort end. Firestore writes may be throttled by the browser,
            // but this still improves closure rate drastically.
            if (!signedIn.current) return
            endSession("forced").catch(() => { })
        }

        // Attach once
        const activityEvents: Array<keyof WindowEventMap> = [
            "mousemove",
            "keydown",
            "click",
            "scroll",
            "touchstart"
        ]

        activityEvents.forEach((e) => window.addEventListener(e, onActivity, { passive: true }))
        document.addEventListener("visibilitychange", onVisibility)
        window.addEventListener("pagehide", onPageHide)
        window.addEventListener("beforeunload", onPageHide)

        return () => {
            activityEvents.forEach((e) => window.removeEventListener(e, onActivity))
            document.removeEventListener("visibilitychange", onVisibility)
            window.removeEventListener("pagehide", onPageHide)
            window.removeEventListener("beforeunload", onPageHide)
        }
    }, [doPingThrottled])

    useEffect(() => {
        if (loading) return

        // user signed out
        if (!actor) {
            if (signedIn.current) {
                endSession("logout").catch(() => { })
            }
            signedIn.current = false
            sessionUid.current = null
            clearLocalSessionId()
            return
        }

        // One session per sign-in, not per profile update.
        if (sessionUid.current === actor.uid) return
        sessionUid.current = actor.uid
        signedIn.current = true

        const role = String(actor.rawRole || "unknown").toLowerCase().replace(/\s+/g, "")
        const providerId = auth.currentUser?.providerData?.[0]?.providerId || ""
        const provider = providerId.includes("google") ? "google" : "password"

        startSession({
            uid: actor.uid,
            email: actor.email || auth.currentUser?.email || null,
            role,
            provider
        })
            .then(() => {
                // immediate ping when session starts
                lastPingAt.current = 0
                doPingThrottled()
            })
            .catch(() => { })
    }, [actor?.uid, loading, doPingThrottled])

    return null
}
