import { useEffect, useState } from 'react'
import { Button } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { DashboardLoader } from './DashboardLoader'

/** How long a screen's code may take before offering a way out. */
const SLOW_MS = 12_000
/** Past this the page refreshes itself, once per tab session. */
const AUTO_RELOAD_MS = 25_000
const AUTO_RELOAD_KEY = 'route-fallback-reload-at'

/**
 * Refresh onto the newest build: hand control to a waiting service worker,
 * drop the cached route chunks (a phone can hold ones from a build that is
 * gone, e.g. opened during a deploy) and reload. Each step is best-effort.
 */
export const refreshApp = async () => {
    try {
        const registration = await navigator.serviceWorker?.getRegistration()
        await registration?.update().catch(() => undefined)
        registration?.waiting?.postMessage({ type: 'SKIP_WAITING' })
    } catch {
        // No service worker: a plain reload is enough.
    }
    try {
        await caches?.delete('route-chunks')
    } catch {
        // Cache storage unavailable.
    }
    window.location.reload()
}

/**
 * Shown while a route's code chunk is fetched.
 *
 * Routes are code-split (see the lazy declarations in src/App.tsx), so there is
 * a brief gap on first visit to each screen. Uses the same loader as the
 * dashboard switcher so the hand-off between them is visually seamless.
 *
 * Rendered inside the layouts, around their <Outlet />, so the sidebar and
 * header stay put and only the content area waits.
 *
 * If the chunk never arrives (a stalled connection, or a phone still running a
 * build that was replaced mid-session), the screen would wait forever: after a
 * while it offers a reload, and later does one itself, once.
 */
export const RouteFallback = () => {
    const [slow, setSlow] = useState(false)
    const [reloading, setReloading] = useState(false)

    useEffect(() => {
        const slowTimer = window.setTimeout(() => setSlow(true), SLOW_MS)
        const autoTimer = window.setTimeout(() => {
            try {
                const last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) || 0)
                if (Date.now() - last < 5 * 60_000) return
                sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()))
            } catch {
                return
            }
            setReloading(true)
            void refreshApp()
        }, AUTO_RELOAD_MS)
        return () => {
            window.clearTimeout(slowTimer)
            window.clearTimeout(autoTimer)
        }
    }, [])

    if (!slow) return <DashboardLoader />

    return (
        <DashboardLoader
            label={reloading ? 'Refreshing the app…' : 'This is taking longer than usual'}
            action={
                <Button
                    icon={<ReloadOutlined />}
                    loading={reloading}
                    onClick={() => {
                        setReloading(true)
                        void refreshApp()
                    }}
                >
                    Reload
                </Button>
            }
        />
    )
}

export default RouteFallback
