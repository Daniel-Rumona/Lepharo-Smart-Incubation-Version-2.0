/**
 * Swipe down to close, for every bottom sheet on phones: drawers opened from
 * the bottom (programme switcher, notifications) and the modals that
 * index.css / mobile-sheet.css turn into bottom sheets (More included).
 *
 * A downward drag that starts on the sheet's header, or inside a list that is
 * already scrolled to the top, moves the sheet with the finger. Letting go far
 * enough down (or with a quick flick) closes it; otherwise it springs back.
 * While it drags, the touch is kept from the page underneath, so the browser's
 * pull-to-refresh no longer fires behind an open sheet.
 *
 * One listener set on the document covers every sheet, so no modal or drawer
 * needs wiring up (there are well over a hundred of them).
 */

const PHONE_QUERY = '(max-width: 767px)'
/** Modals that keep their own full-screen presentation on phones (see index.css). */
const NOT_SHEETS = '.workspace-more-modal, .auth-modal, .howto-modal, .story-reader-modal'
const CLOSE_DISTANCE = 0.3 // of the sheet's height
const FLICK_SPEED = 0.6 // px per ms

type Drag = {
    panel: HTMLElement
    close: () => void
    scroller: HTMLElement | null
    startY: number
    startX: number
    startAt: number
    lastY: number
    lastAt: number
    active: boolean
    decided: boolean
}

/** The element that moves and how to close it, for the sheet under a touch. */
const sheetFor = (target: Element): { panel: HTMLElement; close: () => void } | null => {
    const drawer = target.closest<HTMLElement>('.ant-drawer-bottom .ant-drawer-content-wrapper')
    if (drawer) {
        const root = drawer.closest('.ant-drawer')
        const mask = root?.querySelector<HTMLElement>('.ant-drawer-mask')
        return { panel: drawer, close: () => mask?.click() }
    }
    const modal = target.closest<HTMLElement>('.ant-modal')
    if (modal && !modal.matches(NOT_SHEETS)) {
        const closeButton = modal.querySelector<HTMLElement>('.ant-modal-close')
        if (!closeButton) return null // not closable: leave it where it is
        return { panel: modal, close: () => closeButton.click() }
    }
    return null
}

/** The nearest scrolling box between the touch and the sheet, if any. */
const scrollerFor = (target: Element, panel: HTMLElement): HTMLElement | null => {
    let node: Element | null = target
    while (node && node !== panel.parentElement) {
        if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
            const overflow = getComputedStyle(node).overflowY
            if (overflow === 'auto' || overflow === 'scroll') return node
        }
        node = node.parentElement
    }
    return null
}

const isField = (target: Element) =>
    !!target.closest('input, textarea, select, [contenteditable="true"], .ant-slider, .ant-picker-dropdown')

export const startSheetSwipe = () => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia(PHONE_QUERY)
    let drag: Drag | null = null

    const reset = (panel: HTMLElement, animate: boolean) => {
        panel.style.transition = animate ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)' : ''
        panel.style.transform = ''
        if (animate) window.setTimeout(() => { panel.style.transition = '' }, 240)
    }

    const onStart = (event: TouchEvent) => {
        drag = null
        if (!media.matches || event.touches.length !== 1) return
        const target = event.target as Element | null
        if (!target || isField(target)) return
        const sheet = sheetFor(target)
        if (!sheet) return
        const touch = event.touches[0]
        drag = {
            ...sheet,
            scroller: scrollerFor(target, sheet.panel),
            startY: touch.clientY,
            startX: touch.clientX,
            startAt: event.timeStamp,
            lastY: touch.clientY,
            lastAt: event.timeStamp,
            active: false,
            decided: false
        }
    }

    const onMove = (event: TouchEvent) => {
        if (!drag) return
        const touch = event.touches[0]
        const dy = touch.clientY - drag.startY
        const dx = touch.clientX - drag.startX

        if (!drag.decided) {
            if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return
            drag.decided = true
            // Sideways (tabs, chips) or upward: leave it to the content.
            // Downward inside a list that isn't at its top: the list scrolls.
            const atTop = !drag.scroller || drag.scroller.scrollTop <= 0
            if (Math.abs(dx) > Math.abs(dy) || dy < 0 || !atTop) {
                drag = null
                return
            }
            drag.active = true
            drag.panel.style.transition = 'none'
        }

        if (!drag.active) return
        // Keep the touch from the page behind: no pull-to-refresh, no list bounce.
        if (event.cancelable) event.preventDefault()
        const offset = Math.max(0, dy)
        drag.panel.style.transform = `translateY(${offset}px)`
        drag.lastY = touch.clientY
        drag.lastAt = event.timeStamp
    }

    const onEnd = (event: TouchEvent) => {
        if (!drag) return
        const current = drag
        drag = null
        if (!current.active) return
        const moved = current.lastY - current.startY
        const elapsed = Math.max(1, event.timeStamp - current.startAt)
        const speed = moved / elapsed
        const height = current.panel.getBoundingClientRect().height || window.innerHeight
        if (moved > height * CLOSE_DISTANCE || (speed > FLICK_SPEED && moved > 40)) {
            // Let the sheet's own closing animation take it from here, then
            // clear the drag offset so a reused sheet opens in place next time.
            current.close()
            window.setTimeout(() => reset(current.panel, false), 400)
        } else {
            reset(current.panel, true)
        }
    }

    document.addEventListener('touchstart', onStart, { passive: true })
    // Not passive: it has to be able to stop the page from scrolling.
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', onEnd, { passive: true })
}
