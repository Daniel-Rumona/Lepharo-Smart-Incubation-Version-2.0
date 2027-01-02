import { StrictMode } from "react";
import ReactDOM from "react-dom/client";

import "./index.css";
import App from "./App";
import { IdentityProvider } from "./contexts/IdentityContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import { ViewAsSafetyBoundary } from "./components/view-as/ViewAsSafetyBoundary";
import { startFirestoreCacheReconciliation } from "./lib/firestoreCacheBoot";
import { startMobileDrawerFooters } from "./utils/mobileDrawerFooters";
import { startSheetSwipe } from "./utils/sheetSwipe";

// A tab left open across a deploy still runs the old build, whose route chunks
// no longer exist on the server. Reload once to pick up the new build instead
// of showing a broken screen. The timestamp guard stops a reload loop if a
// chunk is genuinely missing from the new build too.
const CHUNK_RELOAD_KEY = "chunk-reload-at";

// While the old service worker controls the tab, a plain reload is answered with
// the old precached shell, which asks for the same missing chunk again. The new
// worker is installed but waiting behind the update prompt, so hand control to it
// first. The screen is already broken here, so nothing unsaved is lost by it.
const activateWaitingWorker = async () => {
    const container = navigator.serviceWorker;
    const registration = await container?.getRegistration().catch(() => undefined);
    if (!container || !registration) return;
    await registration.update().catch(() => undefined);
    let worker = registration.waiting ?? registration.installing;
    if (!worker) return;
    if (worker.state === "installing") {
        await new Promise<void>((resolve) => {
            const installing = worker!;
            installing.addEventListener("statechange", () => {
                if (installing.state !== "installing") resolve();
            });
        });
        worker = registration.waiting;
        if (!worker) return;
    }
    const takenOver = new Promise<void>((resolve) =>
        container.addEventListener("controllerchange", () => resolve(), { once: true }),
    );
    worker.postMessage({ type: "SKIP_WAITING" }); // handled in src/sw.ts
    await takenOver;
};

const reloadForNewBuild = () => {
    try {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        if (Date.now() - last < 30_000) return false;
        sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
        // Storage unavailable: reload anyway.
    }
    // Never wait more than a few seconds for the worker: reloading is the goal.
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 8_000));
    void Promise.race([activateWaitingWorker().catch(() => undefined), timeout]).then(() =>
        window.location.reload(),
    );
    return true;
};
const isChunkLoadError = (reason: unknown) =>
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Expected a JavaScript-or-Wasm module script/i.test(
        String((reason as { message?: string } | null)?.message ?? reason),
    );
// Not preventDefault(): Vite then resolves the failed import with undefined,
// and React.lazy crashes reading `.default` of it ("Cannot read properties of
// undefined (reading 'default')") before the reload happens. Let the import
// fail as it is, and reload onto the new build.
window.addEventListener("vite:preloadError", () => {
    reloadForNewBuild();
});
window.addEventListener("unhandledrejection", (event) => {
    if (isChunkLoadError(event.reason) && reloadForNewBuild()) event.preventDefault();
});
// React rethrows a failed lazy() import as an uncaught error, not a rejection.
window.addEventListener("error", (event) => {
    if (isChunkLoadError(event.error ?? event.message) && reloadForNewBuild()) event.preventDefault();
});

try {
    const root = ReactDOM.createRoot(document.getElementById("root")!);

    const render = () =>
        root.render(
            <StrictMode>
                <ThemeProvider>
                    <IdentityProvider>
                        <ViewAsSafetyBoundary>
                            <App />
                        </ViewAsSafetyBoundary>
                    </IdentityProvider>
                </ThemeProvider>
            </StrictMode>,
        );

    // Started, not awaited. The cache check needs to finish before the first
    // Firestore read, not before the first paint -- awaiting it here held the
    // whole app on a blank page while Firebase read its persisted session.
    // IdentityContext waits on it instead, immediately before that first read.
    startFirestoreCacheReconciliation();
    startMobileDrawerFooters();
    startSheetSwipe();
    render();

} catch (error) {
    console.error('=== CRITICAL ERROR IN MAIN.TSX ===');
    console.error(error);
}
