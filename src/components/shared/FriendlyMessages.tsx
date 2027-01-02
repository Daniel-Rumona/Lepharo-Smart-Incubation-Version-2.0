import React, { useMemo } from 'react'
import { App, message as staticMessage, notification as staticNotification } from 'antd'
import AppContext from 'antd/es/app/context'
import { friendlyContent } from '@/lib/friendlyError'

/*
 * Every error and warning toast goes through toFriendlyText (lib/friendlyError),
 * whichever way a page raises it: App.useApp() (the context below) or the
 * static `message` / `notification` imports (patched once at start-up).
 */

type AnyFn = (...args: any[]) => any

const friendlyMessageArgs = (args: any[]) => {
    const [first, ...rest] = args
    if (first && typeof first === 'object' && !React.isValidElement(first) && 'content' in first) {
        return [{ ...first, content: friendlyContent(first.content) }, ...rest]
    }
    return [friendlyContent(first), ...rest]
}

const friendlyNotificationArgs = (args: any[]) => {
    const [config, ...rest] = args
    if (!config || typeof config !== 'object') return args
    return [{
        ...config,
        message: friendlyContent(config.message),
        description: friendlyContent(config.description)
    }, ...rest]
}

const wrap = <T extends Record<string, any>>(api: T, keys: string[], mapArgs: (args: any[]) => any[]): T => {
    const wrapped: Record<string, any> = Object.create(api)
    keys.forEach(key => {
        const original = api[key] as AnyFn | undefined
        if (typeof original === 'function') wrapped[key] = (...args: any[]) => original.apply(api, mapArgs(args))
    })
    return wrapped as T
}

let staticPatched = false

/** Patch the static antd message / notification once; safe to call repeatedly. */
export const installStaticFriendlyMessages = () => {
    if (staticPatched) return
    staticPatched = true
    ;(['error', 'warning'] as const).forEach(key => {
        const original = (staticMessage as any)[key] as AnyFn
        ;(staticMessage as any)[key] = (...args: any[]) => original.apply(staticMessage, friendlyMessageArgs(args))
    })
    ;(['error', 'warning'] as const).forEach(key => {
        const original = (staticNotification as any)[key] as AnyFn
        ;(staticNotification as any)[key] = (...args: any[]) => original.apply(staticNotification, friendlyNotificationArgs(args))
    })
}

/** Placed just inside <AntdApp>: hands App.useApp() callers the friendly versions. */
export const FriendlyMessages: React.FC<React.PropsWithChildren> = ({ children }) => {
    const app = App.useApp()
    const value = useMemo(() => ({
        ...app,
        message: wrap(app.message, ['error', 'warning'], friendlyMessageArgs),
        notification: wrap(app.notification, ['error', 'warning'], friendlyNotificationArgs)
    }), [app])
    return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export default FriendlyMessages
