/**
 * Starts downloading a home page's code while the workspace is still being
 * prepared ("Preparing your workspace"), so the page can render the moment the
 * layout is ready instead of only then asking for its chunk.
 *
 * The imports are the same modules App.tsx loads lazily for these routes, so the
 * browser fetches each chunk once and React.lazy finds it already loaded. Only
 * each role's landing page is listed: that is where almost every session starts.
 * Keep in step with the route elements in App.tsx.
 */
const HOME_PAGE_CHUNKS: Record<string, () => Promise<unknown>> = {
    '/operations': () => import('@/routes/operations/dashboardSwitcher'),
    '/director': () => import('@/routes/directors/directorDashboard'),
    '/coordinator': () => import('@/routes/coordinator/CoordinatorDashboard'),
    '/funder': () => import('@/routes/funder/funderDashboard'),
    '/incubatee': () => import('@/routes/incubatee'),
    '/projectadmin': () => import('@/routes/projectadmin'),
    '/admin': () => import('@/routes/admin/dashboard'),
    '/receptionist': () => import('@/routes/receptionist/dashboard')
}

const started = new Set<string>()

/** Fire-and-forget: a failure here just means the page fetches its chunk itself, as before. */
export function preloadHomePageChunk(pathname: string) {
    const path = pathname.replace(/\/+$/, '') || '/'
    const load = HOME_PAGE_CHUNKS[path]
    if (!load || started.has(path)) return
    started.add(path)
    load().catch(() => started.delete(path))
}
